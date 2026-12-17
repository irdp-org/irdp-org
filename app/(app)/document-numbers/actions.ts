"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { bkkDateKey } from "@/lib/format-th";
import { isAdmin, isHr } from "@/lib/rbac";
import { ALL_BOOKS, BOOK_EXTERNAL, BOOK_HR, BOOK_INTERNAL, bookOf, categoryDisplayText, type Book } from "@/lib/document-number-books";

function guessContentType(ext: string): string {
  const map: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
  return map[ext.toLowerCase()] ?? "application/octet-stream";
}

/**
 * Which category a typed name means, INSIDE the book the person picked.
 *
 * It used to match the typed text against every category of the department regardless of book, and the
 * suggestion list mixed all three books — so picking "ภายนอก 04.3 จัดซื้อ" from a dropdown while looking at
 * เล่มภายใน silently filed the number in เล่มภายนอก ("เด้งไปอยู่ภายนอก"), and a brand-new typed category
 * landed in whichever book its (prefix-less) name happened to fall into, usually not the one on screen
 * ("พิมพ์หมวดเองแล้วไม่ขึ้น"). Now the book is explicit: reuse a category of THAT book (case-insensitive, by
 * its full label or the label without the book prefix), else create it there — except เล่มงานบุคคล, whose
 * registers are fixed and have their own number formats.
 */
async function resolveCategory(
  book: Book,
  typed: string,
  departmentId: string,
  employeeId: string,
): Promise<{ id: string | null; error?: string; created?: boolean }> {
  const text = typed.trim();
  if (!text) {
    // a number without a category always lands in เล่มภายใน (see bookOf) — never let that happen by accident
    return book === BOOK_INTERNAL ? { id: null } : { id: null, error: `กรุณาเลือกหมวดของ${book}` };
  }
  const admin = createAdminClient();
  const { data: cats } = await admin.from("document_categories").select("id, label").eq("department_id", departmentId);
  const want = text.toLowerCase();
  const hit = (cats ?? []).find(
    (c) => bookOf(c.label) === book && (c.label.toLowerCase() === want || categoryDisplayText(c.label).toLowerCase() === want),
  );
  if (hit) return { id: hit.id };

  if (book === BOOK_HR) return { id: null, error: "เล่มงานบุคคลเพิ่มหมวดใหม่เองไม่ได้ — เลือกจากรายการ หรือแจ้ง HR/แอดมิน" };
  // a name that already starts with the other books' prefix would be filed under that other book
  if (book === BOOK_INTERNAL && bookOf(text) !== BOOK_INTERNAL) {
    return { id: null, error: `ชื่อหมวดขึ้นต้นด้วยคำของ${bookOf(text)} — เลือกเล่มให้ตรงกับหมวดที่ต้องการ` };
  }
  const label = book === BOOK_EXTERNAL ? `ภายนอก ${text}` : text;
  const { data: created, error } = await admin
    .from("document_categories")
    // เล่มภายนอก numbers are "IRDP{year}/{code}/{seq}" — the typed name is the code
    .insert({ department_id: departmentId, label, ...(book === BOOK_EXTERNAL ? { code: text } : {}), created_by: employeeId })
    .select("id")
    .single();
  if (error || !created) return { id: null, error: "สร้างหมวดใหม่ไม่สำเร็จ" };
  return { id: created.id, created: true };
}

/** Smart-search: reuse an existing "ถึง" recipient (org-wide, case-insensitive)
 * or create it on first use, shared across every department. */
async function getOrCreateRecipient(name: string, employeeId: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) return "";
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("document_recipients")
    .select("name")
    .ilike("name", trimmed)
    .limit(1)
    .maybeSingle();
  if (existing) return existing.name;
  await admin.from("document_recipients").insert({ name: trimmed, created_by: employeeId });
  return trimmed;
}

async function uploadAttachment(file: File, deptName: string, yearBe: number) {
  const { getOrCreatePath, uploadToDrive } = await import("@/lib/google-drive");
  const folderId = await getOrCreatePath(["ออกเลขเอกสาร", deptName, String(yearBe)]);
  const buffer = Buffer.from(await file.arrayBuffer());
  const ext = (file.name.split(".").pop() || "pdf").toLowerCase();
  const up = await uploadToDrive(buffer, `${Date.now()}-${file.name}`, file.type || guessContentType(ext), folderId);
  return { driveId: up.id, url: up.webViewLink };
}

