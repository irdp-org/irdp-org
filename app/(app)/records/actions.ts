"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { trashAttachmentsOf } from "@/lib/attachments";
import { FolderError, findRule, isRuleOpen, markFileCancelled, projectSuggestions, publishedDocs, resolveRecordFolder } from "@/lib/iso-records";
import { CAR_NO, cleanSegment, isIsoDate, recordFileBase, retentionDue } from "@/lib/iso-records-shared";
import { isAdmin } from "@/lib/rbac";

export type CreateRecordInput = {
  ruleKey: string;
  docDate: string;
  subject: string;
  note?: string;
  departmentId?: string | null;
  workFolder?: string | null;
  project?: string | null;
  roundNo?: number | null;
  carNo?: string | null;
  employeeId?: string | null;
};

export type CreatedRecord = { id: string; folderPath: string; refNo: string | null; fileBase: string };

async function departmentName(id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const { data } = await createAdminClient().from("departments").select("name").eq("id", id).maybeSingle();
  return data?.name ?? null;
}

/** Step 1: find the folder, issue a number if the form needs one, and register a draft. */
export async function createRecord(input: CreateRecordInput): Promise<{ error: string } | CreatedRecord> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const rule = await findRule(String(input.ruleKey));
  if (!rule || rule.method === "system") return { error: "ฟอร์มนี้ส่งเข้าทะเบียนไม่ได้" };
  const published = await publishedDocs();
  if (!isRuleOpen(rule, published)) return { error: "ฟอร์มนี้ยังไม่ประกาศใช้" };

  const docDate = String(input.docDate ?? "");
  if (!isIsoDate(docDate)) return { error: "เลือกวันที่ในเอกสาร" };
  const subject = cleanSegment(String(input.subject ?? ""), 80);
  if (!subject) return { error: "กรอกเรื่อง" };
  const carNo = input.carNo?.trim().toUpperCase() || null;
  if (rule.shape === "car" && carNo && !CAR_NO.test(carNo)) return { error: "เลข CAR ต้องเป็นรูปแบบ CAR-2570-001" };

  const departmentId = (rule.byDepartment ? input.departmentId : me.department_id) || null;
  const admin = createAdminClient();

  let employeeCode: string | null = null;
  if (rule.shape === "employee") {
    const { data: emp } = await admin.from("employees").select("employee_code").eq("id", input.employeeId || me.id).maybeSingle();
    employeeCode = emp?.employee_code ?? null;
  }

  let folder: Awaited<ReturnType<typeof resolveRecordFolder>>;
  try {
    folder = await resolveRecordFolder(
      {
        rule,
        docDate,
        subject,
        departmentName: await departmentName(departmentId),
        workFolder: input.workFolder,
        project: input.project,
        roundNo: input.roundNo,
        carNo,
        employeeCode,
      },
      async (yearBe) => {
        const { data, error } = await admin.rpc("fn_next_record_seq", { p_counter: "CAR", p_year_be: yearBe });
        if (error || !data) throw new FolderError("ออกเลข CAR ไม่สำเร็จ");
        return `CAR-${yearBe}-${String(data).padStart(3, "0")}`;
      }
    );
  } catch (err) {
    if (err instanceof FolderError) return { error: err.message };
    console.error("[records] preparing the folder failed", err);
    return { error: "เตรียมโฟลเดอร์ใน Drive ไม่สำเร็จ ลองใหม่อีกครั้ง" };
  }

  const { data, error } = await admin
    .from("qms_records")
    .insert({
      rule_key: rule.key,
      form_code: rule.formCode,
      form_document_id: published.get(rule.docCode ?? rule.pmCode)?.id ?? null,
      title: rule.title,
      doc_date: docDate,
      subject,
      ref_no: folder.carNo,
      note: String(input.note ?? "").trim().slice(0, 500) || null,
      department_id: departmentId,
      submitted_by: me.id,
      drive_folder_id: folder.folderId,
      folder_path: folder.folderPath,
      confidential: rule.confidential,
      retention_text: rule.retention.text,
      retention_due: retentionDue(rule, docDate),
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[records] insert failed", error);
    return { error: "บันทึกลงทะเบียนไม่สำเร็จ" };
  }
  return { id: data.id, folderPath: folder.folderPath, refNo: folder.carNo, fileBase: recordFileBase(rule, { docDate, subject, refNo: folder.carNo }) };
}

