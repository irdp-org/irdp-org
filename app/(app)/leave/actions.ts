"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee, type Employee } from "@/lib/auth";
import { syncDriverLeaves } from "@/lib/driver-leave";
import { notify } from "@/lib/notify";
import {
  computeLeaveHours,
  earliestLeaveDate,
  LEAVE_BACKDATE_DAYS,
  leaveDateRangeToTimestamps,
  leaveRequestSchema,
  LEAVE_LABELS_TH,
  type LeaveRequestInput,
} from "@/lib/leave";
import { bkkDateKey, bkkTimeHHMM, formatThaiDate } from "@/lib/format-th";

// Matches leave-certs' allowed_mime_types exactly (0002_storage.sql).
const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
};

function guessContentType(ext: string): string {
  return EXT_TO_MIME[ext.toLowerCase()] ?? "application/octet-stream";
}

// สุประภาดา โชติมณี is the sole member of "สำนักกรรมการผู้จัดการ" — no
// dept_head role exists in that department, so (like every other dept_head)
// nobody actually sits above her to approve. Her leave, and every active
// dept_head's own leave, skips the approve step entirely and goes straight
// to the existing exec-acknowledge flow (วรภัทร/เสรี/คณิตา รับทราบ แทนอนุมัติ)
// instead of waiting on an approve click that structurally can't come from
// within their own department.
const NO_APPROVER_EMPLOYEE_ID = "1821971f-61bb-4e3d-bd5c-e38190cf7d13";
function needsNoApproval(employee: Employee): boolean {
  return (employee.role === "dept_head" && employee.status === "active") || employee.id === NO_APPROVER_EMPLOYEE_ID;
}

// admin/hr have no dept_head above them — nobody would ever be found by the
// normal department_id+dept_head lookup, so their own submissions silently
// reached zero recipients. Instead, notify all execs directly as an FYI;
// the approval mechanics are unchanged (admin can still self-approve; hr
// cannot approve anything per enforce_request_rules(), so an admin or exec
// approves hr's own leave — already mechanically possible today).
async function notifySubmission(submitter: Employee, title: string, body: string, link: string) {
  const supabase = await createClient();

  if (submitter.role === "admin" || submitter.role === "hr") {
    const { data: execs } = await supabase.from("employee_directory").select("id").eq("role", "exec");
    await Promise.allSettled(
      (execs ?? []).map((e) =>
        notify({ userId: e.id, type: "leave_submitted_no_head", title, body, link })
      )
    );
    return;
  }

  if (!submitter.department_id) return;
  const { data: heads } = await supabase
    .from("employee_directory")
    .select("id")
    .eq("department_id", submitter.department_id)
    .eq("role", "dept_head");

  await Promise.allSettled(
    (heads ?? []).map((h) => notify({ userId: h.id, type: "leave_submitted", title, body, link }))
  );
}

/** Leave may be filed after the fact, up to LEAVE_BACKDATE_DAYS back (HR/admin: any). */
function backdateError(employee: Employee, startDate: string): string | null {
  if (employee.role === "hr" || employee.role === "admin") return null;
  if (startDate >= earliestLeaveDate(bkkDateKey(new Date()))) return null;
  return `ลาย้อนหลังได้ไม่เกิน ${LEAVE_BACKDATE_DAYS} วัน — หากเกินกำหนด กรุณาติดต่อ HR`;
}

/** `forEmployeeId` lets admin/HR preview against the *leave owner's* balance
 * when correcting someone else's request; everyone else always gets their own. */
export async function previewLeaveHours(input: LeaveRequestInput, forEmployeeId?: string) {
  const parsed = leaveRequestSchema.safeParse(input);
  if (!parsed.success) return { hours: 0, error: parsed.error.issues[0]?.message };

  const employee = await getCurrentEmployee();
  if (!employee) return { hours: 0, error: "unauthorized" };
  const balanceOwner =
    forEmployeeId && (employee.role === "admin" || employee.role === "hr") ? forEmployeeId : employee.id;

  const supabase = await createClient();
  const hours = await computeLeaveHours(supabase, parsed.data);

  const year = new Date(parsed.data.startDate).getFullYear();
  const { data: balance } = await supabase
    .from("leave_balance_view")
    .select("available_hours, available_days")
    .eq("employee_id", balanceOwner)
    .eq("year", year)
    .eq("leave_code", parsed.data.leaveCode)
    .maybeSingle();

  return { hours, balance: balance ?? null };
}

