"use server";

import { revalidatePath } from "next/cache";
import { getCurrentEmployee } from "@/lib/auth";
import { FolderError, ISO_DRIVE_NAMES, assertRuleFolders, commonDepartmentFolders, publishedDocs, recordRules, ruleForDoc, templateSubfolders } from "@/lib/iso-records";
import { LOCKED_SHAPES, pmFromCode, toSetting, type RecordRule, type RecordShape, type RuleSetting } from "@/lib/iso-records-shared";
import { isAdmin } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";

export type SaveRuleInput = {
  /** The form; null = a record a PM asks for that has no form. */
  docCode: string | null;
  /** Which record without a form; null = a new one. */
  ruleKey: string | null;
  title: string;
  pmCode: string;
  byDepartment: boolean;
  drive: string;
  folder: string[];
  shape: RecordShape;
  confidential: boolean;
  keep: "doc_date" | "forever" | "manual";
  keepNumber: number;
  keepUnit: "year" | "month";
  keepText: string;
};

const WEB_SHAPES: RecordShape[] = ["year", "project", "flat", "dept_work"];

async function dccId(): Promise<string | null> {
  const me = await getCurrentEmployee();
  if (!me) return null;
  if (isAdmin(me.role)) return me.id;
  const { data } = await createAdminClient().from("qms_document_controllers").select("employee_id").eq("employee_id", me.id).maybeSingle();
  return data ? me.id : null;
}

function failed(err: unknown, message: string): { error: string } {
  if (err instanceof FolderError) return { error: err.message };
  console.error("[record-rules]", err);
  return { error: message };
}

/** Folder picker: `drive` "" = folders every department drive has. */
export async function listRuleFolders(drive: string, path: string[]): Promise<{ error: string } | { folders: string[] }> {
  if (!(await dccId())) return { error: "เฉพาะ DCC" };
  try {
    return { folders: drive ? await templateSubfolders(drive, path.map(String)) : await commonDepartmentFolders() };
  } catch (err) {
    return failed(err, "อ่านโฟลเดอร์จาก Drive ไม่สำเร็จ");
  }
}

function refresh() {
  revalidatePath("/records");
  revalidatePath("/records/rules");
}

/** The rule being saved, and what it is called. */
async function target(input: SaveRuleInput, rules: RecordRule[]): Promise<{ error: string } | { key: string; docCode: string | null; title: string; current: RecordRule | undefined }> {
  if (!input.docCode) {
    const current = input.ruleKey ? rules.find((r) => r.key === input.ruleKey) : undefined;
    if (input.ruleKey && (!current || current.formCode)) return { error: "ไม่พบรายการ" };
    const title = String(input.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!title) return { error: "กรอกชื่อรายการ" };
    return { key: current?.key ?? `WEB#${crypto.randomUUID()}`, docCode: null, title, current };
  }
  const docCode = String(input.docCode);
  const doc = (await publishedDocs()).get(docCode);
  if (!doc) return { error: "ฟอร์มนี้ยังไม่ประกาศใช้" };
  const { data: row } = await createAdminClient().from("qms_documents").select("title, doc_type, doc_type_code").eq("id", doc.id).maybeSingle();
  if (!row || (row.doc_type_code ?? (row.doc_type === "form" ? "FM" : null)) !== "FM") return { error: "ตั้งได้เฉพาะแบบฟอร์ม (FM)" };
  const current = ruleForDoc(rules)(docCode);
  if (current?.method === "system") return { error: "ฟอร์มนี้ทำในระบบอยู่แล้ว" };
  // A variant borrowing the base form's rule gets one of its own.
  return { key: current?.docCode === docCode ? current.key : docCode, docCode, title: row.title, current };
}

