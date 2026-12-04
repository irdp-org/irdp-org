"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdmin } from "@/lib/rbac";
import { notify } from "@/lib/notify";
import { bkkDateKey } from "@/lib/format-th";
import { statusLabel } from "@/lib/tasks";
import type { Database, TaskPriorityT, TaskStatusT } from "@/lib/database.types";

// Visibility/permission is enforced by RLS (0066): every read/write below goes
// through the caller's own session client. The service-role client is used
// only for lookups the caller may not be able to see (names, IT team list for
// notifications) and never to write tasks on someone's behalf.

const PRIORITIES: TaskPriorityT[] = ["low", "normal", "high", "urgent"];
const STATUSES: TaskStatusT[] = ["todo", "in_progress", "waiting", "done", "cancelled"];
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel request body cap (~4.5MB)

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};

function revalidateTasks() {
  revalidatePath("/tasks");
  revalidatePath("/");
}

async function personInfo(employeeId: string) {
  const admin = createAdminClient();
  const { data: emp } = await admin.from("employee_directory").select("id, full_name, department_id").eq("id", employeeId).maybeSingle();
  let deptName: string | null = null;
  if (emp?.department_id) {
    const { data: d } = await admin.from("departments").select("name").eq("id", emp.department_id).maybeSingle();
    deptName = d?.name ?? null;
  }
  return { fullName: emp?.full_name ?? "ไม่ระบุชื่อ", departmentId: emp?.department_id ?? null, deptName };
}

/** Upload attachments to Drive. Folders are grouped, not one per task:
 *   งาน/{ฝ่าย}/{แผนงาน|งานทั่วไป}/{ผู้รับงาน}
 *   แจ้งซ่อม IT/{ปี}/{เดือน}/{ผู้แจ้ง}
 * File names are prefixed with the task title so they stay identifiable. */
async function uploadTaskFiles(
  task: { id: string; kind: string; title: string; plan_name: string | null; assignee_id: string | null; created_by: string; drive_folder_id: string | null },
  files: File[],
  uploaderId: string
): Promise<{ error?: string; folderId?: string }> {
  if (files.length === 0) return {};
  if (files.some((f) => f.size > MAX_UPLOAD_BYTES)) return { error: "ไฟล์ใหญ่เกินไป (ไม่เกิน 4MB ต่อครั้ง)" };

  const { getOrCreatePath, getOrCreateDatedFolder, uploadToDrive } = await import("@/lib/google-drive");
  let folderId = task.drive_folder_id;
  if (!folderId) {
    if (task.kind === "it_request") {
      const requester = await personInfo(task.created_by);
      folderId = await getOrCreateDatedFolder("แจ้งซ่อม IT", bkkDateKey(new Date()), requester.fullName);
    } else {
      const owner = await personInfo(task.assignee_id ?? task.created_by);
      folderId = await getOrCreatePath(["งาน", owner.deptName ?? "ไม่ระบุฝ่าย", task.plan_name || "งานทั่วไป", owner.fullName]);
    }
  }

  const supabase = await createClient();
  for (const file of files) {
    const buf = Buffer.from(await file.arrayBuffer());
    const safeTitle = task.title.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 60);
    const up = await uploadToDrive(buf, `${safeTitle} - ${file.name}`, file.type || "application/octet-stream", folderId);
    const { error } = await supabase.from("task_files").insert({
      task_id: task.id,
      drive_file_id: up.id,
      name: file.name,
      mime_type: file.type || null,
      web_view_link: up.webViewLink,
      uploaded_by: uploaderId,
    });
    if (error) return { error: error.message };
  }
  if (!task.drive_folder_id) await supabase.from("tasks").update({ drive_folder_id: folderId }).eq("id", task.id);
  return { folderId };
}

const filesOf = (fd: FormData) => fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);

async function logUpdate(taskId: string, actorId: string, body: string | null, from?: string | null, to?: string | null) {
  const supabase = await createClient();
  await supabase.from("task_updates").insert({ task_id: taskId, actor_id: actorId, body, from_status: from ?? null, to_status: to ?? null });
}

// ── งานที่มอบหมาย ─────────────────────────────────────────────────────────────

