"use client";

import { beginUpload } from "@/app/(app)/files/actions";
import { compressImage } from "@/lib/image-compress";
import { CHUNK_BYTES, MAX_FILE_BYTES, formatBytes, type AttachmentDto, type AttachmentModule } from "@/lib/attachments-shared";

/** Upload one file to a record (or to staging when `recordId` is null), chunk by chunk. Throws with a Thai message. */
export async function uploadAttachment({
  module,
  recordId,
  file: picked,
  onBegin,
  onProgress,
}: {
  module: AttachmentModule;
  recordId: string | null;
  file: File;
  /** The attachment row now exists — keep the id to clean up if the upload fails. */
  onBegin?: (id: string) => void;
  onProgress?: (percent: number) => void;
}): Promise<AttachmentDto | undefined> {
  // Big phone photos shrink to ~1 MB (2560 px); documents, screenshots and video go as they are.
  const bigPhoto = /^image\/jpe?g$/i.test(picked.type) && picked.size > 1.5 * 1024 * 1024;
  const file = bigPhoto ? await compressImage(picked, { maxDim: 2560, quality: 0.85 }) : picked;
  if (file.size > MAX_FILE_BYTES) throw new Error(`ไฟล์ใหญ่เกิน ${formatBytes(MAX_FILE_BYTES)}`);
  if (file.size === 0) throw new Error("ไฟล์ว่างเปล่า");

  const begin = await beginUpload({ module, recordId, name: file.name, mimeType: file.type || "application/octet-stream", size: file.size });
  if ("error" in begin) throw new Error(begin.error);
  onBegin?.(begin.id);

  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(offset + CHUNK_BYTES, file.size);
    const res = await fetch(`/api/files/${begin.id}/chunk`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "x-upload-offset": String(offset), "x-upload-total": String(file.size) },
      body: file.slice(offset, end),
    });
    const json = (await res.json().catch(() => ({}))) as { done?: boolean; next?: number; attachment?: AttachmentDto; error?: string };
    if (!res.ok) throw new Error(json.error ?? `อัปโหลดไม่สำเร็จ (${res.status})`);
    if (json.done) return json.attachment;
    offset = typeof json.next === "number" && json.next > offset ? json.next : end;
    onProgress?.(Math.round((offset / file.size) * 100));
  }
  return undefined;
}
