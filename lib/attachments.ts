import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { driveClient } from "@/lib/google-sa";
import { deleteFromDrive } from "@/lib/google-drive";
import { findRule } from "@/lib/iso-records";
import { recordFileBase, recordFileName } from "@/lib/iso-records-shared";
import { announcementFolder, attachmentFileName, employeeDatedFolder, safeName, stagingFolder, taskFolder } from "@/lib/drive-layout";
import { bkkDateKey } from "@/lib/format-th";
import { canEdit, isOversight } from "@/lib/rbac";
import type { Employee } from "@/lib/auth";
import { isAttachmentModule, type AttachmentDto, type AttachmentModule } from "@/lib/attachments-shared";

/**
 * Attachments register (0078) — docs/file-storage-design.md §4.
 *
 * Flow: the browser asks for an upload (app/(app)/files/actions.ts → beginUpload), streams the
 * file in chunks through /api/files/<id>/chunk, and gets an attachment id back. A file picked
 * while a form is still being filled in goes to "00 รอผูกรายการ" first; saving the form calls
 * linkAttachments(), which moves it into the record's real folder under a readable name.
 * Viewing always goes through /api/files/<id>, which asks the record's own RLS whether the
 * viewer may see it — so a file is visible to exactly the people who can see its record.
 */

export type Me = Pick<Employee, "id" | "role" | "department_id" | "full_name" | "employee_code">;

type WorklogCtx = { kind: "worklog"; id: string; employeeId: string; workDate: string; person: { id: string; full_name: string; employee_code: string | null } };
type TaskCtx = {
  kind: "task";
  id: string;
  taskKind: string;
  title: string;
  planName: string | null;
  createdAt: string;
  createdBy: string;
  departmentId: string | null;
};
type AnnouncementCtx = { kind: "announcement"; id: string; title: string; createdAt: string };
type IsoRecordCtx = {
  kind: "record";
  id: string;
  ruleKey: string;
  docDate: string;
  subject: string;
  refNo: string | null;
  folderId: string;
  confidential: boolean;
  employeeId: string;
};
type RecordCtx = WorklogCtx | TaskCtx | AnnouncementCtx | IsoRecordCtx;

type Handler = {
  table: "work_logs" | "tasks" | "announcements" | "qms_records";
  /** Shown in file names: 2569-12-23_<typeLabel>_<ชื่อเดิม> */
  typeLabel: string;
  /** The record, if `me` may attach files to it. */
  load(recordId: string, me: Me): Promise<RecordCtx | null>;
  /** Where its files live, the date used in their names, and whose files they are. */
  target(ctx: RecordCtx, me: Me): Promise<{ folderId: string; isoDate: string; employeeId: string }>;
  afterLinked?(ctx: RecordCtx, names: string[], me: Me): Promise<void>;
  /** Drive file name, when the menu has its own naming rule. */
  driveName?(ctx: RecordCtx, originalName: string): Promise<string>;
  restricted?(ctx: RecordCtx): boolean;
};

async function loadTask(recordId: string, kind: "task" | "it_request"): Promise<TaskCtx | null> {
  // The caller's own session: RLS decides who takes part in a task.
  const supabase = await createClient();
  const { data: t } = await supabase
    .from("tasks")
    .select("id, kind, title, plan_name, created_at, created_by, department_id")
    .eq("id", recordId)
    .maybeSingle();
  if (!t || t.kind !== kind) return null;
  return { kind: "task", id: t.id, taskKind: t.kind, title: t.title, planName: t.plan_name, createdAt: t.created_at, createdBy: t.created_by, departmentId: t.department_id };
}

async function taskTarget(ctx: RecordCtx, me: Me) {
  if (ctx.kind !== "task") throw new Error("not a task");
  const admin = createAdminClient();
  const [{ data: dept }, { data: requester }] = await Promise.all([
    ctx.departmentId ? admin.from("departments").select("name").eq("id", ctx.departmentId).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("employees").select("full_name").eq("id", ctx.createdBy).maybeSingle(),
  ]);
  const folderId = await taskFolder(
    { id: ctx.id, kind: ctx.taskKind, title: ctx.title, plan_name: ctx.planName, created_at: ctx.createdAt },
    { deptName: dept?.name ?? null, requesterName: requester?.full_name ?? null, createdDate: bkkDateKey(ctx.createdAt) }
  );
  return { folderId, isoDate: bkkDateKey(new Date()), employeeId: me.id };
}

