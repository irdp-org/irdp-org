"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { notify } from "@/lib/notify";
import { listEventsOverlapping, type CalendarKey } from "@/lib/google-calendar";
import {
  pushVanToGoogle,
  deleteVanFromGoogle,
  pushRoomToGoogle,
  deleteRoomFromGoogle,
  pushCameraToGoogle,
  deleteCameraFromGoogle,
} from "@/lib/booking-google";
import { generateDocFromTemplate, stampSignatureAtMarker, docIdFromUrl } from "@/lib/google-docs";
import { sendMail } from "@/lib/gmail";
import { canDecideBooking, patchBooking, settleBookingApproval } from "@/lib/booking-approval";
import { BOOKING_KIND_LABEL, type BookingKind } from "@/lib/booking-approval-const";
import { DRIVER_LEAVE_MODULE, driverLeaveConflict } from "@/lib/driver-leave";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** "12 ม.ค. 2570 13:00–17:00" (same day) or "12 ม.ค. 2570 13:00 – 13 ม.ค. 2570 09:00" —
 * the old "12 ม.ค. 13:00 – 12 ม.ค. 17:00" repeated the date and had no year, which
 * read like two different days. */
function fmtRange(startIso: string, endIso: string) {
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString("th-TH-u-ca-buddhist", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" });
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Bangkok" });
  return day(startIso) === day(endIso)
    ? `${day(startIso)} ${time(startIso)}–${time(endIso)}`
    : `${day(startIso)} ${time(startIso)} – ${day(endIso)} ${time(endIso)}`;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("th-TH", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Bangkok",
  });
}

/** Combine a date string (YYYY-MM-DD) + time (HH:MM) → ISO8601 with Bangkok offset */
function toISO(date: string, time: string) {
  return `${date}T${time}:00+07:00`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validate the four date/time fields of a booking form and build the
 * Bangkok instants. Rejects half-typed times ("08:3", "8:30") and impossible
 * dates with a clear message instead of saving something the person didn't
 * pick — the form normalises on blur, this is the server-side backstop. */
function bookingSlot(date: string, startTime: string, endDate: string, endTime: string) {
  if (!DATE_RE.test(date) || !DATE_RE.test(endDate)) return { error: "วันที่ไม่ถูกต้อง กรุณาเลือกวันที่ใหม่" } as const;
  if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
    return { error: "รูปแบบเวลาไม่ถูกต้อง กรุณากรอกเป็น ชั่วโมง:นาที เช่น 08:30" } as const;
  }
  const startAt = toISO(date, startTime);
  const endAt = toISO(endDate, endTime);
  if (Number.isNaN(Date.parse(startAt)) || Number.isNaN(Date.parse(endAt))) return { error: "วันที่ไม่ถูกต้อง กรุณาเลือกวันที่ใหม่" } as const;
  if (Date.parse(startAt) >= Date.parse(endAt)) return { error: "เวลาสิ้นสุดต้องมากกว่าเวลาเริ่ม" } as const;
  return { startAt, endAt } as const;
}

function revalidateAll() {
  revalidatePath("/booking");
  revalidatePath("/calendar");
  revalidatePath("/");
}

/** Who may edit a booking: the person who made it, or hr/admin. RLS on the
 * booking tables only lets a requester flip status -> cancelled (their
 * update's WITH CHECK rejects anything else), so after this check the write
 * goes through the service role. Requesters may only edit still-"booked" rows;
 * hr/admin may also correct cancelled/history rows (those skip the clash check
 * and have no live Google event). */
async function authorizeEdit(row: { requester_id: string; status: string } | null) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" } as const;
  if (!row) return { error: "ไม่พบรายการจอง" } as const;
  if (row.requester_id !== employee.id && !canEdit(employee.role)) {
    return { error: "คุณไม่มีสิทธิ์แก้ไขรายการจองนี้" } as const;
  }
  const live = row.status === "booked";
  if (!live && !canEdit(employee.role)) return { error: "แก้ไขได้เฉพาะรายการที่ยังไม่ถูกยกเลิก" } as const;
  return { employee, live } as const;
}

/** Who may delete a booking outright (frees the slot and removes it from the
 * calendars + Google): hr/admin — any booking; the person who booked it —
 * their own, as long as it hasn't ended yet. Past bookings stay as records
 * (trip history / expense claims); hr/admin can still remove those. */
async function authorizeDelete(row: { requester_id: string; end_at: string } | null) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" } as const;
  if (!row) return { error: "ไม่พบรายการจอง" } as const;
  if (canEdit(employee.role)) return { employee } as const;
  if (row.requester_id !== employee.id) return { error: "ลบได้เฉพาะการจองของตัวเอง" } as const;
  if (new Date(row.end_at).getTime() <= Date.now()) {
    return { error: "การจองที่ผ่านไปแล้วลบไม่ได้ (เก็บไว้เป็นประวัติ) — ติดต่อ HR หากต้องการลบ" } as const;
  }
  return { employee } as const;
}

// ─────────────────────────────────────────────────────────────────────────────
// Google Calendar helpers
// ─────────────────────────────────────────────────────────────────────────────


