"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { haversineDistanceMeters } from "@/lib/geo";
import { createAdminClient } from "@/lib/supabase/admin";

const TZ = "Asia/Bangkok";
/** Statuses where the person can still change the request itself. */
const OPEN_STATUSES = ["draft", "submitted", "returned"];

const bkkDate = (d: Date | string | number) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });

/**
 * A check-in is *evidence* (time + GPS + photos taken in the moment), so it is
 * accepted on any live record — still open, or already approved (people often
 * get approved first and check in on the day). Approved records stay locked:
 * the check-in is stored but never moves planned times / OT (see
 * stampPlannedTime). Cancelled / rejected records take no check-ins.
 */
function checkInBlockedReason(request: { status: string; work_date: string }): string | null {
  if (OPEN_STATUSES.includes(request.status)) return null;
  if (request.status === "approved") {
    // Today, or yesterday so an overnight job can still be checked out.
    if (request.work_date === bkkDate(Date.now()) || request.work_date === bkkDate(Date.now() - 86_400_000)) return null;
    return "รายการที่อนุมัติแล้วเช็คอิน/เช็คเอาท์ได้เฉพาะในวันที่ปฏิบัติงาน";
  }
  return "รายการนี้เช็คอินไม่ได้ (ยกเลิกหรือไม่อนุมัติ)";
}

/** Upload check-in selfie/worksite photo to a per-employee Google Drive folder
 * (compressed client-side). Returns thumbnail URLs stored on the checkin row. */
async function uploadCheckinMedia(
  employeeName: string,
  recordKey: string,
  selfie: File | null,
  photo: File | null
): Promise<{ selfieUrl: string | null; photoUrl: string | null }> {
  const { getOrCreateSubfolder, uploadToDrive, driveThumbUrl } = await import("@/lib/google-drive");
  const folderId = await getOrCreateSubfolder(`เช็คอิน - ${employeeName}`);
  const stamp = Date.now();
  let selfieUrl: string | null = null;
  let photoUrl: string | null = null;
  if (selfie) {
    const buf = Buffer.from(await selfie.arrayBuffer());
    const up = await uploadToDrive(buf, `${recordKey}-${stamp}-selfie.jpg`, selfie.type || "image/jpeg", folderId);
    selfieUrl = driveThumbUrl(up.id);
  }
  if (photo) {
    const buf = Buffer.from(await photo.arrayBuffer());
    const up = await uploadToDrive(buf, `${recordKey}-${stamp}-photo.jpg`, photo.type || "image/jpeg", folderId);
    photoUrl = driveThumbUrl(up.id);
  }
  return { selfieUrl, photoUrl };
}

/**
 * Check-in/out on an existing record (all types). GPS/radius only for offsite;
 * selfie + worksite photo required for offsite/ot, optional for wfh. Photos go
 * to a per-employee Google Drive folder, compressed on the client first.
 */