async function logTaskFiles(ctx: RecordCtx, names: string[], me: Me) {
  if (ctx.kind !== "task" || names.length === 0) return;
  const supabase = await createClient();
  await supabase.from("task_updates").insert({ task_id: ctx.id, actor_id: me.id, body: `แนบไฟล์ ${names.join(", ")}` });
}

const HANDLERS: Record<AttachmentModule, Handler> = {
  worklog: {
    table: "work_logs",
    typeLabel: "บันทึกงาน",
    async load(recordId, me) {
      const admin = createAdminClient();
      const { data: w } = await admin.from("work_logs").select("id, employee_id, work_date").eq("id", recordId).maybeSingle();
      if (!w || w.employee_id !== me.id) return null; // only the owner attaches to their own diary
      return { kind: "worklog", id: w.id, employeeId: w.employee_id, workDate: w.work_date, person: { id: me.id, full_name: me.full_name, employee_code: me.employee_code } };
    },
    async target(ctx) {
      if (ctx.kind !== "worklog") throw new Error("not a worklog");
      const folderId = await employeeDatedFolder(ctx.person, "worklog", ctx.workDate);
      return { folderId, isoDate: ctx.workDate, employeeId: ctx.employeeId };
    },
  },
  task: { table: "tasks", typeLabel: "งาน", load: (id) => loadTask(id, "task"), target: taskTarget, afterLinked: logTaskFiles },
  it_request: { table: "tasks", typeLabel: "แจ้งซ่อม", load: (id) => loadTask(id, "it_request"), target: taskTarget, afterLinked: logTaskFiles },
  // Posters / PDFs on a news item. Only admin/HR (who write announcements) attach; everyone who
  // can read the announcement (published → all staff, per its RLS) can open them.
  announcement: {
    table: "announcements",
    typeLabel: "ประกาศ",
    async load(recordId, me) {
      if (!canEdit(me.role)) return null;
      const admin = createAdminClient();
      const { data: a } = await admin.from("announcements").select("id, title, created_at").eq("id", recordId).maybeSingle();
      return a ? { kind: "announcement", id: a.id, title: a.title, createdAt: a.created_at } : null;
    },
    async target(ctx, me) {
      if (ctx.kind !== "announcement") throw new Error("not an announcement");
      const createdDate = bkkDateKey(ctx.createdAt);
      const folderId = await announcementFolder({ id: ctx.id, title: ctx.title }, createdDate);
      return { folderId, isoDate: createdDate, employeeId: me.id };
    },
  },
  // Filled-in ISO forms (/records). Files can only be added while the record is still a draft of
  // the person sending it — a submitted record is fixed (ISO 9001 7.5.3).
  record: {
    table: "qms_records",
    typeLabel: "บันทึก",
    async load(recordId, me) {
      const admin = createAdminClient();
      const { data: r } = await admin
        .from("qms_records")
        .select("id, rule_key, doc_date, subject, ref_no, drive_folder_id, confidential, submitted_by, status")
        .eq("id", recordId)
        .maybeSingle();
      if (!r || r.submitted_by !== me.id || r.status !== "draft") return null;
      return { kind: "record", id: r.id, ruleKey: r.rule_key, docDate: r.doc_date, subject: r.subject, refNo: r.ref_no, folderId: r.drive_folder_id, confidential: r.confidential, employeeId: r.submitted_by };
    },
    async target(ctx) {
      if (ctx.kind !== "record") throw new Error("not a record");
      return { folderId: ctx.folderId, isoDate: ctx.docDate, employeeId: ctx.employeeId };
    },
    async driveName(ctx, originalName) {
      if (ctx.kind !== "record") throw new Error("not a record");
      const rule = await findRule(ctx.ruleKey);
      if (!rule) throw new Error("unknown record rule");
      const admin = createAdminClient();
      const { count } = await admin.from("file_attachments").select("id", { count: "exact", head: true }).eq("module", "record").eq("record_id", ctx.id).neq("status", "trashed");
      return recordFileName(recordFileBase(rule, ctx), originalName, (count ?? 0) + 1);
    },
    restricted: (ctx) => ctx.kind === "record" && ctx.confidential,
  },
};

