"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdmin } from "@/lib/rbac";
import { getOrCreatePath, getOrCreateRestrictedPath, uploadToDrive, deleteFromDrive } from "@/lib/google-drive";
import type { QmsDocTypeT, QmsDocTypeCodeT } from "@/lib/database.types";

// qms_documents.doc_type (0045) predates the QM/PM/WI/FM/SD codes; SD has no
// legacy value so it falls back to "form" there (doc_type_code keeps it as SD).
const LEGACY_DOC_TYPE: Record<QmsDocTypeCodeT, QmsDocTypeT> = {
  QM: "manual",
  PM: "procedure",
  WI: "work_instruction",
  FM: "form",
  SD: "form",
};
const DOC_TYPE_CODES = Object.keys(LEGACY_DOC_TYPE) as QmsDocTypeCodeT[];

const ROOT_FOLDER = "IRDP_QMS_เอกสารเผยแพร่";

async function assertDcc() {
  const employee = await getCurrentEmployee();
  if (!employee) throw new Error("unauthorized");
  if (isAdmin(employee.role)) return employee;
  const admin = createAdminClient();
  const { data } = await admin.from("qms_document_controllers").select("employee_id").eq("employee_id", employee.id).maybeSingle();
  if (!data) throw new Error("ไม่มีสิทธิ์ (ต้องเป็น DCC)");
  return employee;
}

export async function uploadQmsDocument(formData: FormData) {
  try {
    const employee = await assertDcc();
    const file = formData.get("file") as File | null;
    const docCode = String(formData.get("docCode") ?? "").trim();
    const title = String(formData.get("title") ?? "").trim();
    const docTypeCode = String(formData.get("docTypeCode") ?? "") as QmsDocTypeCodeT;
    const departmentId = String(formData.get("departmentId") ?? "");
    const version = String(formData.get("version") ?? "").trim();
    const effectiveDate = String(formData.get("effectiveDate") ?? "");
    // Restricted ("ลับ") documents: hidden from ordinary staff by RLS (0063), and
    // stored outside the shared Drive tree with no public link.
    const restricted = formData.get("confidential") === "1";

    if (!file || file.size === 0) return { error: "กรุณาเลือกไฟล์" };
    if (!DOC_TYPE_CODES.includes(docTypeCode)) return { error: "กรุณาเลือกประเภทเอกสาร" };
    if (!docCode) return { error: "กรุณากรอกรหัสเอกสาร" };
    if (!title) return { error: "กรุณากรอกชื่อเอกสาร" };
    if (!departmentId) return { error: "กรุณาเลือกฝ่าย" };
    if (!version) return { error: "กรุณากรอกเลขเวอร์ชัน" };
    if (!effectiveDate) return { error: "กรุณาระบุวันที่มีผลบังคับใช้" };

    const admin = createAdminClient();
    const { data: dept } = await admin.from("departments").select("name").eq("id", departmentId).single();
    if (!dept) return { error: "ไม่พบฝ่ายที่เลือก" };

    const folderId = restricted ? await getOrCreateRestrictedPath([dept.name]) : await getOrCreatePath([ROOT_FOLDER, dept.name]);
    const buffer = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadToDrive(buffer, file.name, file.type || "application/octet-stream", folderId, {
      publicLink: !restricted,
    });

    const { data: existingActive } = await admin
      .from("qms_documents")
      .select("id")
      .eq("doc_code", docCode)
      .eq("status", "active")
      .maybeSingle();

    const { data: inserted, error } = await admin
      .from("qms_documents")
      .insert({
        doc_code: docCode,
        title,
        doc_type: LEGACY_DOC_TYPE[docTypeCode],
        doc_type_code: docTypeCode,
        department_id: departmentId,
        version,
        status: "active",
        effective_date: effectiveDate,
        confidentiality: restricted ? "confidential" : "internal",
        google_file_id: uploaded.id,
        google_view_url: uploaded.webViewLink,
        file_size_bytes: file.size,
        uploaded_by: employee.id,
      })
      .select("id")
      .single();
    if (error || !inserted) return { error: error?.message ?? "บันทึกไม่สำเร็จ" };

    if (existingActive) {
      await admin
        .from("qms_documents")
        .update({ status: "superseded", superseded_by: inserted.id })
        .eq("id", existingActive.id);
    }

    // Optional editable Word/Excel for a form — the document itself is already
    // saved, so a failure here is reported but doesn't undo the upload.
    const editable = formData.get("editableFile") as File | null;
    if (editable && editable.size > 0 && docTypeCode === "FM") {
      const res = await attachEditableFile(inserted.id, editable, null, employee.id);
      if (res.error) {
        revalidatePath("/qms");
        return { error: `อัปโหลดเอกสารแล้ว แต่แนบไฟล์ Word/Excel ไม่สำเร็จ: ${res.error}` };
      }
    }

    revalidatePath("/qms");
    return {};
  } catch (err) {
    console.error("[qms] upload failed", err);
    return { error: "อัปโหลดไม่สำเร็จ" };
  }
}