/**
 * Live clash check against the shared Google calendar (van / room / camera).
 *
 * The old booking system writes straight into these same Google calendars and
 * is still being used, so a slot can be taken there without any row in our
 * booking tables (real case: 9 Dec 2569 van, booked in the old system on
 * 16 Nov, then double-booked here). Our DB check alone can't see that, so
 * every create/edit also asks Google what's in the window. Only events with no
 * booking behind them count (app bookings are already checked against the
 * DB). For rooms (all rooms share one calendar) only events that name the
 * chosen room count.
 * If Google can't be reached the booking is allowed (logged) rather than
 * blocking everyone.
 */
async function getGoogleCalendarConflict(
  key: CalendarKey,
  startAt: string,
  endAt: string,
  opts: { roomName?: string } = {}
) {
  const events = await listEventsOverlapping(key, startAt, endAt);
  if (!events?.length) return null;

  // Events that already belong to a booking in our tables are covered by the
  // DB check (and the app is the source of truth for them now that the old
  // system is closed) — only events with no booking behind them count here,
  // e.g. something added straight into the Google calendar.
  const admin = createAdminClient();
  const ids = events.map((e) => e.id).filter((x): x is string => !!x);
  // The van calendar also carries the driver's leave (lib/driver-leave.ts) — that is
  // ours too, and is enforced separately by driverLeaveConflict.
  const { data: linked } = await admin
    .from("calendar_events")
    .select("google_event_id")
    .in("source_module", key === "van" ? [key, DRIVER_LEAVE_MODULE] : [key])
    .in("google_event_id", ids);
  const appOwned = new Set((linked ?? []).map((l) => l.google_event_id));

  const hit = events.find((e) => {
    if (!e.id || appOwned.has(e.id)) return false;
    if (opts.roomName) {
      const text = `${e.summary ?? ""} ${e.description ?? ""} ${e.location ?? ""}`;
      return text.includes(opts.roomName);
    }
    return true;
  });
  if (!hit) return null;

  const start = hit.start?.dateTime ?? (hit.start?.date ? `${hit.start.date}T00:00:00+07:00` : startAt);
  const end = hit.end?.dateTime ?? (hit.end?.date ? `${hit.end.date}T00:00:00+07:00` : endAt);
  // Old-system events carry "ผู้จองคือ : <name>", ours "ผู้จอง: <name>".
  const by = hit.description?.match(/ผู้จอง(?:คือ)?\s*:\s*([^\n]+)/)?.[1]?.trim() ?? "ไม่ระบุผู้จอง";
  return {
    requester_name: by,
    start_at: start,
    end_at: end,
    title: `${hit.summary ?? "(ไม่มีชื่อ)"} — ในปฏิทิน Google`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Van Booking
// ─────────────────────────────────────────────────────────────────────────────

async function getVanConflict(vehicleId: string, startAt: string, endAt: string, excludeId?: string) {
  const supabase = await createClient();
  let q = supabase
    .from("van_bookings")
    .select("id, start_at, end_at, destination, requester_id")
    .eq("vehicle_id", vehicleId)
    .eq("status", "booked")
    .lt("start_at", endAt)
    .gt("end_at", startAt);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q.limit(1);
  if (!data?.length) {
    const g = await getGoogleCalendarConflict("van", startAt, endAt);
    return g ? { requester_name: g.requester_name, start_at: g.start_at, end_at: g.end_at, destination: g.title } : null;
  }

  const c = data[0];
  const { data: people } = await supabase
    .from("employee_directory")
    .select("id, full_name")
    .eq("id", c.requester_id);
  const name = people?.[0]?.full_name ?? "—";
  return { requester_name: name, start_at: c.start_at, end_at: c.end_at, destination: c.destination };
}

export async function createVanBooking(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const vehicleId = String(formData.get("vehicleId") ?? "");
  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endDate = String(formData.get("endDate") ?? date);
  const endTime = String(formData.get("endTime") ?? "");
  const destination = String(formData.get("destination") ?? "").trim();
  const purpose = String(formData.get("purpose") ?? "").trim() || null;
  const passengerIds = formData.getAll("passengerIds").map(String);
  const hasTollway = formData.get("hasTollway") === "true";
  const hasFuel = formData.get("hasFuel") === "true";
  const otherExpense = String(formData.get("otherExpense") ?? "").trim() || null;

  if (!vehicleId || !date || !startTime || !endTime)
    return { error: "กรุณากรอกข้อมูลให้ครบ" };

  const slot = bookingSlot(date, startTime, endDate, endTime);
  if ("error" in slot) return { error: slot.error };
  const { startAt, endAt } = slot;

  const driverOff = await driverLeaveConflict(vehicleId, startAt, endAt);
  if (driverOff) return { error: driverOff };

  const conflict = await getVanConflict(vehicleId, startAt, endAt);
  if (conflict) {
    const dest = conflict.destination ? ` (ปลายทาง: ${conflict.destination})` : "";
    return {
      error: `รถตู้ถูกจองไว้แล้วโดย ${conflict.requester_name}${dest} (${fmtRange(conflict.start_at, conflict.end_at)})`,
    };
  }

  const supabase = await createClient();
  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, name, driver_id")
    .eq("id", vehicleId)
    .single();

  const { data: booking, error } = await supabase
    .from("van_bookings")
    .insert({
      vehicle_id: vehicleId,
      requester_id: employee.id,
      driver_id: vehicle?.driver_id ?? null,
      destination: destination || null,
      purpose,
      start_at: startAt,
      end_at: endAt,
      has_tollway: hasTollway,
      has_fuel: hasFuel,
      other_expense: otherExpense,
    })
    .select("id")
    .single();

  if (error || !booking) {
    if (error?.code === "23P01") {
      return { error: "รถตู้ถูกจองไว้ในช่วงเวลานั้นแล้ว กรุณาเลือกเวลาอื่น" };
    }
    return { error: error?.message ?? "จองไม่สำเร็จ" };
  }

  if (passengerIds.length > 0) {
    await supabase.from("van_passengers").insert(
      passengerIds.map((pid) => ({ booking_id: booking.id, employee_id: pid }))
    );
  }

  const dest = destination ? `ไป${destination}` : "";
  const when = fmtDate(startAt);

  if (vehicle?.driver_id && vehicle.driver_id !== employee.id) {
    await notify({
      userId: vehicle.driver_id,
      type: "van_booking_driver",
      title: "มีการจองรถตู้ใหม่",
      body: `${employee.full_name} จอง${vehicle.name}${dest ? " " + dest : ""} ${when}`,
      link: "/booking",
    });
  }

  await Promise.allSettled(
    passengerIds
      .filter((pid) => pid !== employee.id)
      .map((pid) =>
        notify({
          userId: pid,
          type: "van_booking_passenger",
          title: "คุณถูกเพิ่มเป็นผู้ร่วมเดินทาง",
          body: `${employee.full_name} จองรถตู้${dest ? " " + dest : ""} ${when}`,
          link: "/booking",
        })
      )
  );

  // Push to Google Calendar (DB trigger already created calendar_events row)
  await pushVanToGoogle(booking.id);

  // The slot is held already; now the department head gets to approve (or it is auto-approved).
  await settleBookingApproval("van", booking.id, employee, `${employee.full_name} ขอจองรถตู้${dest ? " " + dest : ""} ${when}`);

  revalidateAll();
  return { ok: true, id: booking.id };
}

export async function cancelVanBooking(id: string) {
  const { data: row } = await createAdminClient().from("van_bookings").select("requester_id, status").eq("id", id).maybeSingle();
  const auth = await authorizeEdit(row);
  if ("error" in auth) return { error: auth.error };
  // Read google_event_id BEFORE cancelling (DB trigger deletes the row on update)
  await deleteVanFromGoogle(id);

  const supabase = await createClient();
  const { error } = await supabase
    .from("van_bookings")
    .update({ status: "cancelled" })
    .eq("id", id);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

export async function updateVanBooking(id: string, formData: FormData) {
  const admin = createAdminClient();
  const { data: current } = await admin
    .from("van_bookings")
    .select("requester_id, status, vehicle_id")
    .eq("id", id)
    .maybeSingle();
  const auth = await authorizeEdit(current);
  if ("error" in auth) return { error: auth.error };
  if (!current) return { error: "ไม่พบรายการจอง" };

  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endDate = String(formData.get("endDate") ?? date);
  const endTime = String(formData.get("endTime") ?? "");
  const destination = String(formData.get("destination") ?? "").trim();
  const purpose = String(formData.get("purpose") ?? "").trim() || null;
  const passengerIds = [...new Set(formData.getAll("passengerIds").map(String).filter(Boolean))];
  const hasTollway = formData.get("hasTollway") === "true";
  const hasFuel = formData.get("hasFuel") === "true";
  const otherExpense = String(formData.get("otherExpense") ?? "").trim() || null;

  if (!date || !startTime || !endTime) return { error: "กรุณากรอกข้อมูลให้ครบ" };

  const slot = bookingSlot(date, startTime, endDate, endTime);
  if ("error" in slot) return { error: slot.error };
  const { startAt, endAt } = slot;

  if (auth.live) {
    const driverOff = await driverLeaveConflict(current.vehicle_id, startAt, endAt);
    if (driverOff) return { error: driverOff };
  }
  const conflict = auth.live ? await getVanConflict(current.vehicle_id, startAt, endAt, id) : null;
  if (conflict) {
    const destTxt = conflict.destination ? ` (ปลายทาง: ${conflict.destination})` : "";
    return {
      error: `รถตู้ถูกจองไว้แล้วโดย ${conflict.requester_name}${destTxt} (${fmtRange(conflict.start_at, conflict.end_at)})`,
    };
  }

  const { error } = await admin
    .from("van_bookings")
    .update({
      destination: destination || null,
      purpose,
      start_at: startAt,
      end_at: endAt,
      has_tollway: hasTollway,
      has_fuel: hasFuel,
      other_expense: otherExpense,
    })
    .eq("id", id);

  if (error) {
    if (error.code === "23P01") return { error: "รถตู้ถูกจองไว้ในช่วงเวลานั้นแล้ว กรุณาเลือกเวลาอื่น" };
    return { error: error.message };
  }

  // Passengers: apply the difference so unchanged riders keep their rows.
  const { data: oldPax } = await admin.from("van_passengers").select("employee_id").eq("booking_id", id);
  const oldIds = (oldPax ?? []).map((p) => p.employee_id);
  const removed = oldIds.filter((p) => !passengerIds.includes(p));
  const added = passengerIds.filter((p) => !oldIds.includes(p));
  if (removed.length) await admin.from("van_passengers").delete().eq("booking_id", id).in("employee_id", removed);
  if (added.length) {
    await admin.from("van_passengers").insert(added.map((pid) => ({ booking_id: id, employee_id: pid })));
    const dest = destination ? ` ไป${destination}` : "";
    await Promise.allSettled(
      added
        .filter((pid) => auth.live && pid !== current.requester_id)
        .map((pid) =>
          notify({
            userId: pid,
            type: "van_booking_passenger",
            title: "คุณถูกเพิ่มเป็นผู้ร่วมเดินทาง",
            body: `${auth.employee.full_name} เพิ่มคุณในการจองรถตู้${dest} ${fmtDate(startAt)}`,
            link: "/booking",
          })
        )
    );
  }

  await pushVanToGoogle(id);

  // A requester who changes the booking sends it back for approval (the head approved
  // the old details). hr/admin correcting someone else's booking leave the decision alone.
  if (auth.live && auth.employee.id === current.requester_id) {
    const dest = destination ? ` ไป${destination}` : "";
    await settleBookingApproval("van", id, auth.employee, `${auth.employee.full_name} แก้ไขการจองรถตู้${dest} ${fmtDate(startAt)}`);
  }

  revalidateAll();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Room Booking
// ─────────────────────────────────────────────────────────────────────────────

async function getRoomConflict(roomId: string, startAt: string, endAt: string, excludeId?: string) {
  const supabase = await createClient();
  let q = supabase
    .from("room_bookings")
    .select("id, start_at, end_at, title, requester_id")
    .eq("room_id", roomId)
    .eq("status", "booked")
    .lt("start_at", endAt)
    .gt("end_at", startAt);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q.limit(1);
  if (!data?.length) {
    const { data: room } = await supabase.from("rooms").select("name").eq("id", roomId).maybeSingle();
    if (!room?.name) return null;
    const g = await getGoogleCalendarConflict("room", startAt, endAt, { roomName: room.name });
    return g ? { requester_name: g.requester_name, start_at: g.start_at, end_at: g.end_at, title: g.title } : null;
  }

  const c = data[0];
  const { data: people } = await supabase
    .from("employee_directory")
    .select("id, full_name")
    .eq("id", c.requester_id);
  const name = people?.[0]?.full_name ?? "—";
  return { requester_name: name, start_at: c.start_at, end_at: c.end_at, title: c.title };
}

export async function createRoomBooking(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const roomId = String(formData.get("roomId") ?? "");
  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endTime = String(formData.get("endTime") ?? "");
  const title = String(formData.get("title") ?? "").trim() || null;
  const equipment = formData.getAll("equipment").map(String).filter(Boolean);

  if (!roomId || !date || !startTime || !endTime)
    return { error: "กรุณากรอกข้อมูลให้ครบ" };

  const slot = bookingSlot(date, startTime, date, endTime);
  if ("error" in slot) return { error: slot.error };
  const { startAt, endAt } = slot;

  const conflict = await getRoomConflict(roomId, startAt, endAt);
  if (conflict) {
    const titleTxt = conflict.title ? ` หัวข้อ "${conflict.title}"` : "";
    return {
      error: `ห้องถูกจองไว้แล้วโดย ${conflict.requester_name}${titleTxt} (${fmtRange(conflict.start_at, conflict.end_at)})`,
    };
  }

  const supabase = await createClient();

  // Get room name for Google Calendar title
  const { data: room } = await supabase.from("rooms").select("name").eq("id", roomId).single();

  const { data: booking, error } = await supabase
    .from("room_bookings")
    .insert({
      room_id: roomId,
      requester_id: employee.id,
      title,
      start_at: startAt,
      end_at: endAt,
      equipment,
    })
    .select("id")
    .single();

  if (error || !booking) {
    if (error?.code === "23P01") {
      return { error: "ห้องถูกจองไว้ในช่วงเวลานั้นแล้ว กรุณาเลือกเวลาอื่น" };
    }
    return { error: error?.message ?? "จองไม่สำเร็จ" };
  }

  // Push to Google Calendar (DB trigger already created calendar_events row)
  await pushRoomToGoogle(booking.id, room?.name ?? null, title, startAt, endAt);

  // The slot is held already; now the department head gets to approve (or it is auto-approved).
  await settleBookingApproval(
    "room",
    booking.id,
    employee,
    `${employee.full_name} ขอจอง${room?.name ?? "ห้องประชุม"}${title ? ` (${title})` : ""} ${fmtDate(startAt)}`
  );

  revalidateAll();
  return { ok: true, id: booking.id };
}

export async function cancelRoomBooking(id: string) {
  const { data: row } = await createAdminClient().from("room_bookings").select("requester_id, status").eq("id", id).maybeSingle();
  const auth = await authorizeEdit(row);
  if ("error" in auth) return { error: auth.error };
  // Read google_event_id BEFORE cancelling (DB trigger deletes the row on update)
  await deleteRoomFromGoogle(id);

  const supabase = await createClient();
  const { error } = await supabase
    .from("room_bookings")
    .update({ status: "cancelled" })
    .eq("id", id);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Camera Booking (ทรัพยากรชิ้นเดียว เหมือนรถตู้ ไม่มีผู้ร่วมเดินทาง)
// ─────────────────────────────────────────────────────────────────────────────


async function getCameraConflict(startAt: string, endAt: string, excludeId?: string) {
  const supabase = await createClient();
  let q = supabase
    .from("camera_bookings")
    .select("id, start_at, end_at, purpose, requester_id")
    .eq("status", "booked")
    .lt("start_at", endAt)
    .gt("end_at", startAt);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q.limit(1);
  if (!data?.length) {
    const g = await getGoogleCalendarConflict("camera", startAt, endAt);
    return g ? { requester_name: g.requester_name, start_at: g.start_at, end_at: g.end_at, purpose: g.title } : null;
  }

  const c = data[0];
  const { data: people } = await supabase
    .from("employee_directory")
    .select("id, full_name")
    .eq("id", c.requester_id);
  const name = people?.[0]?.full_name ?? "—";
  return { requester_name: name, start_at: c.start_at, end_at: c.end_at, purpose: c.purpose };
}

export async function createCameraBooking(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endDate = String(formData.get("endDate") ?? date);
  const endTime = String(formData.get("endTime") ?? "");
  const location = String(formData.get("location") ?? "").trim() || null;
  const purpose = String(formData.get("purpose") ?? "").trim() || null;

  if (!date || !startTime || !endTime) return { error: "กรุณากรอกข้อมูลให้ครบ" };

  const slot = bookingSlot(date, startTime, endDate, endTime);
  if ("error" in slot) return { error: slot.error };
  const { startAt, endAt } = slot;

  const conflict = await getCameraConflict(startAt, endAt);
  if (conflict) {
    const purposeTxt = conflict.purpose ? ` (งาน: ${conflict.purpose})` : "";
    return {
      error: `กล้องถูกจองไว้แล้วโดย ${conflict.requester_name}${purposeTxt} (${fmtRange(conflict.start_at, conflict.end_at)})`,
    };
  }

  const supabase = await createClient();
  const { data: booking, error } = await supabase
    .from("camera_bookings")
    .insert({
      requester_id: employee.id,
      location,
      purpose,
      start_at: startAt,
      end_at: endAt,
    })
    .select("id")
    .single();

  if (error || !booking) {
    if (error?.code === "23P01") {
      return { error: "กล้องถูกจองไว้ในช่วงเวลานั้นแล้ว กรุณาเลือกเวลาอื่น" };
    }
    return { error: error?.message ?? "จองไม่สำเร็จ" };
  }

  await pushCameraToGoogle(booking.id, purpose, startAt, endAt);

  revalidateAll();
  return { ok: true, id: booking.id };
}

export async function cancelCameraBooking(id: string) {
  const { data: row } = await createAdminClient().from("camera_bookings").select("requester_id, status").eq("id", id).maybeSingle();
  const auth = await authorizeEdit(row);
  if ("error" in auth) return { error: auth.error };
  await deleteCameraFromGoogle(id);

  const supabase = await createClient();
  const { error } = await supabase
    .from("camera_bookings")
    .update({ status: "cancelled" })
    .eq("id", id);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

export async function updateCameraBooking(id: string, formData: FormData) {
  const admin = createAdminClient();
  const { data: current } = await admin
    .from("camera_bookings")
    .select("requester_id, status")
    .eq("id", id)
    .maybeSingle();
  const auth = await authorizeEdit(current);
  if ("error" in auth) return { error: auth.error };

  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endDate = String(formData.get("endDate") ?? date);
  const endTime = String(formData.get("endTime") ?? "");
  const location = String(formData.get("location") ?? "").trim() || null;
  const purpose = String(formData.get("purpose") ?? "").trim() || null;

  if (!date || !startTime || !endTime) return { error: "กรุณากรอกข้อมูลให้ครบ" };

  const slot = bookingSlot(date, startTime, endDate, endTime);
  if ("error" in slot) return { error: slot.error };
  const { startAt, endAt } = slot;

  const conflict = auth.live ? await getCameraConflict(startAt, endAt, id) : null;
  if (conflict) {
    const purposeTxt = conflict.purpose ? ` (งาน: ${conflict.purpose})` : "";
    return {
      error: `กล้องถูกจองไว้แล้วโดย ${conflict.requester_name}${purposeTxt} (${fmtRange(conflict.start_at, conflict.end_at)})`,
    };
  }

  const { error } = await admin
    .from("camera_bookings")
    .update({ location, purpose, start_at: startAt, end_at: endAt })
    .eq("id", id);

  if (error) {
    if (error.code === "23P01") return { error: "กล้องถูกจองไว้ในช่วงเวลานั้นแล้ว กรุณาเลือกเวลาอื่น" };
    return { error: error.message };
  }

  await pushCameraToGoogle(id, purpose, startAt, endAt);

  revalidateAll();
  return { ok: true };
}

export async function deleteCameraBooking(id: string) {
  const admin = createAdminClient();
  const { data: row } = await admin.from("camera_bookings").select("requester_id, end_at").eq("id", id).maybeSingle();
  const auth = await authorizeDelete(row);
  if ("error" in auth) return { error: auth.error };

  await deleteCameraFromGoogle(id);

  const { error } = await admin.from("camera_bookings").delete().eq("id", id);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Delete (removes the record entirely) — see authorizeDelete for who may
// ─────────────────────────────────────────────────────────────────────────────

export async function deleteVanBooking(id: string) {
  const admin = createAdminClient();
  const { data: row } = await admin.from("van_bookings").select("requester_id, end_at").eq("id", id).maybeSingle();
  const auth = await authorizeDelete(row);
  if ("error" in auth) return { error: auth.error };

  await deleteVanFromGoogle(id);

  await admin.from("van_passengers").delete().eq("booking_id", id);
  const { error } = await admin.from("van_bookings").delete().eq("id", id);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Document generation (Google Docs templates) — items 5 & 6
// ─────────────────────────────────────────────────────────────────────────────

const TZ = "Asia/Bangkok";
function dLabel(iso: string) {
  return new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric", timeZone: TZ });
}
function tLabel(iso: string) {
  return new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
}

/** Name of the dept head for an employee's department (for the approval line). */
async function deptHeadName(employeeId: string): Promise<string> {
  const admin = createAdminClient();
  const { data: emp } = await admin.from("employees").select("department_id").eq("id", employeeId).single();
  if (!emp?.department_id) return "";
  const { data: head } = await admin
    .from("employees")
    .select("full_name")
    .eq("department_id", emp.department_id)
    .eq("role", "dept_head")
    .limit(1)
    .maybeSingle();
  return head?.full_name ?? "";
}

/** Department name for an employee (for the "ฝ่าย" field on generated docs). */
async function deptNameOf(employeeId: string): Promise<string> {
  const admin = createAdminClient();
  const { data: emp } = await admin.from("employees").select("department_id").eq("id", employeeId).single();
  if (!emp?.department_id) return "";
  const { data: dept } = await admin.from("departments").select("name").eq("id", emp.department_id).single();
  return dept?.name ?? "";
}

async function emailDocIfRequested(sendEmail: boolean, requesterId: string, subject: string, url: string) {
  if (!sendEmail) return;
  const admin = createAdminClient();
  const { data: emp } = await admin.from("employees").select("email, full_name").eq("id", requesterId).single();
  if (!emp?.email) return;
  await sendMail({
    to: emp.email,
    subject,
    html: `<p>เรียน ${emp.full_name}</p><p>เอกสารของคุณถูกสร้างแล้ว สามารถเปิดได้ที่ลิงก์ด้านล่าง</p><p><a href="${url}">${url}</a></p>`,
  });
}

/** A failed Google call must come back as a message in the dialog. Thrown out of the
 * action it reaches the route's error boundary and blanks the whole page ("This page
 * couldn't load"), which is what pressing ออกใบจอง used to do. */
function docFailure(what: string, err: unknown, hint = "") {
  console.error(`[booking] ${what} failed`, err);
  const reason = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 160);
  return { error: `สร้างเอกสารไม่สำเร็จ (${reason})${hint}` };
}

/** The requester's signature is a nicety on the generated doc — a failure to place it
 * (unreachable image, marker already replaced) must not lose the document. */
async function stampRequesterSignature(docId: string | null, signatureUrl: string | null | undefined) {
  if (!docId || !signatureUrl) return;
  try {
    await stampSignatureAtMarker(docId, "{{ลายเซ็นผู้ยื่น}}", signatureUrl);
  } catch (err) {
    console.error("[booking] stamping signature failed", err);
  }
}

export async function generateVanDoc(bookingId: string, sendEmail: boolean) {
  try {
    return await generateVanDocImpl(bookingId, sendEmail);
  } catch (err) {
    return docFailure("generateVanDoc", err, " — กดไอคอนเครื่องพิมพ์เพื่อพิมพ์ใบจองจากระบบแทนได้");
  }
}

async function generateVanDocImpl(bookingId: string, sendEmail: boolean) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const templateId = process.env.DOC_TEMPLATE_VAN;
  if (!templateId) return { error: "ยังไม่ได้ตั้งค่าแม่แบบใบจองรถ (DOC_TEMPLATE_VAN)" };

  const admin = createAdminClient();
  const { data: b } = await admin.from("van_bookings").select("*").eq("id", bookingId).single();
  if (!b) return { error: "ไม่พบการจอง" };

  const { data: requesterEmp } = await admin.from("employees").select("signature_url").eq("id", b.requester_id).single();

  // Reuse the doc already generated for this booking (e.g. by the requester)
  // instead of creating a new copy every time someone — including an
  // approver just opening it — clicks "ออกเอกสาร".
  if (b.generated_doc_url) {
    await stampRequesterSignature(docIdFromUrl(b.generated_doc_url), requesterEmp?.signature_url);
    await emailDocIfRequested(sendEmail, b.requester_id, `ใบจองรถ ${dLabel(b.start_at)}`, b.generated_doc_url);
    return { ok: true, url: b.generated_doc_url };
  }

  const { data: pax } = await admin.from("van_passengers").select("employee_id").eq("booking_id", bookingId);
  const paxIds = (pax ?? []).map((p) => p.employee_id);
  const lookupIds = [...new Set([b.requester_id, ...(b.driver_id ? [b.driver_id] : []), ...paxIds])];
  const { data: people } = await admin.from("employees").select("id, full_name, position").in("id", lookupIds);
  const byId = new Map((people ?? []).map((p) => [p.id, p]));
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));

  const requesterName = nameById.get(b.requester_id) ?? "";
  const others = [b.has_tollway ? "ค่าทางด่วน" : "", b.has_fuel ? "ค่าน้ำมัน" : "", b.other_expense || ""].filter(Boolean).join(", ");

  const { getOrCreateDatedFolder } = await import("@/lib/google-drive");
  const folderId = await getOrCreateDatedFolder("จองรถ", b.start_at.slice(0, 10), requesterName || "ไม่ระบุชื่อ");
  const { url } = await generateDocFromTemplate(
    templateId,
    `ใบจองรถ-${dLabel(b.start_at)}-${requesterName}`,
    {
    วันที่: dLabel(new Date().toISOString()),
    ชื่อ: requesterName,
    ตำแหน่ง: byId.get(b.requester_id)?.position ?? "",
    ฝ่าย: await deptNameOf(b.requester_id),
    ขอใช้ไปสถานที่: b.destination ?? "",
    วัตถุประสงค์: b.purpose ?? "",
    จำนวนผู้โดยสาร: String(paxIds.length),
    การเดินทางพื้นที่: "",
    รายชื่อผู้ร่วมเดินทาง: paxIds.map((id) => nameById.get(id) ?? "").filter(Boolean).join(", ") || "ไม่มี",
    ตั้งแต่: `${dLabel(b.start_at)} ${tLabel(b.start_at)}`,
    ถึง: `${dLabel(b.end_at)} ${tLabel(b.end_at)}`,
    รายจ่ายเพิ่มเติม: others || "ไม่มี",
    ค่าผ่านทาง1c: "",
    หัวหน้าฝ่าย: await deptHeadName(b.requester_id),
    },
    folderId
  );

  // Save the link before the optional signature step so a hiccup there can't leave an
  // orphan copy in Drive that the next click duplicates.
  await admin.from("van_bookings").update({ generated_doc_url: url }).eq("id", bookingId);
  await stampRequesterSignature(docIdFromUrl(url), requesterEmp?.signature_url);
  await emailDocIfRequested(sendEmail, b.requester_id, `ใบจองรถ ${dLabel(b.start_at)}`, url);
  return { ok: true, url };
}

export async function generateRoomDoc(bookingId: string, sendEmail: boolean) {
  try {
    return await generateRoomDocImpl(bookingId, sendEmail);
  } catch (err) {
    return docFailure("generateRoomDoc", err);
  }
}

async function generateRoomDocImpl(bookingId: string, sendEmail: boolean) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const templateId = process.env.DOC_TEMPLATE_ROOM;
  if (!templateId) return { error: "ยังไม่ได้ตั้งค่าแม่แบบใบจองห้อง (DOC_TEMPLATE_ROOM)" };

  const admin = createAdminClient();
  const { data: b } = await admin.from("room_bookings").select("*").eq("id", bookingId).single();
  if (!b) return { error: "ไม่พบการจอง" };

  const { data: reqEmp } = await admin.from("employees").select("full_name, position, signature_url").eq("id", b.requester_id).single();

  if (b.generated_doc_url) {
    await stampRequesterSignature(docIdFromUrl(b.generated_doc_url), reqEmp?.signature_url);
    await emailDocIfRequested(sendEmail, b.requester_id, `ใบจองห้องประชุม ${dLabel(b.start_at)}`, b.generated_doc_url);
    return { ok: true, url: b.generated_doc_url };
  }
  const { data: room } = await admin.from("rooms").select("name").eq("id", b.room_id).single();

  const requesterName = reqEmp?.full_name ?? "";
  const { getOrCreateDatedFolder } = await import("@/lib/google-drive");
  const folderId = await getOrCreateDatedFolder("จองห้องประชุม", b.start_at.slice(0, 10), requesterName || "ไม่ระบุชื่อ");
  const { url } = await generateDocFromTemplate(
    templateId,
    `ใบจองห้อง-${dLabel(b.start_at)}-${requesterName}`,
    {
    วันที่: dLabel(new Date().toISOString()),
    ชื่อ: requesterName,
    ตำแหน่ง: reqEmp?.position ?? "",
    ฝ่าย: await deptNameOf(b.requester_id),
    ห้องประชุมที่ต้องการจอง: room?.name ?? "",
    จำนวนผู้เข้าประชุม: "",
    วัตถุประสงค์: b.title ?? "",
    ตั้งแต่: `${dLabel(b.start_at)} ${tLabel(b.start_at)}`,
    ถึง: `${dLabel(b.end_at)} ${tLabel(b.end_at)}`,
    ผู้อนุมัติ: await deptHeadName(b.requester_id),
    },
    folderId
  );

  await admin.from("room_bookings").update({ generated_doc_url: url }).eq("id", bookingId);
  await stampRequesterSignature(docIdFromUrl(url), reqEmp?.signature_url);
  await emailDocIfRequested(sendEmail, b.requester_id, `ใบจองห้องประชุม ${dLabel(b.start_at)}`, url);
  return { ok: true, url };
}

export async function deleteRoomBooking(id: string) {
  const admin = createAdminClient();
  const { data: row } = await admin.from("room_bookings").select("requester_id, end_at").eq("id", id).maybeSingle();
  const auth = await authorizeDelete(row);
  if ("error" in auth) return { error: auth.error };

  await deleteRoomFromGoogle(id);

  const { error } = await admin.from("room_bookings").delete().eq("id", id);
  if (error) return { error: error.message };

  revalidateAll();
  return { ok: true };
}

export async function updateRoomBooking(id: string, formData: FormData) {
  const admin = createAdminClient();
  const { data: current } = await admin
    .from("room_bookings")
    .select("requester_id, status, room_id")
    .eq("id", id)
    .maybeSingle();
  const auth = await authorizeEdit(current);
  if ("error" in auth) return { error: auth.error };
  if (!current) return { error: "ไม่พบรายการจอง" };

  const roomId = String(formData.get("roomId") ?? "") || current.room_id;
  const date = String(formData.get("date") ?? "");
  const startTime = String(formData.get("startTime") ?? "");
  const endTime = String(formData.get("endTime") ?? "");
  const title = String(formData.get("title") ?? "").trim() || null;
  const equipment = formData.getAll("equipment").map(String).filter(Boolean);

  if (!date || !startTime || !endTime) return { error: "กรุณากรอกข้อมูลให้ครบ" };

  const slot = bookingSlot(date, startTime, date, endTime);
  if ("error" in slot) return { error: slot.error };
  const { startAt, endAt } = slot;

  const conflict = auth.live ? await getRoomConflict(roomId, startAt, endAt, id) : null;
  if (conflict) {
    const titleTxt = conflict.title ? ` หัวข้อ "${conflict.title}"` : "";
    return {
      error: `ห้องถูกจองไว้แล้วโดย ${conflict.requester_name}${titleTxt} (${fmtRange(conflict.start_at, conflict.end_at)})`,
    };
  }

  const { error } = await admin
    .from("room_bookings")
    .update({ room_id: roomId, title, start_at: startAt, end_at: endAt, equipment })
    .eq("id", id);

  if (error) {
    if (error.code === "23P01") return { error: "ห้องถูกจองไว้ในช่วงเวลานั้นแล้ว กรุณาเลือกเวลาอื่น" };
    return { error: error.message };
  }

  const { data: room } = await admin.from("rooms").select("name").eq("id", roomId).single();
  await pushRoomToGoogle(id, room?.name ?? null, title, startAt, endAt);

  // A requester who changes the booking sends it back for approval (the head approved
  // the old details). hr/admin correcting someone else's booking leave the decision alone.
  if (auth.live && auth.employee.id === current.requester_id) {
    await settleBookingApproval(
      "room",
      id,
      auth.employee,
      `${auth.employee.full_name} แก้ไขการจอง${room?.name ?? "ห้องประชุม"}${title ? ` (${title})` : ""} ${fmtDate(startAt)}`
    );
  }

  revalidateAll();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Head-of-department approval (van + room) — migration 0077
// ─────────────────────────────────────────────────────────────────────────────

/** The department head (or admin) approves or rejects a booking waiting for approval.
 * A rejection cancels the booking — the slot is freed and removed from the calendars —
 * and always carries a reason; the requester is notified either way. */
export async function decideBooking(kind: BookingKind, id: string, decision: "approve" | "reject", note: string) {
  try {
    const me = await getCurrentEmployee();
    if (!me) return { error: "unauthorized" };
    const admin = createAdminClient();

    const row =
      kind === "van"
        ? (await admin.from("van_bookings").select("requester_id, status, approval_status, start_at, destination").eq("id", id).maybeSingle()).data
        : (await admin.from("room_bookings").select("requester_id, status, approval_status, start_at, title").eq("id", id).maybeSingle()).data;
    if (!row) return { error: "ไม่พบรายการจอง" };
    if (row.status !== "booked" || row.approval_status !== "pending") {
      return { error: "รายการนี้ไม่ได้อยู่ระหว่างรออนุมัติแล้ว (อาจถูกตัดสินหรือยกเลิกไปแล้ว)" };
    }

    const { data: requester } = await admin.from("employees").select("id, full_name, department_id").eq("id", row.requester_id).single();
    if (!requester || !canDecideBooking(me, requester)) return { error: "คุณไม่มีสิทธิ์อนุมัติรายการนี้" };

    const reason = note.trim();
    if (decision === "reject" && !reason) return { error: "กรุณาระบุเหตุผลที่ไม่อนุมัติ" };

    const now = new Date().toISOString();
    if (decision === "reject") {
      // Read the Google event BEFORE cancelling (the DB trigger removes the calendar row on cancel)
      if (kind === "van") await deleteVanFromGoogle(id);
      else await deleteRoomFromGoogle(id);
    }
    const { data: changed, error } = await patchBooking(
      kind,
      id,
      decision === "reject"
        ? { status: "cancelled", approval_status: "rejected", approver_id: me.id, decided_at: now, decision_note: reason }
        : { approval_status: "approved", approver_id: me.id, decided_at: now, decision_note: reason || null },
      { onlyIfPending: true }
    );
    if (error) return { error: error.message };
    if (!changed?.length) return { error: "รายการนี้ถูกตัดสินไปแล้ว" };

    const what = `${BOOKING_KIND_LABEL[kind]} ${fmtDate(row.start_at)}`;
    await notify({
      userId: row.requester_id,
      type: decision === "approve" ? "booking_approved" : "booking_rejected",
      title: decision === "approve" ? `อนุมัติการจอง${BOOKING_KIND_LABEL[kind]}แล้ว` : `ไม่อนุมัติการจอง${BOOKING_KIND_LABEL[kind]} (ยกเลิกการจองให้แล้ว)`,
      body: decision === "approve" ? `${me.full_name} อนุมัติการจอง${what}` : `${me.full_name}: ${reason} — ${what}`,
      link: "/booking",
    });

    revalidateAll();
    return { ok: true };
  } catch (err) {
    console.error("[booking] decideBooking failed", err);
    return { error: "ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง" };
  }
}