export async function createTask(formData: FormData) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };

  const title = str(formData, "title");
  if (!title) return { error: "กรุณากรอกชื่องาน" };
  const assigneeId = str(formData, "assigneeId") ?? me.id;
  const priority = (str(formData, "priority") ?? "normal") as TaskPriorityT;
  if (!PRIORITIES.includes(priority)) return { error: "ความสำคัญไม่ถูกต้อง" };
  const files = filesOf(formData);
  if (files.some((f) => f.size > MAX_UPLOAD_BYTES)) return { error: "ไฟล์ใหญ่เกินไป (ไม่เกิน 4MB)" };

  const assignee = await personInfo(assigneeId);
  const supabase = await createClient();
  const { data: task, error } = await supabase
    .from("tasks")
    .insert({
      kind: "task",
      title,
      detail: str(formData, "detail"),
      plan_name: str(formData, "planName"),
      department_id: assignee.departmentId,
      created_by: me.id,
      assignee_id: assigneeId,
      due_date: str(formData, "dueDate"),
      priority,
    })
    .select("id, kind, title, plan_name, assignee_id, created_by, drive_folder_id")
    .single();
  if (error || !task) return { error: error?.message ?? "สร้างงานไม่สำเร็จ" };

  await logUpdate(task.id, me.id, assigneeId === me.id ? "สร้างงาน" : `มอบหมายให้ ${assignee.fullName}`, null, "todo");
  try {
    const up = await uploadTaskFiles(task, files, me.id);
    if (up.error) return { error: `สร้างงานแล้ว แต่แนบไฟล์ไม่สำเร็จ: ${up.error}`, id: task.id };
  } catch (err) {
    console.error("[tasks] upload failed", err);
    return { error: "สร้างงานแล้ว แต่แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)", id: task.id };
  }

  if (assigneeId !== me.id) {
    await notify({
      userId: assigneeId,
      type: "task_assigned",
      title: "ได้รับมอบหมายงานใหม่",
      body: `${me.full_name}: ${title}${str(formData, "dueDate") ? ` (กำหนดส่ง ${str(formData, "dueDate")})` : ""}`,
      link: `/tasks?open=${task.id}`,
    });
  }
  revalidateTasks();
  return { ok: true, id: task.id };
}

export async function updateTask(id: string, formData: FormData) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const title = str(formData, "title");
  if (!title) return { error: "กรุณากรอกชื่องาน" };
  const priority = (str(formData, "priority") ?? "normal") as TaskPriorityT;
  if (!PRIORITIES.includes(priority)) return { error: "ความสำคัญไม่ถูกต้อง" };

  const supabase = await createClient();
  const { data: before } = await supabase.from("tasks").select("assignee_id, kind").eq("id", id).maybeSingle();
  if (!before) return { error: "ไม่พบงาน" };

  const patch: Database["public"]["Tables"]["tasks"]["Update"] = {
    title,
    detail: str(formData, "detail"),
    due_date: str(formData, "dueDate"),
    priority,
  };
  let newAssignee: { id: string; name: string } | null = null;
  if (before.kind === "task") {
    patch.plan_name = str(formData, "planName");
    const assigneeId = str(formData, "assigneeId");
    if (assigneeId && assigneeId !== before.assignee_id) {
      const info = await personInfo(assigneeId);
      patch.assignee_id = assigneeId;
      patch.department_id = info.departmentId;
      newAssignee = { id: assigneeId, name: info.fullName };
    }
  } else {
    patch.it_category = str(formData, "itCategory");
    patch.location = str(formData, "location");
  }

  const { error } = await supabase.from("tasks").update(patch).eq("id", id);
  if (error) return { error: error.message };

  if (newAssignee) {
    await logUpdate(id, me.id, `เปลี่ยนผู้รับงานเป็น ${newAssignee.name}`);
    if (newAssignee.id !== me.id) {
      await notify({ userId: newAssignee.id, type: "task_assigned", title: "ได้รับมอบหมายงาน", body: `${me.full_name}: ${title}`, link: `/tasks?open=${id}` });
    }
  } else {
    await logUpdate(id, me.id, "แก้ไขรายละเอียดงาน");
  }
  revalidateTasks();
  return { ok: true };
}

/** Status change (incl. the one-tap ✓ done / undo). Writes the timeline and
 * notifies the other party: the assigner when work is done, the requester
 * when IT moves their ticket. */