export async function checkInOffsite(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const fieldRequestId = String(formData.get("fieldRequestId") ?? "");
  const kind = String(formData.get("kind") ?? "");
  const latRaw = Number(formData.get("lat"));
  const lngRaw = Number(formData.get("lng"));
  const hasGps = Number.isFinite(latRaw) && Number.isFinite(lngRaw);
  if (!fieldRequestId || (kind !== "in" && kind !== "out")) return { error: "ข้อมูลไม่ถูกต้อง" };

  const supabase = await createClient();

  const { data: request } = await supabase
    .from("field_requests")
    .select("id, employee_id, type, status, location_id, work_date")
    .eq("id", fieldRequestId)
    .single();

  if (!request || request.employee_id !== employee.id) return { error: "ไม่พบคำขอ" };
  const blocked = checkInBlockedReason(request);
  if (blocked) return { error: blocked };

  const needsMedia = request.type === "offsite" || request.type === "ot";
  if (request.type === "offsite" && !hasGps) return { error: "กรุณาขอตำแหน่ง GPS ก่อน" };

  const selfie = formData.get("selfie");
  const photos = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (needsMedia && (!(selfie instanceof File) || selfie.size === 0)) return { error: "กรุณาแนบรูปเซลฟี่" };
  if (needsMedia && photos.length === 0) return { error: "กรุณาแนบรูปถ่ายหน้างาน" };

  // Distance/radius — offsite only (has a location)
  let distanceM: number | null = null;
  let withinRadius: boolean | null = null;
  if (request.type === "offsite" && request.location_id && hasGps) {
    const { data: location } = await supabase
      .from("work_locations")
      .select("lat, lng, radius_m")
      .eq("id", request.location_id)
      .single();
    if (location) {
      distanceM = haversineDistanceMeters(latRaw, lngRaw, location.lat, location.lng);
      withinRadius = distanceM <= location.radius_m;
    }
  }

  const { selfieUrl, photoUrl } = await uploadCheckinMedia(
    employee.full_name,
    `${fieldRequestId}-${kind}`,
    selfie instanceof File && selfie.size > 0 ? selfie : null,
    photos[0] ?? null
  );

  const { error: checkinError } = await supabase.from("attendance_checkins").insert({
    employee_id: employee.id,
    field_request_id: fieldRequestId,
    location_id: request.location_id,
    kind,
    gps_lat: hasGps ? latRaw : null,
    gps_lng: hasGps ? lngRaw : null,
    distance_m: distanceM,
    within_radius: withinRadius,
    selfie_url: selfieUrl,
    photo_url: photoUrl,
  });
  if (checkinError) return { error: checkinError.message };

  await stampPlannedTime(supabase, fieldRequestId, kind);

  revalidatePath("/field");
  revalidatePath("/checkin");
  return { ok: true, withinRadius, distanceM };
}

/** Sets planned_start on check-in / planned_end on check-out (only if empty),
 * which drives the OT autofill trigger for ot/offsite records. Approved records
 * are never touched — their hours were decided at approval. */
async function stampPlannedTime(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  fieldRequestId: string,
  kind: "in" | "out",
  at: string = new Date().toISOString()
) {
  const col = kind === "in" ? "planned_start" : "planned_end";
  await supabase
    .from("field_requests")
    .update({ [col]: at })
    .eq("id", fieldRequestId)
    .in("status", OPEN_STATUSES)
    .is(col, null);
}

/** WFH check-in/out with GPS (self-service): records the GPS captured at tap.
 * No worksite photo (per WFH spec) — just position + timestamp. */
export async function checkInWfhGps(fieldRequestId: string, kind: "in" | "out", lat: number, lng: number) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: "ไม่พบพิกัด GPS" };

  const supabase = await createClient();
  const { data: request } = await supabase
    .from("field_requests")
    .select("id, employee_id, type, status, work_date")
    .eq("id", fieldRequestId)
    .single();

  if (!request || request.employee_id !== employee.id) return { error: "ไม่พบคำขอ" };
  if (request.type !== "wfh") return { error: "เช็คอินนี้ใช้ได้เฉพาะ WFH" };
  const blocked = checkInBlockedReason(request);
  if (blocked) return { error: blocked };

  const { error } = await supabase.from("attendance_checkins").insert({
    employee_id: employee.id,
    field_request_id: fieldRequestId,
    kind,
    gps_lat: lat,
    gps_lng: lng,
  });

  if (error) return { error: error.message };
  await stampPlannedTime(supabase, fieldRequestId, kind);
  revalidatePath("/field");
  revalidatePath("/checkin");
  return { ok: true };
}

function todayBangkok(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
}

