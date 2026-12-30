"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { driveAccessToken } from "@/lib/google-sa";
import { removeAttachment, resolveUploadTarget } from "@/lib/attachments";
import { MAX_FILE_BYTES, isAttachmentModule } from "@/lib/attachments-shared";

const REVALIDATE: Record<string, string> = { worklog: "/worklog", task: "/tasks", it_request: "/tasks", record: "/records" };

/**
 * Step 1 of an upload: decide the Drive folder, open a Google resumable-upload session for the
 * file, and register it as "uploading". The browser then sends the bytes in chunks to
 * /api/files/<id>/chunk (each request stays under Vercel's 4.5 MB body limit).
 */
export async function beginUpload(input: {
  module: string;
  recordId?: string | null;
  name: string;
  mimeType: string;
  size: number;
}): Promise<{ error: string } | { id: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  if (!isAttachmentModule(input.module)) return { error: "เมนูนี้แนบไฟล์ไม่ได้" };
  const name = String(input.name ?? "").trim();
  if (!name) return { error: "ไฟล์ไม่มีชื่อ" };
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) return { error: "ไฟล์ว่างเปล่า" };
  if (size > MAX_FILE_BYTES) return { error: `ไฟล์ใหญ่เกิน ${MAX_FILE_BYTES / 1024 / 1024} MB` };
  const mimeType = String(input.mimeType || "application/octet-stream").slice(0, 200);

  let resolved: Awaited<ReturnType<typeof resolveUploadTarget>>;
  try {
    resolved = await resolveUploadTarget(input.module, input.recordId || null, name, me);
  } catch (err) {
    console.error("[files] resolving the folder failed", err);
    return { error: "เตรียมโฟลเดอร์ใน Drive ไม่สำเร็จ" };
  }
  if ("error" in resolved) return resolved;
  const target = resolved;

  let session: string | null;
  try {
    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await driveAccessToken()}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(size),
      },
      body: JSON.stringify({ name: target.driveName, parents: [target.folderId] }),
    });
    session = res.ok ? res.headers.get("location") : null;
    if (!session) {
      console.error("[files] resumable session refused", res.status, await res.text().catch(() => ""));
      return { error: "เริ่มอัปโหลดไม่สำเร็จ (Drive ปฏิเสธ)" };
    }
  } catch (err) {
    console.error("[files] beginUpload failed", err);
    return { error: "เริ่มอัปโหลดไม่สำเร็จ (ติดต่อ Drive ไม่ได้)" };
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("file_attachments")
    .insert({
      module: input.module,
      record_id: target.recordId,
      employee_id: target.employeeId,
      uploaded_by: me.id,
      name,
      mime_type: mimeType,
      size_bytes: size,
      drive_folder_id: target.folderId,
      restricted: target.restricted,
      upload_session: session,
      status: "uploading",
    })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "บันทึกไฟล์ไม่สำเร็จ" };
  return { id: data.id };
}

/** Remove a file: a staged one the user changed their mind about, or one already on a record.
 * The Drive file goes to the trash (recoverable for 30 days), never deleted outright. */
export async function removeFile(id: string): Promise<{ error?: string; ok?: true }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const res = await removeAttachment(id, me);
  if (res.error) return { error: res.error };
  if (res.recordId && res.module && REVALIDATE[res.module]) revalidatePath(REVALIDATE[res.module]);
  return { ok: true };
}