export async function setTaskStatus(id: string, status: TaskStatusT, note?: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  if (!STATUSES.includes(status)) return { error: "สถานะไม่ถูกต้อง" };

  const supabase = await createClient();
  const { data: t } = await supabase.from("tasks").select("id, kind, title, status, created_by, assignee_id").eq("id", id).maybeSingle();
  if (!t) return { error: "ไม่พบงาน" };
  if (t.status === status && !note) return { ok: true };

  const { error } = await supabase
    .from("tasks")
    .update({ status, completed_at: status === "done" ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) return { error: error.message };

  await logUpdate(id, me.id, note?.trim() || null, t.status, status);

  const label = statusLabel(status, t.kind);
  if (t.kind === "it_request") {
    if (t.created_by !== me.id) {
      await notify({ userId: t.created_by, type: "it_request_status", title: `แจ้งซ่อม: ${label}`, body: `${t.title}${note ? ` — ${note}` : ""}`, link: `/tasks?tab=it&open=${id}` });
    }
  } else if (status === "done" && t.created_by !== me.id) {
    await notify({ userId: t.created_by, type: "task_done", title: "งานเสร็จแล้ว", body: `${me.full_name}: ${t.title}`, link: `/tasks?tab=assigned&open=${id}` });
  } else if (t.assignee_id && t.assignee_id !== me.id && status !== t.status) {
    await notify({ userId: t.assignee_id, type: "task_status", title: `งาน: ${label}`, body: t.title, link: `/tasks?open=${id}` });
  }
  revalidateTasks();
  return { ok: true };
}

export async function addTaskComment(id: string, body: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const text = body.trim();
  if (!text) return { error: "กรุณาพิมพ์ข้อความ" };

  const supabase = await createClient();
  const { data: t } = await supabase.from("tasks").select("id, kind, title, created_by, assignee_id").eq("id", id).maybeSingle();
  if (!t) return { error: "ไม่พบงาน" };
  await logUpdate(id, me.id, text);

  // Tell the other side of the conversation.
  const recipients = new Set([t.created_by, t.assignee_id].filter((x): x is string => !!x && x !== me.id));
  for (const r of recipients) {
    await notify({ userId: r, type: "task_comment", title: `ความคิดเห็นใหม่: ${t.title}`, body: `${me.full_name}: ${text.slice(0, 120)}`, link: `/tasks?${t.kind === "it_request" ? "tab=it&" : ""}open=${id}` });
  }
  revalidateTasks();
  return { ok: true };
}

export async function attachTaskFiles(id: string, formData: FormData) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const supabase = await createClient();
  const { data: t } = await supabase
    .from("tasks")
    .select("id, kind, title, plan_name, assignee_id, created_by, drive_folder_id")
    .eq("id", id)
    .maybeSingle();
  if (!t) return { error: "ไม่พบงาน" };
  const files = filesOf(formData);
  if (files.length === 0) return { error: "กรุณาเลือกไฟล์" };
  try {
    const up = await uploadTaskFiles(t, files, me.id);
    if (up.error) return { error: up.error };
  } catch (err) {
    console.error("[tasks] upload failed", err);
    return { error: "แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)" };
  }
  await logUpdate(id, me.id, `แนบไฟล์ ${files.map((f) => f.name).join(", ")}`);
  revalidateTasks();
  return { ok: true };
}

export async function deleteTask(id: string) {
  const supabase = await createClient();
  const { error, count } = await supabase.from("tasks").delete({ count: "exact" }).eq("id", id);
  if (error) return { error: error.message };
  if (!count) return { error: "ลบได้เฉพาะผู้สร้างงานหรือแอดมิน" };
  revalidateTasks();
  return { ok: true };
}

// ── แจ้งซ่อม IT ───────────────────────────────────────────────────────────────

export async function createItRequest(formData: FormData) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const title = str(formData, "title");
  if (!title) return { error: "กรุณากรอกอาการ/เรื่องที่แจ้ง" };
  const priority = (str(formData, "priority") ?? "normal") as TaskPriorityT;
  if (!PRIORITIES.includes(priority)) return { error: "ความเร่งด่วนไม่ถูกต้อง" };
  const files = filesOf(formData);
  if (files.some((f) => f.size > MAX_UPLOAD_BYTES)) return { error: "ไฟล์ใหญ่เกินไป (ไม่เกิน 4MB)" };

  const supabase = await createClient();
  const { data: task, error } = await supabase
    .from("tasks")
    .insert({
      kind: "it_request",
      title,
      detail: str(formData, "detail"),
      it_category: str(formData, "itCategory"),
      location: str(formData, "location"),
      department_id: me.department_id,
      created_by: me.id,
      priority,
    })
    .select("id, kind, title, plan_name, assignee_id, created_by, drive_folder_id")
    .single();
  if (error || !task) return { error: error?.message ?? "แจ้งเรื่องไม่สำเร็จ" };

  await logUpdate(task.id, me.id, "แจ้งเรื่อง", null, "todo");
  try {
    const up = await uploadTaskFiles(task, files, me.id);
    if (up.error) return { error: `แจ้งเรื่องแล้ว แต่แนบไฟล์ไม่สำเร็จ: ${up.error}`, id: task.id };
  } catch (err) {
    console.error("[tasks] upload failed", err);
    return { error: "แจ้งเรื่องแล้ว แต่แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)", id: task.id };
  }

  const admin = createAdminClient();
  const { data: team } = await admin.from("it_team").select("employee_id");
  for (const m of team ?? []) {
    if (m.employee_id === me.id) continue;
    await notify({
      userId: m.employee_id,
      type: "it_request_new",
      title: `แจ้งซ่อม IT${priority === "urgent" ? " (ด่วน)" : ""}`,
      body: `${me.full_name}: ${title}${str(formData, "location") ? ` @ ${str(formData, "location")}` : ""}`,
      link: `/tasks?tab=it&open=${task.id}`,
    });
  }
  revalidateTasks();
  return { ok: true, id: task.id };
}