/** Upload (or replace) the attached certificate for a leave request. Returns
 * the storage path, or null if the upload failed. service_role — storage.buckets
 * has RLS enabled with zero policies (external misconfiguration, not fixable
 * via SQL editor/dashboard), which blocks the Storage API's own internal
 * bucket-metadata read for any non-service-role request regardless of the
 * objects policy. Same fix as profile avatar uploads and
 * admin/employees/actions.ts. */
async function uploadLeaveCert(employeeId: string, requestId: string, file: File): Promise<string | null> {
  const ext = file.name.split(".").pop() || "jpg";
  const path = `${employeeId}/${requestId}.${ext}`;
  const admin = createAdminClient();
  const { error } = await admin.storage.from("leave-certs").upload(path, file, {
    // iOS Safari can report an empty/unreliable file.type for some photo
    // picker selections — fall back to extension-based guessing so the
    // upload doesn't get rejected by the bucket's allowed_mime_types.
    contentType: file.type || guessContentType(ext),
    upsert: true,
  });
  return error ? null : path;
}

export async function createLeaveRequest(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const raw = {
    leaveCode: formData.get("leaveCode"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    startTime: formData.get("startTime"),
    endTime: formData.get("endTime"),
    reason: formData.get("reason") || undefined,
  };
  const parsed = leaveRequestSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง" };
  const tooOld = backdateError(employee, parsed.data.startDate);
  if (tooOld) return { error: tooOld };

  const submit = formData.get("submit") === "true";
  const autoApprove = submit && needsNoApproval(employee);
  const supabase = await createClient();
  const hours = await computeLeaveHours(supabase, parsed.data);
  const { startAt, endAt } = leaveDateRangeToTimestamps(
    parsed.data.startDate,
    parsed.data.endDate,
    parsed.data.startTime,
    parsed.data.endTime
  );

  const { data: row, error } = await supabase
    .from("leave_requests")
    .insert({
      employee_id: employee.id,
      leave_code: parsed.data.leaveCode,
      start_at: startAt,
      end_at: endAt,
      hours,
      reason: parsed.data.reason ?? null,
      status: autoApprove ? "approved" : submit ? "submitted" : "draft",
      decided_at: autoApprove ? new Date().toISOString() : null,
    })
    .select("id, employee_id, leave_code, hours, start_at, end_at")
    .single();

  if (error || !row) return { error: error?.message ?? "บันทึกคำขอลาไม่สำเร็จ" };

  if (autoApprove) {
    const { runPostApprovalSideEffects } = await import("./approval-actions");
    await runPostApprovalSideEffects(row);
  }

  const file = formData.get("certFile");
  if (file instanceof File && file.size > 0) {
    const path = await uploadLeaveCert(employee.id, row.id, file);
    if (path) await supabase.from("leave_requests").update({ cert_url: path }).eq("id", row.id);
  }

  if (submit && !autoApprove) {
    const retro = parsed.data.startDate < bkkDateKey(new Date());
    await notifySubmission(
      employee,
      retro ? "มีคำขอลาย้อนหลังรออนุมัติ" : "มีคำขอลาใหม่รออนุมัติ",
      `${employee.full_name} ยื่นขอ${LEAVE_LABELS_TH[parsed.data.leaveCode]} ${hours} ชม.${retro ? ` (ลาย้อนหลัง ตั้งแต่ ${parsed.data.startDate})` : ""}`,
      "/leave?tab=approvals"
    );
  }

  // the van driver's leave shows on the calendar and blocks van bookings (lib/driver-leave.ts)
  await syncDriverLeaves({ leaveIds: [row.id] });
  revalidatePath("/leave");
  return { ok: true, id: row.id };
}

export async function updateLeaveRequest(id: string, formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const raw = {
    leaveCode: formData.get("leaveCode"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    startTime: formData.get("startTime"),
    endTime: formData.get("endTime"),
    reason: formData.get("reason") || undefined,
  };
  const parsed = leaveRequestSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง" };

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("leave_requests")
    .select("id, employee_id, status, start_at, cert_url")
    .eq("id", id)
    .maybeSingle();
  if (!current) return { error: "ไม่พบคำขอลา" };

  // Owners can change their own request until it is decided: draft / returned /
  // submitted. Once approved it is locked (the DB trigger enforces this too —
  // only an admin can still edit it).
  const isOwner = current.employee_id === employee.id;
  if (isOwner && !["draft", "returned", "submitted"].includes(current.status)) {
    return {
      error:
        current.status === "approved"
          ? "คำขอนี้อนุมัติแล้ว แก้ไขไม่ได้ (หากต้องการเปลี่ยน ให้ติดต่อหัวหน้าฝ่ายหรือ HR)"
          : "คำขอนี้ปิดแล้ว แก้ไขไม่ได้",
    };
  }

  // A past start date is only a problem if the person is *moving* it there;
  // leaving an unchanged date (e.g. fixing the reason on a request that
  // starts today, or a returned one) must stay possible.
  const startUnchanged = parsed.data.startDate === bkkDateKey(current.start_at);
  if (!startUnchanged) {
    const tooOld = backdateError(employee, parsed.data.startDate);
    if (tooOld) return { error: tooOld };
  }

  // Editing an already-submitted request keeps it submitted (still waiting for
  // the head) — it must not silently fall back to draft or skip approval.
  // Someone else editing (HR fixing dates/times) never changes the status.
  const wasSubmitted = isOwner && current.status === "submitted";
  const keepStatus = wasSubmitted || !isOwner;
  const submit = keepStatus || formData.get("submit") === "true";
  const autoApprove = isOwner && submit && !keepStatus && needsNoApproval(employee);
  const hours = await computeLeaveHours(supabase, parsed.data);
  const { startAt, endAt } = leaveDateRangeToTimestamps(
    parsed.data.startDate,
    parsed.data.endDate,
    parsed.data.startTime,
    parsed.data.endTime
  );

  // Attachment: replace with a new file, or remove the old one.
  let certUrl: string | null | undefined; // undefined = leave as is
  const file = formData.get("certFile");
  if (file instanceof File && file.size > 0) {
    certUrl = await uploadLeaveCert(current.employee_id, id, file);
    if (!certUrl) return { error: "อัปโหลดไฟล์แนบไม่สำเร็จ กรุณาลองใหม่" };
  } else if (formData.get("removeCert") === "true") {
    certUrl = null;
  }

  // The autoApprove branch goes straight to "approved", which
  // enforce_request_rules() only permits from role dept_head/admin/exec —
  // สุประภาดา is a plain "employee", so that update has to go through the admin
  // client (service role has no current_role_t(), which the trigger treats as
  // unrestricted) rather than her own session.
  const client = autoApprove ? createAdminClient() : supabase;
  const { error } = await client
    .from("leave_requests")
    .update({
      leave_code: parsed.data.leaveCode,
      start_at: startAt,
      end_at: endAt,
      hours,
      reason: parsed.data.reason ?? null,
      ...(certUrl !== undefined ? { cert_url: certUrl } : {}),
      ...(keepStatus
        ? {}
        : {
            status: autoApprove ? ("approved" as const) : submit ? ("submitted" as const) : ("draft" as const),
            decided_at: autoApprove ? new Date().toISOString() : null,
          }),
    })
    .eq("id", id);

  if (error) return { error: error.message };

  // Drop the replaced/removed file from storage (best effort).
  if (certUrl !== undefined && current.cert_url && current.cert_url !== certUrl) {
    await createAdminClient().storage.from("leave-certs").remove([current.cert_url]);
  }

  if (autoApprove) {
    const { runPostApprovalSideEffects } = await import("./approval-actions");
    await runPostApprovalSideEffects({
      id,
      employee_id: employee.id,
      leave_code: parsed.data.leaveCode,
      hours,
      start_at: startAt,
      end_at: endAt,
    });
  } else if (submit && isOwner) {
    const retro = parsed.data.startDate < bkkDateKey(new Date());
    await notifySubmission(
      employee,
      wasSubmitted ? "คำขอลามีการแก้ไข (ยังรออนุมัติ)" : "มีคำขอลาแก้ไขแล้วรออนุมัติ",
      `${employee.full_name} ${wasSubmitted ? "แก้ไข" : "ยื่นขอ"}${LEAVE_LABELS_TH[parsed.data.leaveCode]} ${hours} ชม.${retro ? ` (ลาย้อนหลัง ตั้งแต่ ${parsed.data.startDate})` : ""}${wasSubmitted ? " กรุณาตรวจสอบรายละเอียดอีกครั้ง" : " อีกครั้ง"}`,
      "/leave?tab=approvals"
    );
  }

  // the van driver's leave shows on the calendar and blocks van bookings (lib/driver-leave.ts)
  await syncDriverLeaves({ leaveIds: [id] });
  revalidatePath("/leave");
  return { ok: true };
}

function leaveSummary(code: keyof typeof LEAVE_LABELS_TH, startAt: string, endAt: string, hours: number): string {
  const d = (v: string) => formatThaiDate(v);
  const sameDay = bkkDateKey(startAt) === bkkDateKey(endAt);
  const when = sameDay
    ? `${d(startAt)} ${bkkTimeHHMM(startAt)}–${bkkTimeHHMM(endAt)}`
    : `${d(startAt)} ${bkkTimeHHMM(startAt)} – ${d(endAt)} ${bkkTimeHHMM(endAt)}`;
  return `${LEAVE_LABELS_TH[code]} ${when} (${hours} ชม.)`;
}

const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime();

/**
 * Admin/HR corrects someone's leave request — type, dates, times, reason, attachment —
 * at any status except cancelled, including after it was approved (status stays as is, no
 * re-approval). A reason for the change is mandatory and goes into the request's trail
 * (approvals.action = 'edit'); audit_logs keeps the full before/after on its own.
 *
 * What follows an edit of an approved request:
 *  - hours recomputed; leave_balances re-sync for the old and new year (DB trigger)
 *  - the synced calendar_events row moves to the new dates
 *  - a cached Google Doc leave form is dropped so "ออกใบลา" produces a fresh one
 *  - the employee and the department head are told (optional, default on)
 *  - `exported_at` is left alone on purpose: clearing it would export the request twice
 * The write goes through the user's own session so audit_logs records who did it; the DB
 * rules (0075) decide what HR may touch on an approved row.
 */
export async function adminUpdateLeaveRequest(id: string, formData: FormData) {
  const editor = await getCurrentEmployee();
  if (!editor || (editor.role !== "admin" && editor.role !== "hr")) {
    return { error: "เฉพาะแอดมินและ HR เท่านั้นที่แก้ไขใบลาของผู้อื่นได้" };
  }

  const editNote = String(formData.get("editNote") ?? "").trim();
  if (editNote.length < 3) return { error: "กรุณาระบุเหตุผลที่แก้ไข" };

  const parsed = leaveRequestSchema.safeParse({
    leaveCode: formData.get("leaveCode"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    startTime: formData.get("startTime"),
    endTime: formData.get("endTime"),
    reason: formData.get("reason") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง" };

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("leave_requests")
    .select("id, employee_id, status, leave_code, start_at, end_at, hours, reason, cert_url, generated_doc_url")
    .eq("id", id)
    .maybeSingle();
  if (!current) return { error: "ไม่พบคำขอลา" };
  if (current.status === "cancelled") return { error: "ใบลานี้ถูกยกเลิกแล้ว แก้ไขไม่ได้" };

  const hours = await computeLeaveHours(supabase, parsed.data);
  const { startAt, endAt } = leaveDateRangeToTimestamps(
    parsed.data.startDate,
    parsed.data.endDate,
    parsed.data.startTime,
    parsed.data.endTime
  );
  const reason = parsed.data.reason ?? null;

  let certUrl: string | null | undefined; // undefined = leave as is
  const file = formData.get("certFile");
  if (file instanceof File && file.size > 0) {
    certUrl = await uploadLeaveCert(current.employee_id, id, file);
    if (!certUrl) return { error: "อัปโหลดไฟล์แนบไม่สำเร็จ กรุณาลองใหม่" };
  } else if (formData.get("removeCert") === "true") {
    certUrl = null;
  }

  const contentChanged =
    current.leave_code !== parsed.data.leaveCode ||
    !sameInstant(current.start_at, startAt) ||
    !sameInstant(current.end_at, endAt) ||
    current.hours !== hours ||
    (current.reason ?? null) !== reason;
  if (!contentChanged && certUrl === undefined) return { error: "ไม่มีข้อมูลที่เปลี่ยนแปลง" };

  const { error } = await supabase
    .from("leave_requests")
    .update({
      leave_code: parsed.data.leaveCode,
      start_at: startAt,
      end_at: endAt,
      hours,
      reason,
      ...(certUrl !== undefined ? { cert_url: certUrl } : {}),
      // The Google Doc form carries the dates/type/reason, so a cached copy is now wrong.
      ...(contentChanged && current.generated_doc_url ? { generated_doc_url: null } : {}),
    })
    .eq("id", id);
  if (error) return { error: error.message };

  if (certUrl !== undefined && current.cert_url && current.cert_url !== certUrl) {
    await createAdminClient().storage.from("leave-certs").remove([current.cert_url]);
  }

  const before = leaveSummary(current.leave_code, current.start_at, current.end_at, current.hours);
  const after = leaveSummary(parsed.data.leaveCode, startAt, endAt, hours);
  let warning: string | undefined;

  // Trail entry (who corrected what, and why).
  const { error: trailError } = await supabase.from("approvals").insert({
    entity: "leave_requests",
    entity_id: id,
    actor_id: editor.id,
    action: "edit",
    note: `${editNote}${contentChanged ? ` — จาก ${before} เป็น ${after}` : " — เปลี่ยนไฟล์แนบ"}`,
  });
  if (trailError) warning = "บันทึกการแก้ไขแล้ว แต่ยังลงประวัติในไทม์ไลน์ไม่ได้ (audit log ยังบันทึกไว้ครบ)";

  const admin = createAdminClient();

  // Keep the calendar entry in step (only approved leave has one).
  if (contentChanged && current.status === "approved") {
    await admin
      .from("calendar_events")
      .update({ start_at: startAt, end_at: endAt })
      .eq("source_module", "leave")
      .eq("source_id", id);
  }

  if (contentChanged && formData.get("notify") !== "false") {
    const { data: owner } = await admin
      .from("employee_directory")
      .select("id, full_name, department_id")
      .eq("id", current.employee_id)
      .maybeSingle();

    const recipients = new Set<string>();
    if (current.employee_id !== editor.id) recipients.add(current.employee_id);
    if (owner?.department_id) {
      const { data: heads } = await admin
        .from("employee_directory")
        .select("id")
        .eq("department_id", owner.department_id)
        .eq("role", "dept_head");
      for (const h of heads ?? []) if (h.id !== editor.id) recipients.add(h.id);
    }

    await Promise.allSettled(
      [...recipients].map((userId) =>
        notify({
          userId,
          type: "leave_edited",
          title: userId === current.employee_id ? "ใบลาของคุณถูกแก้ไข" : `ใบลาของ ${owner?.full_name ?? "พนักงาน"} ถูกแก้ไข`,
          body: `${editor.full_name} แก้ไข: ${before} → ${after}\nเหตุผล: ${editNote}`,
          link: userId === current.employee_id ? "/leave" : "/leave?tab=approvals",
        })
      )
    );
  }

  // the van driver's leave shows on the calendar and blocks van bookings (lib/driver-leave.ts)
  await syncDriverLeaves({ leaveIds: [id] });
  for (const path of ["/leave", "/calendar", "/reports", "/reports/timeline", "/worklog"]) revalidatePath(path);
  return warning ? { ok: true, warning } : { ok: true };
}

export async function cancelLeaveRequest(id: string) {
  const supabase = await createClient();
  // RLS (leave_update, after 0004) + enforce_request_rules() validate who
  // can do this and lock it down to a pure status change.
  const { error } = await supabase.from("leave_requests").update({ status: "cancelled" }).eq("id", id);
  if (error) return { error: error.message };
  // the van driver's leave shows on the calendar and blocks van bookings (lib/driver-leave.ts)
  await syncDriverLeaves({ leaveIds: [id] });
  revalidatePath("/leave");
  return { ok: true };
}

// ── Leave document (item 6) ──────────────────────────────────────────────────
export async function generateLeaveDoc(id: string, sendEmail: boolean) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const templateId = process.env.DOC_TEMPLATE_LEAVE;
  if (!templateId) return { error: "ยังไม่ได้ตั้งค่าแม่แบบใบลา (DOC_TEMPLATE_LEAVE)" };

  const { generateDocFromTemplate, stampSignatureAtMarker, docIdFromUrl } = await import("@/lib/google-docs");
  const { dLabel, deptHeadName, deptNameOf, emailDocIfRequested } = await import("@/lib/doc-gen");
  const { createAdminClient } = await import("@/lib/supabase/admin");

  const supabase = await createClient();
  const { data: r } = await supabase
    .from("leave_requests")
    .select("employee_id, leave_code, start_at, end_at, hours, reason, created_at, status, generated_doc_url")
    .eq("id", id)
    .single();
  if (!r) return { error: "ไม่พบคำขอลา" };

  const admin = createAdminClient();
  const { data: emp } = await admin.from("employees").select("full_name, position, signature_url").eq("id", r.employee_id).single();

  // Approver signature is looked up fresh every time regardless of caching —
  // a request can go from unapproved to approved *after* the doc was first
  // generated, so re-stamping on the same cached doc (below) still needs the
  // current state, not whatever was true the first time someone clicked.
  let approverSignatureUrl: string | null = null;
  if (r.status === "approved") {
    const { data: appr } = await admin
      .from("approvals")
      .select("actor_id")
      .eq("entity", "leave_requests")
      .eq("entity_id", id)
      .eq("action", "approve")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (appr) {
      const { data: approver } = await admin.from("employees").select("signature_url").eq("id", appr.actor_id).single();
      approverSignatureUrl = approver?.signature_url ?? null;
    }
  }

  // Reuse the doc already generated for this request instead of creating a
  // new copy every time someone clicks "ออกเอกสาร" again — same pattern as
  // van/room bookings (generateVanDoc/generateRoomDoc).
  if (r.generated_doc_url) {
    const cachedDocId = docIdFromUrl(r.generated_doc_url);
    if (cachedDocId) {
      if (emp?.signature_url) await stampSignatureAtMarker(cachedDocId, "{{ลายเซ็นผู้ยื่น}}", emp.signature_url);
      if (approverSignatureUrl) await stampSignatureAtMarker(cachedDocId, "{{ลายเซ็นผู้อนุมัติ}}", approverSignatureUrl);
    }
    await emailDocIfRequested(sendEmail, r.employee_id, `ใบลา ${dLabel(r.start_at)}`, r.generated_doc_url);
    return { ok: true, url: r.generated_doc_url };
  }

  const days = (r.hours / 7.5).toFixed(1).replace(/\.0$/, "");
  const { getOrCreateDatedFolder } = await import("@/lib/google-drive");
  const folderId = await getOrCreateDatedFolder("ใบลา", r.start_at.slice(0, 10), emp?.full_name ?? "ไม่ระบุชื่อ");
  const { url } = await generateDocFromTemplate(
    templateId,
    `ใบลา-${dLabel(r.start_at)}-${emp?.full_name ?? ""}`,
    {
    ผู้ลา: emp?.full_name ?? "",
    ชื่อ: emp?.full_name ?? "",
    ตำแหน่ง: emp?.position ?? "",
    ฝ่าย: await deptNameOf(r.employee_id),
    ประเภทการลา: LEAVE_LABELS_TH[r.leave_code],
    วันที่เริ่ม: dLabel(r.start_at),
    วันที่สิ้นสุด: dLabel(r.end_at),
    จำนวนวัน: days,
    เหตุผล: r.reason ?? "",
    วันที่: dLabel(r.created_at),
    หัวหน้าฝ่าย: await deptHeadName(r.employee_id),
    },
    folderId
  );

  const leaveDocId = docIdFromUrl(url);
  if (leaveDocId) {
    if (emp?.signature_url) await stampSignatureAtMarker(leaveDocId, "{{ลายเซ็นผู้ยื่น}}", emp.signature_url);
    if (approverSignatureUrl) await stampSignatureAtMarker(leaveDocId, "{{ลายเซ็นผู้อนุมัติ}}", approverSignatureUrl);
  }

  await admin.from("leave_requests").update({ generated_doc_url: url }).eq("id", id);
  await emailDocIfRequested(sendEmail, r.employee_id, `ใบลา ${dLabel(r.start_at)}`, url);
  return { ok: true, url };
}