// ── Editable source files (Word / Excel) for forms ──────────────────────────
// The published copy of a form is a view-only PDF; the .docx/.xlsx rides along
// as a private Drive file served only via /api/qms/files/[id].
const EDITABLE_MIME: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
};
const EDITABLE_MAX_BYTES = 20 * 1024 * 1024;

function extOf(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

/** Strip characters that are illegal in file names; keeps Thai text intact. */
function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Upload one editable file for an existing document. Shared by the upload
 * dialog (right after the PDF) and the per-row attach button. */
async function attachEditableFile(
  documentId: string,
  file: File,
  label: string | null,
  uploadedBy: string
): Promise<{ error?: string }> {
  const ext = extOf(file.name);
  const mime = EDITABLE_MIME[ext];
  if (!mime) return { error: "รองรับเฉพาะไฟล์ Word (.docx/.doc) หรือ Excel (.xlsx/.xls)" };
  if (file.size === 0) return { error: "ไฟล์ว่างเปล่า" };
  if (file.size > EDITABLE_MAX_BYTES) return { error: "ไฟล์ใหญ่เกิน 20 MB" };

  const admin = createAdminClient();
  const { data: doc } = await admin
    .from("qms_documents")
    .select("doc_code, title, doc_type, doc_type_code, confidentiality")
    .eq("id", documentId)
    .single();
  if (!doc) return { error: "ไม่พบเอกสาร" };
  if ((doc.doc_type_code ?? (doc.doc_type === "form" ? "FM" : null)) !== "FM") {
    return { error: "แนบไฟล์แก้ไขได้เฉพาะแบบฟอร์ม (FM)" };
  }

  const downloadName = `${safeFileName(`${doc.doc_code} ${doc.title}${label ? ` (${label})` : ""}`)}.${ext}`;
  const folderId =
    doc.confidentiality === "confidential"
      ? await getOrCreateRestrictedPath(["ไฟล์แก้ไขได้", doc.doc_code])
      : await getOrCreatePath([ROOT_FOLDER, "ไฟล์แก้ไขได้", doc.doc_code]);
  const buffer = Buffer.from(await file.arrayBuffer());
  // Non-restricted forms: view-only link so staff open it in the Drive viewer
  // (and download from there). Restricted ones stay unshared — see 0063.
  const uploaded = await uploadToDrive(buffer, downloadName, mime, folderId, {
    publicLink: doc.confidentiality !== "confidential",
  });

  const { count } = await admin
    .from("qms_document_files")
    .select("id", { count: "exact", head: true })
    .eq("document_id", documentId);

  const { error } = await admin.from("qms_document_files").insert({
    document_id: documentId,
    label,
    file_name: downloadName,
    mime_type: mime,
    google_file_id: uploaded.id,
    file_size_bytes: file.size,
    sort_order: count ?? 0,
    uploaded_by: uploadedBy,
  });
  if (error) {
    await deleteFromDrive(uploaded.id);
    return { error: error.message };
  }
  return {};
}

/** DCC attaches a Word/Excel file to a form (formData: file, label?). */
export async function attachQmsEditableFile(documentId: string, formData: FormData) {
  try {
    const employee = await assertDcc();
    const file = formData.get("file") as File | null;
    if (!file) return { error: "กรุณาเลือกไฟล์" };
    const label = String(formData.get("label") ?? "").trim() || null;
    const res = await attachEditableFile(documentId, file, label, employee.id);
    if (res.error) return res;
    revalidatePath("/qms");
    return {};
  } catch (err) {
    console.error("[qms] attach editable file failed", err);
    return { error: "แนบไฟล์ไม่สำเร็จ" };
  }
}

export async function removeQmsEditableFile(fileId: string) {
  try {
    await assertDcc();
    const admin = createAdminClient();
    const { data: row } = await admin.from("qms_document_files").select("google_file_id").eq("id", fileId).maybeSingle();
    if (!row) return { error: "ไม่พบไฟล์" };
    const { error } = await admin.from("qms_document_files").delete().eq("id", fileId);
    if (error) return { error: error.message };
    await deleteFromDrive(row.google_file_id);
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

/** Withdraw an active document with no replacement (discontinued procedure). */
export async function obsoleteQmsDocument(id: string) {
  try {
    await assertDcc();
    const admin = createAdminClient();
    const { error } = await admin.from("qms_documents").update({ status: "obsolete" }).eq("id", id).eq("status", "active");
    if (error) return { error: error.message };
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

/** Hard-delete — escape hatch for a mistaken upload, not normal workflow. */
export async function deleteQmsDocument(id: string, googleFileId: string) {
  try {
    await assertDcc();
    const admin = createAdminClient();
    const { data: extra } = await admin.from("qms_document_files").select("google_file_id").eq("document_id", id);
    await deleteFromDrive(googleFileId);
    for (const f of extra ?? []) await deleteFromDrive(f.google_file_id);
    const { error } = await admin.from("qms_documents").delete().eq("id", id);
    if (error) return { error: error.message };
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

export async function addDcc(employeeId: string) {
  try {
    const employee = await getCurrentEmployee();
    if (!employee || !isAdmin(employee.role)) return { error: "ไม่มีสิทธิ์" };
    const admin = createAdminClient();
    const { error } = await admin.from("qms_document_controllers").insert({ employee_id: employeeId });
    if (error) return { error: error.message };
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

export async function removeDcc(employeeId: string) {
  try {
    const employee = await getCurrentEmployee();
    if (!employee || !isAdmin(employee.role)) return { error: "ไม่มีสิทธิ์" };
    const admin = createAdminClient();
    const { error } = await admin.from("qms_document_controllers").delete().eq("employee_id", employeeId);
    if (error) return { error: error.message };
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

// ── Allowlist for restricted ("ลับ") documents (qms_confidential_readers, 0063)
// DCC/admin always see restricted documents; everyone else needs a row here.
export async function addConfidentialReader(employeeId: string) {
  try {
    const employee = await getCurrentEmployee();
    if (!employee || !isAdmin(employee.role)) return { error: "ไม่มีสิทธิ์" };
    const admin = createAdminClient();
    const { error } = await admin.from("qms_confidential_readers").insert({ employee_id: employeeId });
    if (error) return { error: error.message };
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

export async function removeConfidentialReader(employeeId: string) {
  try {
    const employee = await getCurrentEmployee();
    if (!employee || !isAdmin(employee.role)) return { error: "ไม่มีสิทธิ์" };
    const admin = createAdminClient();
    const { error } = await admin.from("qms_confidential_readers").delete().eq("employee_id", employeeId);
    if (error) return { error: error.message };
    revalidatePath("/qms");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}
