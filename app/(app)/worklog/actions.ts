"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { isOversight, isHeadOf } from "@/lib/rbac";
import { notify } from "@/lib/notify";
import { attachmentIdsFrom, linkAttachments, trashAttachmentsOf } from "@/lib/attachments";

export type WorkLogInput = {
  workDate: string; // yyyy-MM-dd, ย้อนหลังได้
  startTime: string | null; // HH:mm
  endTime: string | null; // HH:mm
  tasks: string | null;
};

function parseInput(formData: FormData): WorkLogInput | { error: string } {
  const workDate = formData.get("workDate");
  if (typeof workDate !== "string" || !workDate) return { error: "กรุณาเลือกวันที่" };
  const startTime = (formData.get("startTime") as string) || null;
  const endTime = (formData.get("endTime") as string) || null;
  if (startTime && endTime && endTime <= startTime) {
    return { error: "เวลาเลิกงานต้องมากกว่าเวลาเริ่มงาน" };
  }
  const tasks = (formData.get("tasks") as string) || null;
  return { workDate, startTime, endTime, tasks };
}

/** Smart-search project lookup: reuse an existing project (case-insensitive,
 * trimmed match) or create it on first use — shared across the whole org so
 * everyone converges on the same spelling instead of duplicating near-same names. */
async function getOrCreateProjectId(name: string, employeeId: string): Promise<string | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("projects")
    .select("id, name")
    .ilike("name", trimmed)
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id;
  const { data: created, error } = await admin
    .from("projects")
    .insert({ name: trimmed, created_by: employeeId })
    .select("id")
    .single();
  if (error || !created) return null;
  return created.id;
}

/** Files were uploaded while the form was open (components/files/FileUploader); tie them to the
 * saved entry — they move into 01 พนักงาน/<คน>/01 บันทึกเวลาทำงาน/<ปี>/<เดือน>. */
async function linkFiles(formData: FormData, workLogId: string, employee: NonNullable<Awaited<ReturnType<typeof getCurrentEmployee>>>) {
  const ids = attachmentIdsFrom(formData);
  if (ids.length === 0) return null;
  try {
    const res = await linkAttachments("worklog", workLogId, ids, employee);
    return res.error ?? null;
  } catch (err) {
    console.error("[worklog] linking attachments failed", err);
    return "บันทึกแล้ว แต่ผูกไฟล์แนบไม่สำเร็จ";
  }
}

export async function createWorkLog(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const parsed = parseInput(formData);
  if ("error" in parsed) return parsed;

  const projectName = String(formData.get("projectName") ?? "").trim();
  const projectId = projectName ? await getOrCreateProjectId(projectName, employee.id) : null;

  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("work_logs")
    .insert({
      employee_id: employee.id,
      work_date: parsed.workDate,
      start_time: parsed.startTime,
      end_time: parsed.endTime,
      tasks: parsed.tasks,
      project_id: projectId,
    })
    .select("id")
    .single();
  if (error || !row) return { error: error?.message ?? "บันทึกไม่สำเร็จ" };

  // The entry is saved either way; a linking problem is reported, not treated as a failed save.
  const warning = await linkFiles(formData, row.id, employee);
  revalidatePath("/worklog");
  return { ok: true, warning };
}

export async function updateWorkLog(id: string, formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const parsed = parseInput(formData);
  if ("error" in parsed) return parsed;

  const projectName = String(formData.get("projectName") ?? "").trim();
  const projectId = projectName ? await getOrCreateProjectId(projectName, employee.id) : null;

  const supabase = await createClient();
  const { error } = await supabase
    .from("work_logs")
    .update({
      work_date: parsed.workDate,
      start_time: parsed.startTime,
      end_time: parsed.endTime,
      // A person saving the form has confirmed the time themselves, so it's
      // no longer a system-filled (auto check-out) value.
      end_auto: false,
      tasks: parsed.tasks,
      project_id: projectId,
    })
    .eq("id", id);
  if (error) return { error: error.message };

  const warning = await linkFiles(formData, id, employee);
  revalidatePath("/worklog");
  return { ok: true, warning };
}

/**
 * "เช็คเอ้าท์" for today's quick check-in (/checkin): stamps the actual
 * current Bangkok time as end_time — after 17:00 too, that's real overtime
 * worked. Only today's own open entry; anything left open is closed at 17:00
 * by the nightly auto check-out cron instead.
 */
export async function checkOutWorkLog(id: string) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const { bkkDateKey, bkkTimeHHMM } = await import("@/lib/format-th");
  const now = new Date();
  const supabase = await createClient();
  const { data: log } = await supabase
    .from("work_logs")
    .select("id, employee_id, work_date, start_time, end_time")
    .eq("id", id)
    .maybeSingle();
  if (!log || log.employee_id !== employee.id) return { error: "ไม่พบรายการ" };
  if (log.end_time) return { error: "เช็คเอ้าท์ไปแล้ว" };
  if (log.work_date !== bkkDateKey(now)) return { error: "เช็คเอ้าท์ได้เฉพาะรายการของวันนี้" };

  const endTime = bkkTimeHHMM(now);
  if (log.start_time && endTime <= log.start_time.slice(0, 5)) return { error: "เวลาเช็คเอ้าท์ต้องหลังเวลาเช็คอิน" };

  const { error } = await supabase
    .from("work_logs")
    .update({ end_time: endTime, end_auto: false })
    .eq("id", id)
    .is("end_time", null);
  if (error) return { error: error.message };

  revalidatePath("/checkin");
  revalidatePath("/worklog");
  return { ok: true, endTime };
}

export async function deleteWorkLog(id: string) {
  const supabase = await createClient();
  const { error, count } = await supabase.from("work_logs").delete({ count: "exact" }).eq("id", id);
  if (error) return { error: error.message };
  // Its files go to the Drive trash with it (recoverable for 30 days).
  if (count) await trashAttachmentsOf(["worklog"], id).catch((err) => console.error("[worklog] trashing files failed", err));
  revalidatePath("/worklog");
  return { ok: true };
}

/** หัวหน้าฝ่าย/admin/hr/exec รับทราบ + คอมเมนต์ไดอารี่ของพนักงานคนหนึ่ง ทีละวัน. */
export async function acknowledgeDay(employeeId: string, logDate: string, comment: string) {
  const actor = await getCurrentEmployee();
  if (!actor) return { error: "unauthorized" };

  const admin = createAdminClient();
  const { data: target } = await admin.from("employees").select("department_id, full_name").eq("id", employeeId).single();
  if (!target) return { error: "ไม่พบพนักงาน" };

  const allowed = isOversight(actor.role) || isHeadOf(actor.role, actor.department_id, target.department_id);
  if (!allowed) return { error: "ไม่มีสิทธิ์" };

  const { error } = await admin
    .from("day_acknowledgements")
    .upsert(
      { employee_id: employeeId, log_date: logDate, comment: comment || null, acknowledged_by: actor.id, updated_at: new Date().toISOString() },
      { onConflict: "employee_id,log_date" }
    );
  if (error) return { error: error.message };

  if (employeeId !== actor.id) {
    await notify({
      userId: employeeId,
      type: "worklog_ack",
      title: comment ? "หัวหน้าฝ่ายคอมเมนต์บันทึกเวลาทำงานของคุณ" : "หัวหน้าฝ่ายรับทราบบันทึกเวลาทำงานของคุณ",
      body: `วันที่ ${logDate}${comment ? ` — ${comment}` : ""}`,
      link: "/worklog",
    });
  }

  revalidatePath("/worklog");
  return { ok: true };
}