export const moduleTable = (m: AttachmentModule) => HANDLERS[m].table;

/** Where a new upload goes: straight into the record's folder when it already exists,
 * otherwise the staging folder until the form is saved. */
export async function resolveUploadTarget(
  module: AttachmentModule,
  recordId: string | null,
  originalName: string,
  me: Me
): Promise<{ error: string } | { folderId: string; driveName: string; recordId: string | null; employeeId: string; restricted: boolean }> {
  if (!recordId) {
    if (module === "record") return { error: "ต้องสร้างบันทึกก่อนแนบไฟล์" };
    return { folderId: await stagingFolder(), driveName: `${Date.now()}_${safeName(originalName, 120)}`, recordId: null, employeeId: me.id, restricted: false };
  }
  const h = HANDLERS[module];
  const ctx = await h.load(recordId, me);
  if (!ctx) return { error: "ไม่มีสิทธิ์แนบไฟล์ในรายการนี้" };
  const t = await h.target(ctx, me);
  const driveName = h.driveName ? await h.driveName(ctx, originalName) : attachmentFileName(t.isoDate, h.typeLabel, originalName);
  return { folderId: t.folderId, driveName, recordId, employeeId: t.employeeId, restricted: h.restricted?.(ctx) ?? false };
}

/** Called when a chunked upload straight into an existing record finishes. */
export async function afterDirectUpload(module: AttachmentModule, recordId: string, name: string, me: Me): Promise<void> {
  const h = HANDLERS[module];
  if (!h.afterLinked) return;
  const ctx = await h.load(recordId, me);
  if (ctx) await h.afterLinked(ctx, [name], me).catch((e) => console.error("[attachments] afterLinked failed", e));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const attachmentIdsFrom = (fd: FormData, field = "attachmentIds") =>
  fd.getAll(field).filter((v): v is string => typeof v === "string" && UUID.test(v));

/**
 * Ties files picked in a form to the record the form just saved: moves each one from the
 * staging folder into the record's folder and renames it 2569-12-23_<ประเภท>_<ชื่อเดิม>.
 * Only the uploader's own, not-yet-linked, finished uploads are touched.
 */
export async function linkAttachments(module: AttachmentModule, recordId: string, ids: string[], me: Me): Promise<{ error?: string; linked: number }> {
  if (ids.length === 0) return { linked: 0 };
  const h = HANDLERS[module];
  const ctx = await h.load(recordId, me);
  if (!ctx) return { error: "ไม่มีสิทธิ์แนบไฟล์ในรายการนี้", linked: 0 };

  const admin = createAdminClient();
  const { data: rows } = await admin
    .from("file_attachments")
    .select("id, name, drive_file_id, drive_folder_id")
    .in("id", ids)
    .eq("uploaded_by", me.id)
    .eq("module", module)
    .eq("status", "ready")
    .is("record_id", null);
  if (!rows?.length) return { linked: 0 };

  const t = await h.target(ctx, me);
  const drive = driveClient();
  const done: string[] = [];
  for (const a of rows) {
    if (!a.drive_file_id) continue;
    try {
      await drive.files.update({
        fileId: a.drive_file_id,
        addParents: t.folderId,
        removeParents: a.drive_folder_id && a.drive_folder_id !== t.folderId ? a.drive_folder_id : undefined,
        requestBody: { name: attachmentFileName(t.isoDate, h.typeLabel, a.name) },
        supportsAllDrives: true,
      });
    } catch (err) {
      // The file is still safe in the staging folder; link the row anyway so it shows on the record.
      console.error("[attachments] move to record folder failed", a.id, err);
    }
    await admin
      .from("file_attachments")
      .update({ record_id: recordId, employee_id: t.employeeId, drive_folder_id: t.folderId })
      .eq("id", a.id);
    done.push(a.name);
  }
  if (h.afterLinked) await h.afterLinked(ctx, done, me).catch((e) => console.error("[attachments] afterLinked failed", e));
  return { linked: done.length };
}

/** May `me` open this file? Owner/uploader always; HR/admin/exec for normal files;
 * otherwise whoever the record's own RLS lets read the record. */
export async function canViewAttachment(
  att: { uploaded_by: string; employee_id: string | null; record_id: string | null; module: string; restricted: boolean },
  me: Me
): Promise<boolean> {
  if (att.uploaded_by === me.id) return true;
  // ISO records have their own visibility (qms_records RLS) — no blanket HR/exec access.
  if (att.module === "record") {
    if (!att.record_id) return false;
    const own = await createClient();
    const { data: rec } = await own.from("qms_records").select("id").eq("id", att.record_id).maybeSingle();
    return !!rec;
  }
  if (att.employee_id === me.id) return true;
  if (att.restricted ? canEdit(me.role) : isOversight(me.role)) return true;
  if (!att.record_id || !isAttachmentModule(att.module)) return false;
  const supabase = await createClient();
  const { data } = await supabase.from(HANDLERS[att.module].table).select("id").eq("id", att.record_id).maybeSingle();
  return !!data;
}

/** Files of many records at once, keyed by record id. Call only for records the viewer has
 * already been allowed to read (e.g. rows just fetched with their own session). */
export async function listAttachments(modules: AttachmentModule[], recordIds: string[]): Promise<Map<string, AttachmentDto[]>> {
  const out = new Map<string, AttachmentDto[]>();
  if (recordIds.length === 0) return out;
  const admin = createAdminClient();
  const { data } = await admin
    .from("file_attachments")
    .select("id, record_id, name, mime_type, size_bytes, created_at, uploaded_by")
    .in("module", modules)
    .in("record_id", recordIds)
    .eq("status", "ready")
    .order("created_at");
  for (const a of data ?? []) {
    if (!a.record_id) continue;
    const list = out.get(a.record_id) ?? [];
    list.push({ id: a.id, name: a.name, mimeType: a.mime_type, size: a.size_bytes, createdAt: a.created_at, uploadedBy: a.uploaded_by });
    out.set(a.record_id, list);
  }
  return out;
}

async function trashRows(rows: { id: string; drive_file_id: string | null }[]) {
  const admin = createAdminClient();
  for (const r of rows) {
    if (r.drive_file_id) await deleteFromDrive(r.drive_file_id); // moves to the Drive trash (30-day undo)
    await admin.from("file_attachments").update({ status: "trashed", trashed_at: new Date().toISOString(), upload_session: null }).eq("id", r.id);
  }
}

/** Remove one file. Allowed: whoever uploaded it, the owner of a diary entry, HR/admin. */
export async function removeAttachment(id: string, me: Me): Promise<{ error?: string; module?: string; recordId?: string | null; name?: string }> {
  const admin = createAdminClient();
  const { data: a } = await admin
    .from("file_attachments")
    .select("id, module, record_id, employee_id, uploaded_by, name, drive_file_id, status")
    .eq("id", id)
    .maybeSingle();
  if (!a || a.status === "trashed") return { error: "ไม่พบไฟล์" };
  if (a.module === "record" && a.record_id) {
    const { data: rec } = await admin.from("qms_records").select("status").eq("id", a.record_id).maybeSingle();
    if (rec && rec.status !== "draft") return { error: "บันทึกที่ส่งเข้าทะเบียนแล้วลบไฟล์ไม่ได้ — ใช้ยกเลิกรายการแทน" };
  }
  const ownsRecord = a.module === "worklog" && a.employee_id === me.id;
  if (a.uploaded_by !== me.id && !ownsRecord && !canEdit(me.role)) return { error: "ไม่มีสิทธิ์ลบไฟล์นี้" };
  await trashRows([a]);
  if (a.record_id && (a.module === "task" || a.module === "it_request")) {
    const supabase = await createClient();
    await supabase.from("task_updates").insert({ task_id: a.record_id, actor_id: me.id, body: `ลบไฟล์ ${a.name}` });
  }
  return { module: a.module, recordId: a.record_id, name: a.name };
}

/** After a record is deleted: send its files to the Drive trash too. */
export async function trashAttachmentsOf(modules: AttachmentModule[], recordId: string): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin.from("file_attachments").select("id, drive_file_id").in("module", modules).eq("record_id", recordId).neq("status", "trashed");
  if (data?.length) await trashRows(data);
}