export async function saveRecordRule(input: SaveRuleInput): Promise<{ error?: string }> {
  const by = await dccId();
  if (!by) return { error: "เฉพาะ DCC" };
  const found = await target(input, await recordRules());
  if ("error" in found) return found;
  const { key, docCode, title, current } = found;

  // The group on the list: a published PM, or the one the rule already has.
  const pmCode = String(input.pmCode ?? "");
  const unchanged = pmCode === (current?.pmCode ?? (docCode ? pmFromCode(docCode) : ""));
  if (!pmCode || (!unchanged && !(await publishedDocs()).has(pmCode))) return { error: "เลือกระเบียบ (PM)" };

  let place: Pick<RuleSetting, "by_department" | "drive" | "folder" | "shape">;
  if (current && LOCKED_SHAPES.includes(current.shape)) {
    place = { by_department: current.byDepartment, drive: current.drive, folder: current.folder, shape: current.shape };
  } else {
    if (!WEB_SHAPES.includes(input.shape)) return { error: "เลือกวิธีจัดแยกโฟลเดอร์" };
    const deptWork = input.shape === "dept_work";
    const byDepartment = deptWork || !!input.byDepartment;
    const folder = deptWork ? [] : (input.folder ?? []).map(String).filter(Boolean);
    if (!byDepartment && !ISO_DRIVE_NAMES.includes(input.drive)) return { error: "เลือกไดรฟ์" };
    if (!deptWork && (folder.length < 1 || folder.length > 3)) return { error: "เลือกโฟลเดอร์" };
    place = { by_department: byDepartment, drive: byDepartment ? "" : input.drive, folder, shape: input.shape };
    try {
      if (!deptWork) await assertRuleFolders({ byDepartment, drive: place.drive, folder });
    } catch (err) {
      return failed(err, "ตรวจโฟลเดอร์ใน Drive ไม่สำเร็จ");
    }
  }

  let keep: Pick<RuleSetting, "keep" | "keep_months" | "keep_text">;
  if (input.keep === "forever") keep = { keep: "forever", keep_months: null, keep_text: "ตลอดไป" };
  else if (input.keep === "manual") {
    const text = String(input.keepText ?? "").trim().slice(0, 120);
    if (!text) return { error: "กรอกเงื่อนไขการเก็บ" };
    keep = { keep: "manual", keep_months: null, keep_text: text };
  } else {
    const n = Number(input.keepNumber);
    const months = input.keepUnit === "month" ? n : n * 12;
    if (!Number.isInteger(n) || months < 1 || months > 1200) return { error: "กรอกอายุการเก็บเป็นตัวเลข" };
    keep = { keep: "doc_date", keep_months: months, keep_text: `${n} ${input.keepUnit === "month" ? "เดือน" : "ปี"}` };
  }

  const { error } = await createAdminClient()
    .from("qms_record_rules")
    .upsert({
      rule_key: key,
      doc_code: docCode,
      title,
      pm_code: pmCode,
      ...place,
      // Restricted drives stay restricted in the register too.
      confidential: !!input.confidential || place.drive.includes("(จำกัด)"),
      ...keep,
      updated_by: by,
      updated_at: new Date().toISOString(),
    });
  if (error) {
    console.error("[record-rules] save failed", error);
    return { error: "บันทึกไม่สำเร็จ" };
  }
  refresh();
  return {};
}

/** Take a record without a form off the list (a PM no longer asks for it), or bring it back. */
export async function setRecordHidden(ruleKey: string, hidden: boolean): Promise<{ error?: string }> {
  const by = await dccId();
  if (!by) return { error: "เฉพาะ DCC" };
  const rule = (await recordRules()).find((r) => r.key === String(ruleKey));
  if (!rule || rule.formCode) return { error: "ซ่อนได้เฉพาะรายการที่ไม่มีแบบฟอร์ม — แบบฟอร์มให้ยกเลิกใช้งานที่เมนู เอกสาร QMS" };
  const { error } = await createAdminClient()
    .from("qms_record_rules")
    .upsert({ ...toSetting(rule), hidden: !!hidden, updated_by: by, updated_at: new Date().toISOString() });
  if (error) return { error: "บันทึกไม่สำเร็จ" };
  refresh();
  return {};
}

/** Drop the web setting: back to the rule in the file. For an added form or item, removes it. */
export async function resetRecordRule(ruleKey: string): Promise<{ error?: string }> {
  if (!(await dccId())) return { error: "เฉพาะ DCC" };
  const { error } = await createAdminClient().from("qms_record_rules").delete().eq("rule_key", String(ruleKey));
  if (error) return { error: "บันทึกไม่สำเร็จ" };
  refresh();
  return {};
}