/** เล่มงานบุคคล: these categories have no `code`, so the generic fallback would
 * put the whole category label into the number ("2026/งานบุคคล - …/0010").
 * Use each register's own established format instead. The two contract
 * registers (running number across years, "123/2569", "C19/2569") can't be
 * derived from a per-year sequence, so they keep the generic fallback. */
function hrBookDocNo(label: string, yearCe: number, seq: number): string | null {
  if (!label.startsWith("งานบุคคล")) return null;
  const short = label.replace(/^งานบุคคล\s*-\s*/, "").trim();
  if (short === "สัญญาที่ปรึกษา") return `IRDP${yearCe}/${String(seq).padStart(4, "0")}`;
  if (short === "คำสั่ง" || short === "ประกาศ" || short === "ระเบียบ") return `${yearCe}/${short}/${String(seq).padStart(3, "0")}`;
  return null;
}

export async function createDocumentNumber(formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  if (!employee.department_id) return { error: "บัญชีนี้ยังไม่ได้กำหนดฝ่าย ติดต่อ HR" };

  const title = String(formData.get("title") ?? "").trim();
  if (!title) return { error: "กรุณากรอกชื่อเรื่อง" };
  const issuedDate = String(formData.get("issuedDate") ?? "") || bkkDateKey(new Date());
  const yearBe = new Date(issuedDate).getFullYear() + 543;
  const recipientInput = String(formData.get("recipient") ?? "").trim();
  const categoryInput = String(formData.get("category") ?? "").trim();
  // the register (เล่ม) the number goes into — sent by the issue dialog; older callers without it keep the
  // old behaviour (the book the typed category belongs to, else เล่มภายใน)
  const bookInput = String(formData.get("book") ?? "");
  const book: Book = (ALL_BOOKS as readonly string[]).includes(bookInput) ? (bookInput as Book) : bookOf(categoryInput || null);
  const remark = String(formData.get("remark") ?? "").trim() || null;

  // These registers moved to "ลงรับเอกสาร" (they're incoming logs with their
  // own doc_no format per register) — block re-creating them here so a typed
  // category name can't silently reuse the real category_id but fall through
  // to this action's generic doc_no fallback, producing a malformed number.
  const MOVED_TO_INTAKE = new Set(["ส่วนรับเลขา ดร.วรภัทร", "ส่วนรับเลขา ดร.เสรี", "รับเข้า ธุรการ"]);
  if (MOVED_TO_INTAKE.has(categoryInput)) {
    return { error: "ทะเบียนนี้ย้ายไปอยู่ในเมนู \"ลงรับเอกสาร\" แล้ว กรุณาไปออกเลขที่หน้านั้นแทน" };
  }

  const supabase = await createClient();
  const admin = createAdminClient();

  const { data: dept } = await admin.from("departments").select("name").eq("id", employee.department_id).single();
  const deptName = dept?.name ?? "ไม่ระบุฝ่าย";

  const resolved = await resolveCategory(book, categoryInput, employee.department_id, employee.id);
  if (resolved.error) return { error: resolved.error };
  const categoryId = resolved.id;
  const recipient = recipientInput ? await getOrCreateRecipient(recipientInput, employee.id) : null;
  let categoryCode: string | null = null;
  let categoryLabel: string | null = null;
  let isExternalBook = false;
  if (categoryId) {
    const { data: cat } = await admin.from("document_categories").select("code, label").eq("id", categoryId).single();
    categoryLabel = cat?.label ?? null;
    categoryCode = cat?.code ?? cat?.label ?? null;
    isExternalBook = !!cat?.label?.startsWith("ภายนอก");
  }

  const { data: seq, error: seqErr } = await supabase.rpc("fn_next_docnum_seq", {
    p_department_id: employee.department_id,
    p_year: yearBe,
    p_category_id: categoryId,
  });
  if (seqErr || seq == null) return { error: seqErr?.message ?? "ออกเลขไม่สำเร็จ" };
  // The number string carries the Gregorian (ค.ศ.) year — e.g. IRDP2026/04.1/0018
  // — to match every other register and the imported history. The running
  // sequence is still counted per Buddhist year (year_be column), which only
  // changes on 1 Jan either way.
  const yearCe = yearBe - 543;
  // เล่มภายนอก uses "IRDP{year}/{code}/{seq}" (matches the imported rows
  // already in that book) — every other register keeps "{year}/{code}/{seq}".
  const hrDocNo = categoryLabel ? hrBookDocNo(categoryLabel, yearCe, seq) : null;
  const docNo = hrDocNo
    ? hrDocNo
    : categoryCode
    ? isExternalBook
      ? `IRDP${yearCe}/${categoryCode}/${String(seq).padStart(4, "0")}`
      : `${yearCe}/${categoryCode}/${String(seq).padStart(4, "0")}`
    : `${yearCe}/${deptName}/${String(seq).padStart(3, "0")}`;

  let attachmentDriveId: string | null = null;
  let attachmentUrl: string | null = null;
  const file = formData.get("attachment");
  if (file instanceof File && file.size > 0) {
    try {
      const up = await uploadAttachment(file, deptName, yearBe);
      attachmentDriveId = up.driveId;
      attachmentUrl = up.url;
    } catch (err) {
      console.error("[document-numbers] attachment upload failed", err);
      return { error: "แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)" };
    }
  }

  const { data: row, error } = await supabase
    .from("document_numbers")
    .insert({
      department_id: employee.department_id,
      category_id: categoryId,
      year_be: yearBe,
      seq,
      doc_no: docNo,
      title,
      recipient,
      issued_date: issuedDate,
      issued_by: employee.id,
      attachment_drive_id: attachmentDriveId,
      attachment_url: attachmentUrl,
      remark,
    })
    .select("id")
    .single();

  if (error || !row) return { error: error?.message ?? "บันทึกไม่สำเร็จ" };

  revalidatePath("/document-numbers");
  // where the new number now lives — the dialog jumps there so it is visible right away
  return { ok: true, id: row.id, docNo, book: categoryLabel ? bookOf(categoryLabel) : book, tabLabel: categoryLabel, yearBe, createdCategory: !!resolved.created };
}