/** IT team member takes a ticket: becomes the assignee, status → in progress. */
export async function takeItRequest(id: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const supabase = await createClient();
  const { data: t } = await supabase.from("tasks").select("id, title, status, created_by, kind").eq("id", id).maybeSingle();
  if (!t || t.kind !== "it_request") return { error: "ไม่พบเรื่องแจ้งซ่อม" };

  const { error } = await supabase.from("tasks").update({ assignee_id: me.id, status: "in_progress" }).eq("id", id);
  if (error) return { error: error.message };
  await logUpdate(id, me.id, `${me.full_name} รับเรื่อง`, t.status, "in_progress");
  if (t.created_by !== me.id) {
    await notify({ userId: t.created_by, type: "it_request_status", title: "IT รับเรื่องแล้ว", body: `${me.full_name} กำลังดำเนินการ: ${t.title}`, link: `/tasks?tab=it&open=${id}` });
  }
  revalidateTasks();
  return { ok: true };
}

/** Write the result report (วิธีแก้ / ผลการดำเนินการ) and optionally close. */
export async function saveItResult(id: string, resultNote: string, close: boolean) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const note = resultNote.trim();
  if (!note) return { error: "กรุณาเขียนรายงานผล" };

  const supabase = await createClient();
  const { data: t } = await supabase.from("tasks").select("id, title, status, created_by, kind").eq("id", id).maybeSingle();
  if (!t) return { error: "ไม่พบเรื่อง" };

  const patch: { result_note: string; status?: TaskStatusT; completed_at?: string } = { result_note: note };
  if (close) {
    patch.status = "done";
    patch.completed_at = new Date().toISOString();
  }
  const { error } = await supabase.from("tasks").update(patch).eq("id", id);
  if (error) return { error: error.message };

  await logUpdate(id, me.id, `รายงานผล: ${note}`, close ? t.status : null, close ? "done" : null);
  if (t.created_by !== me.id) {
    await notify({
      userId: t.created_by,
      type: "it_request_status",
      title: close ? "แจ้งซ่อม: เสร็จสิ้น" : "แจ้งซ่อม: อัปเดตผล",
      body: `${t.title} — ${note.slice(0, 120)}`,
      link: `/tasks?tab=${t.kind === "it_request" ? "it" : "mine"}&open=${id}`,
    });
  }
  revalidateTasks();
  return { ok: true };
}

// ── รายละเอียด (โหลดตอนเปิดชีต) ─────────────────────────────────────────────

/** Files + timeline for one task, read with the caller's session (RLS). */
export async function getTaskDetail(id: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" as const };
  const supabase = await createClient();
  const [{ data: files }, { data: updates }] = await Promise.all([
    supabase.from("task_files").select("id, name, web_view_link, mime_type, uploaded_by, created_at").eq("task_id", id).order("created_at"),
    supabase.from("task_updates").select("id, actor_id, body, from_status, to_status, created_at").eq("task_id", id).order("created_at"),
  ]);
  const ids = [...new Set([...(files ?? []).map((f) => f.uploaded_by), ...(updates ?? []).map((u) => u.actor_id)].filter((x): x is string => !!x))];
  const { data: people } = ids.length ? await supabase.from("employee_directory").select("id, full_name").in("id", ids) : { data: [] };
  const name = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  return {
    files: (files ?? []).map((f) => ({ id: f.id, name: f.name, web_view_link: f.web_view_link, mime_type: f.mime_type, uploader_name: (f.uploaded_by && name.get(f.uploaded_by)) || "—", created_at: f.created_at })),
    updates: (updates ?? []).map((u) => ({ id: u.id, actor_name: (u.actor_id && name.get(u.actor_id)) || "—", body: u.body, from_status: u.from_status, to_status: u.to_status, created_at: u.created_at })),
  };
}

// ── ทีม IT (แอดมิน) ────────────────────────────────────────────────────────────

export async function addItTeamMember(employeeId: string) {
  const me = await getCurrentEmployee();
  if (!me || !isAdmin(me.role)) return { error: "เฉพาะแอดมิน" };
  const supabase = await createClient();
  const { error } = await supabase.from("it_team").insert({ employee_id: employeeId });
  if (error && !error.message.includes("duplicate")) return { error: error.message };
  revalidateTasks();
  return { ok: true };
}

export async function removeItTeamMember(employeeId: string) {
  const me = await getCurrentEmployee();
  if (!me || !isAdmin(me.role)) return { error: "เฉพาะแอดมิน" };
  const supabase = await createClient();
  const { error } = await supabase.from("it_team").delete().eq("employee_id", employeeId);
  if (error) return { error: error.message };
  revalidateTasks();
  return { ok: true };
}