/** No-GPS check-in/out for ot/wfh records (GPS is only required for offsite). */
export async function recordSimpleCheckin(fieldRequestId: string, kind: "in" | "out") {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const supabase = await createClient();
  const { data: request } = await supabase
    .from("field_requests")
    .select("id, employee_id, type, status, work_date")
    .eq("id", fieldRequestId)
    .single();

  if (!request || request.employee_id !== employee.id) return { error: "ไม่พบคำขอ" };
  if (request.type !== "wfh") return { error: "ประเภทนี้ต้องแนบรูปเซลฟี่และรูปหน้างาน" };
  const blocked = checkInBlockedReason(request);
  if (blocked) return { error: blocked };

  const { error } = await supabase.from("attendance_checkins").insert({
    employee_id: employee.id,
    field_request_id: fieldRequestId,
    kind,
  });
  if (error) return { error: error.message };
  await stampPlannedTime(supabase, fieldRequestId, kind);
  revalidatePath("/field");
  revalidatePath("/checkin");
  return { ok: true };
}

/**
 * Self-service: create a field record for today and immediately check in.
 * type = offsite | ot | wfh. Records are created as 'submitted' (awaiting the
 * dept head's after-the-fact verification, not pre-approval).
 * - offsite/ot: require a location (radius check), planned_start = now.
 *   offsite also takes selfie + worksite photos.
 * - wfh: no location, GPS only.
 */
export async function selfCheckIn(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const type = String(formData.get("type") ?? "") as "offsite" | "ot" | "wfh";
  const note = String(formData.get("note") ?? "").trim() || null;
  const latRaw = Number(formData.get("lat"));
  const lngRaw = Number(formData.get("lng"));
  const hasGps = Number.isFinite(latRaw) && Number.isFinite(lngRaw);
  const lat = hasGps ? latRaw : null;
  const lng = hasGps ? lngRaw : null;
  const locationId = String(formData.get("locationId") ?? "") || null;

  if (!["offsite", "ot", "wfh"].includes(type)) return { error: "ประเภทไม่ถูกต้อง" };
  // GPS (radius check) is required only for ปฏิบัติงานนอกสถานที่
  if (type === "offsite" && !hasGps) return { error: "กรุณาขอตำแหน่ง GPS ก่อน" };
  if ((type === "offsite" || type === "ot") && !locationId)
    return { error: "กรุณาเลือกสถานที่" };

  // Selfie + worksite photo are mandatory for offsite/ot (both in & out)
  const selfieFile = formData.get("selfie");
  const photoFiles = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (type === "offsite" || type === "ot") {
    if (!(selfieFile instanceof File) || selfieFile.size === 0) return { error: "กรุณาแนบรูปเซลฟี่" };
    if (photoFiles.length === 0) return { error: "กรุณาแนบรูปถ่ายหน้างาน" };
  }

  const supabase = await createClient();
  const today = todayBangkok();
  const nowIso = new Date().toISOString();

  // 1) Create the record (submitted). planned_start now for ot/offsite.
  const { data: row, error: insErr } = await supabase
    .from("field_requests")
    .insert({
      employee_id: employee.id,
      type,
      location_id: type === "wfh" ? null : locationId,
      work_date: today,
      planned_start: type === "wfh" ? null : nowIso,
      reason: note,
      status: "submitted",
    })
    .select("id")
    .single();

  if (insErr || !row) return { error: insErr?.message ?? "สร้างรายการไม่สำเร็จ" };

  // 2) Distance check — only offsite verifies the radius (has GPS)
  let distanceM: number | null = null;
  let withinRadius: boolean | null = null;
  if (type === "offsite" && locationId && hasGps) {
    const { data: loc } = await supabase
      .from("work_locations")
      .select("lat, lng, radius_m")
      .eq("id", locationId)
      .single();
    if (loc) {
      distanceM = haversineDistanceMeters(lat!, lng!, loc.lat, loc.lng);
      withinRadius = distanceM <= loc.radius_m;
    }
  }

  // 3) Selfie + worksite photo → per-employee Google Drive folder
  //    (mandatory for offsite/ot, optional for wfh)
  const { selfieUrl, photoUrl } = await uploadCheckinMedia(
    employee.full_name,
    `${row.id}-in`,
    selfieFile instanceof File && selfieFile.size > 0 ? selfieFile : null,
    photoFiles[0] ?? null
  );

  // 4) Insert the 'in' check-in
  const { error: ciErr } = await supabase.from("attendance_checkins").insert({
    employee_id: employee.id,
    field_request_id: row.id,
    location_id: type === "wfh" ? null : locationId,
    kind: "in",
    gps_lat: lat,
    gps_lng: lng,
    distance_m: distanceM,
    within_radius: withinRadius,
    selfie_url: selfieUrl,
    photo_url: photoUrl,
  });
  if (ciErr) return { error: ciErr.message };

  revalidatePath("/field");
  revalidatePath("/checkin");
  return { ok: true, withinRadius, distanceM };
}