async function myDraft(id: string, employeeId: string) {
  const { data } = await createAdminClient().from("qms_records").select("id, status, submitted_by, ref_no").eq("id", id).maybeSingle();
  return data && data.submitted_by === employeeId && data.status === "draft" ? data : null;
}

/** Step 3: the files are up — the record is now in the register. */
export async function finalizeRecord(id: string): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  if (!(await myDraft(id, me.id))) return { error: "ไม่พบรายการที่รอส่ง" };
  const admin = createAdminClient();
  const { count } = await admin.from("file_attachments").select("id", { count: "exact", head: true }).eq("module", "record").eq("record_id", id).eq("status", "ready");
  if (!count) return { error: "ยังไม่มีไฟล์ที่อัปโหลดสำเร็จ" };
  const { error } = await admin.from("qms_records").update({ status: "active", submitted_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: "บันทึกไม่สำเร็จ" };
  revalidatePath("/records");
  return {};
}

/** Throw away a draft that was never submitted (its files go to the Drive trash). */
export async function discardDraft(id: string): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const draft = await myDraft(id, me.id);
  if (!draft) return { error: "ไม่พบรายการที่รอส่ง" };
  await trashAttachmentsOf(["record"], id);
  // An issued number (CAR) must stay accounted for in the register, so that row is kept as cancelled.
  const table = createAdminClient().from("qms_records");
  const { error } = draft.ref_no
    ? await table.update({ status: "cancelled", cancel_reason: "ทิ้งร่างก่อนส่ง", cancelled_by: me.id, cancelled_at: new Date().toISOString() }).eq("id", id)
    : await table.delete().eq("id", id).eq("status", "draft");
  if (error) return { error: "ลบร่างไม่สำเร็จ" };
  revalidatePath("/records");
  return {};
}

/** Sent by mistake: the record stays in the register, marked cancelled. Submitter or DCC. */
export async function cancelRecord(id: string, reason: string): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const why = String(reason ?? "").trim().slice(0, 300);
  if (!why) return { error: "กรอกเหตุผลที่ยกเลิก" };
  const admin = createAdminClient();
  const { data: r } = await admin.from("qms_records").select("id, status, submitted_by").eq("id", id).maybeSingle();
  if (!r || r.status !== "active") return { error: "ไม่พบรายการ" };
  if (r.submitted_by !== me.id && !isAdmin(me.role)) {
    const { data: dcc } = await admin.from("qms_document_controllers").select("employee_id").eq("employee_id", me.id).maybeSingle();
    if (!dcc) return { error: "ยกเลิกได้เฉพาะผู้ส่งหรือ DCC" };
  }
  const { error } = await admin
    .from("qms_records")
    .update({ status: "cancelled", cancel_reason: why, cancelled_by: me.id, cancelled_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: "ยกเลิกไม่สำเร็จ" };
  const { data: files } = await admin.from("file_attachments").select("drive_file_id").eq("module", "record").eq("record_id", id).eq("status", "ready");
  for (const f of files ?? []) {
    if (f.drive_file_id) await markFileCancelled(f.drive_file_id).catch((e) => console.error("[records] rename failed", e));
  }
  revalidatePath("/records");
  return {};
}

export async function suggestProjects(input: { ruleKey: string; docDate: string; departmentId?: string | null; workFolder?: string | null }): Promise<string[]> {
  const me = await getCurrentEmployee();
  const rule = await findRule(String(input.ruleKey));
  if (!me || !rule || !isIsoDate(input.docDate)) return [];
  try {
    return await projectSuggestions(rule, { docDate: input.docDate, departmentName: await departmentName(input.departmentId), workFolder: input.workFolder });
  } catch {
    return [];
  }
}