export async function updateDocumentNumber(id: string, formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  const title = String(formData.get("title") ?? "").trim();
  if (!title) return { error: "กรุณากรอกชื่อเรื่อง" };
  const issuedDate = String(formData.get("issuedDate") ?? "") || undefined;
  const recipientInput = String(formData.get("recipient") ?? "").trim();

  const supabase = await createClient();

  const remark = formData.has("remark") ? String(formData.get("remark") ?? "").trim() || null : undefined;

  const update: {
    title: string;
    recipient?: string | null;
    issued_date?: string;
    attachment_drive_id?: string;
    attachment_url?: string;
    remark?: string | null;
  } = { title, recipient: recipientInput ? await getOrCreateRecipient(recipientInput, employee.id) : null };
  if (issuedDate) update.issued_date = issuedDate;
  if (remark !== undefined) update.remark = remark;

  const file = formData.get("attachment");
  if (file instanceof File && file.size > 0) {
    const admin = createAdminClient();
    const { data: existing } = await supabase
      .from("document_numbers")
      .select("department_id, year_be")
      .eq("id", id)
      .single();
    if (!existing) return { error: "ไม่พบเอกสาร" };
    const { data: dept } = await admin.from("departments").select("name").eq("id", existing.department_id).single();
    try {
      const up = await uploadAttachment(file, dept?.name ?? "ไม่ระบุฝ่าย", existing.year_be);
      update.attachment_drive_id = up.driveId;
      update.attachment_url = up.url;
    } catch (err) {
      console.error("[document-numbers] attachment upload failed", err);
      return { error: "แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)" };
    }
  }

  const { error } = await supabase.from("document_numbers").update(update).eq("id", id);
  if (error) return { error: error.message };

  revalidatePath("/document-numbers");
  return { ok: true };
}

/** Admin and HR only (the same rule is enforced by the docnum_delete policy, migration 0076). For a number
 * issued into the wrong book/category, or issued twice. The row's before-image is kept in audit_logs. */
export async function deleteDocumentNumber(id: string) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  if (!isAdmin(employee.role) && !isHr(employee.role)) return { error: "เฉพาะแอดมินและ HR เท่านั้นที่ลบเลขเอกสารได้" };
  const supabase = await createClient();
  const { data: deleted, error } = await supabase.from("document_numbers").delete().eq("id", id).select("id");
  if (error) return { error: error.message };
  // RLS filters instead of erroring: no row back = nothing was deleted (migration 0076 not applied yet, or already gone)
  if (!deleted || deleted.length === 0) return { error: "ลบไม่สำเร็จ — ไม่พบรายการ หรือยังไม่มีสิทธิ์ลบในฐานข้อมูล (ต้องรัน migration 0076)" };
  revalidatePath("/document-numbers");
  return { ok: true };
}