/**
 * "Check in now, say what it was later." Records the moment — time + GPS +
 * selfie + worksite photo — with no field request yet (field_request_id null).
 * The person gives it a type afterwards with labelCheckin(), so the evidence is
 * captured when it happens even if the paperwork waits. GPS and both photos are
 * required because the type isn't known yet and offsite/นอกเวลา need them all.
 */
export async function quickCheckIn(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const lat = Number(formData.get("lat"));
  const lng = Number(formData.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: "กรุณาขอตำแหน่ง GPS ก่อน" };

  const selfie = formData.get("selfie");
  const photo = formData.getAll("photos").find((f): f is File => f instanceof File && f.size > 0) ?? null;
  if (!(selfie instanceof File) || selfie.size === 0) return { error: "กรุณาแนบรูปเซลฟี่" };
  if (!photo) return { error: "กรุณาแนบรูปถ่ายหน้างาน" };

  const supabase = await createClient();
  const { selfieUrl, photoUrl } = await uploadCheckinMedia(employee.full_name, `quick-${employee.id}-in`, selfie, photo);

  const { error } = await supabase.from("attendance_checkins").insert({
    employee_id: employee.id,
    field_request_id: null,
    kind: "in",
    gps_lat: lat,
    gps_lng: lng,
    selfie_url: selfieUrl,
    photo_url: photoUrl,
  });
  if (error) return { error: error.message };

  revalidatePath("/checkin");
  revalidatePath("/worklog");
  return { ok: true };
}

/** An unlabeled check-in can be given a type for up to this many days. */
const LABEL_WINDOW_DAYS = 7;

/**
 * Gives a quick check-in its type: either creates a new field record from it
 * (offsite / นอกเวลา / WFH, planned_start = the moment actually checked in) or
 * attaches it to a request the person already filed for that day. Employees can
 * not update attendance_checkins themselves (only HR can), so the final link is
 * written with the service client — after verifying ownership here.
 */
export async function labelCheckin(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const checkinId = String(formData.get("checkinId") ?? "");
  const mode = String(formData.get("mode") ?? "new");
  const supabase = await createClient();

  const { data: ci } = await supabase
    .from("attendance_checkins")
    .select("id, employee_id, field_request_id, kind, happened_at, gps_lat, gps_lng")
    .eq("id", checkinId)
    .single();
  if (!ci || ci.employee_id !== employee.id || ci.kind !== "in") return { error: "ไม่พบรายการเช็คอิน" };
  if (ci.field_request_id) return { error: "เช็คอินนี้ระบุประเภทแล้ว" };
  if (Date.now() - new Date(ci.happened_at).getTime() > (LABEL_WINDOW_DAYS + 1) * 86_400_000)
    return { error: `เช็คอินนี้เกิน ${LABEL_WINDOW_DAYS} วันแล้ว — ให้ยื่นคำขอที่หน้านอกสถานที่/เวลาแทน` };

  const workDate = bkkDate(ci.happened_at);
  const hasGps = ci.gps_lat != null && ci.gps_lng != null;
  const admin = createAdminClient();

  async function radiusFor(locationId: string | null, type: string) {
    if (type !== "offsite" || !locationId || !hasGps) return { distanceM: null as number | null, withinRadius: null as boolean | null };
    const { data: loc } = await supabase.from("work_locations").select("lat, lng, radius_m").eq("id", locationId).single();
    if (!loc) return { distanceM: null, withinRadius: null };
    const d = haversineDistanceMeters(ci!.gps_lat!, ci!.gps_lng!, loc.lat, loc.lng);
    return { distanceM: d, withinRadius: d <= loc.radius_m };
  }

  // ── attach to a request filed earlier for the same day ───────────────────
  if (mode === "existing") {
    const requestId = String(formData.get("requestId") ?? "");
    const { data: req } = await supabase
      .from("field_requests")
      .select("id, employee_id, type, status, work_date, location_id")
      .eq("id", requestId)
      .single();
    if (!req || req.employee_id !== employee.id) return { error: "ไม่พบคำขอ" };
    if (req.work_date !== workDate) return { error: "คำขอนี้ไม่ใช่วันเดียวกับเวลาที่เช็คอิน" };
    if (![...OPEN_STATUSES, "approved"].includes(req.status)) return { error: "คำขอนี้ยกเลิกหรือไม่อนุมัติแล้ว" };
    const { data: already } = await supabase
      .from("attendance_checkins")
      .select("id")
      .eq("field_request_id", requestId)
      .eq("kind", "in")
      .limit(1);
    if (already?.length) return { error: "คำขอนี้มีเช็คอินอยู่แล้ว" };

    const { distanceM, withinRadius } = await radiusFor(req.location_id, req.type);
    const { error: linkErr } = await admin
      .from("attendance_checkins")
      .update({
        field_request_id: req.id,
        location_id: req.location_id,
        distance_m: distanceM == null ? null : Math.round(distanceM),
        within_radius: withinRadius,
      })
      .eq("id", ci.id)
      .eq("employee_id", employee.id)
      .is("field_request_id", null);
    if (linkErr) return { error: linkErr.message };
    await stampPlannedTime(supabase, req.id, "in", ci.happened_at);
    revalidatePath("/field");
    revalidatePath("/checkin");
    revalidatePath("/worklog");
    return { ok: true };
  }

  // ── create a new record from the check-in ─────────────────────────────────
  const type = String(formData.get("type") ?? "") as "offsite" | "ot" | "wfh";
  const note = String(formData.get("note") ?? "").trim() || null;
  const locationId = String(formData.get("locationId") ?? "") || null;
  if (!["offsite", "ot", "wfh"].includes(type)) return { error: "ประเภทไม่ถูกต้อง" };
  if ((type === "offsite" || type === "ot") && !locationId) return { error: "กรุณาเลือกสถานที่" };

  const { data: row, error: insErr } = await supabase
    .from("field_requests")
    .insert({
      employee_id: employee.id,
      type,
      location_id: type === "wfh" ? null : locationId,
      work_date: workDate,
      planned_start: type === "wfh" ? null : ci.happened_at,
      reason: note,
      status: "submitted",
    })
    .select("id")
    .single();
  if (insErr || !row) return { error: insErr?.message ?? "สร้างรายการไม่สำเร็จ" };

  const { distanceM, withinRadius } = await radiusFor(type === "wfh" ? null : locationId, type);
  const { error: linkErr } = await admin
    .from("attendance_checkins")
    .update({
      field_request_id: row.id,
      location_id: type === "wfh" ? null : locationId,
      distance_m: distanceM == null ? null : Math.round(distanceM),
      within_radius: withinRadius,
    })
    .eq("id", ci.id)
    .eq("employee_id", employee.id)
    .is("field_request_id", null);
  if (linkErr) {
    // Don't leave a request with no check-in behind.
    await admin.from("field_requests").delete().eq("id", row.id);
    return { error: linkErr.message };
  }

  revalidatePath("/field");
  revalidatePath("/checkin");
  revalidatePath("/worklog");
  return { ok: true, withinRadius, distanceM };
}
