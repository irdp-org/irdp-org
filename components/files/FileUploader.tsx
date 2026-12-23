"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Paperclip, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { beginUpload, removeFile } from "@/app/(app)/files/actions";
import { compressImage } from "@/lib/image-compress";
import { CHUNK_BYTES, MAX_FILE_BYTES, formatBytes, type AttachmentDto, type AttachmentModule } from "@/lib/attachments-shared";
import { FileTypeIcon } from "./AttachmentList";

type Item = {
  key: string;
  file: File;
  status: "uploading" | "done" | "error";
  progress: number;
  error?: string;
  id?: string;
};

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/**
 * Attach any number of files of any type (up to 100 MB each). Files start uploading the moment
 * they're picked, so saving the form is instant.
 *
 * - Without `recordId` (a form that isn't saved yet): finished uploads become hidden inputs
 *   named `name` (default "attachmentIds"); the save action links them to the new record.
 * - With `recordId`: each file is attached to that record as soon as it finishes, and
 *   `onUploaded` lets the parent refresh its list.
 *
 * `onBusyChange(true)` while anything is still uploading — disable the form's save button.
 */
export function FileUploader({
  module,
  recordId,
  name = "attachmentIds",
  onUploaded,
  onBusyChange,
  label = "แนบไฟล์",
}: {
  module: AttachmentModule;
  recordId?: string | null;
  name?: string;
  onUploaded?: (a: AttachmentDto) => void;
  onBusyChange?: (busy: boolean) => void;
  label?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const busy = items.some((i) => i.status === "uploading");

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const patch = (key: string, p: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));

  async function upload(item: Item) {
    patch(item.key, { status: "uploading", progress: 0, error: undefined });
    // A retry starts a fresh upload; drop the half-finished one first.
    if (item.id) await removeFile(item.id).catch(() => {});
    try {
      // Big phone photos shrink to ~1 MB (2560 px); documents, screenshots and video go as they are.
      const bigPhoto = /^image\/jpe?g$/i.test(item.file.type) && item.file.size > 1.5 * 1024 * 1024;
      const file = bigPhoto ? await compressImage(item.file, { maxDim: 2560, quality: 0.85 }) : item.file;
      if (file.size > MAX_FILE_BYTES) throw new Error(`ไฟล์ใหญ่เกิน ${formatBytes(MAX_FILE_BYTES)}`);
      if (file.size === 0) throw new Error("ไฟล์ว่างเปล่า");

      const begin = await beginUpload({ module, recordId: recordId ?? null, name: file.name, mimeType: file.type || "application/octet-stream", size: file.size });
      if ("error" in begin) throw new Error(begin.error);
      patch(item.key, { id: begin.id });

      let offset = 0;
      let attachment: AttachmentDto | undefined;
      while (offset < file.size) {
        const end = Math.min(offset + CHUNK_BYTES, file.size);
        const res = await fetch(`/api/files/${begin.id}/chunk`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream", "x-upload-offset": String(offset), "x-upload-total": String(file.size) },
          body: file.slice(offset, end),
        });
        const json = (await res.json().catch(() => ({}))) as { done?: boolean; next?: number; attachment?: AttachmentDto; error?: string };
        if (!res.ok) throw new Error(json.error ?? `อัปโหลดไม่สำเร็จ (${res.status})`);
        if (json.done) {
          attachment = json.attachment;
          break;
        }
        offset = typeof json.next === "number" && json.next > offset ? json.next : end;
        patch(item.key, { progress: Math.round((offset / file.size) * 100) });
      }

      if (recordId) {
        // Already on the record — the parent shows it in its own list.
        setItems((list) => list.filter((i) => i.key !== item.key));
      } else {
        patch(item.key, { status: "done", progress: 100 });
      }
      if (attachment) onUploaded?.(attachment);
    } catch (e) {
      patch(item.key, { status: "error", error: e instanceof Error ? e.message : "อัปโหลดไม่สำเร็จ" });
    }
  }

  function pick(list: FileList | null) {
    if (!list?.length) return;
    const added: Item[] = Array.from(list).map((file) => ({ key: newKey(), file, status: "uploading", progress: 0 }));
    setItems((cur) => [...cur, ...added]);
    void (async () => {
      for (const it of added) await upload(it); // one at a time: kinder to phones on mobile data
    })();
  }

  async function discard(item: Item) {
    setItems((list) => list.filter((i) => i.key !== item.key));
    if (item.id) await removeFile(item.id).catch(() => {});
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => fileRef.current?.click()}>
          <Paperclip className="h-4 w-4" /> {label}
        </Button>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => camRef.current?.click()}>
          <Camera className="h-4 w-4" /> ถ่ายรูป
        </Button>
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={camRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-[11px] text-muted-foreground">เลือกได้หลายไฟล์ ทุกประเภท (รูป PDF Word Excel วิดีโอ ฯลฯ) ไม่เกิน {formatBytes(MAX_FILE_BYTES)} ต่อไฟล์</p>

      {items.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {items.map((i) => (
            <li key={i.key} className="flex flex-col gap-1 rounded-md border border-border bg-surface px-2 py-1.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <FileTypeIcon mime={i.file.type} className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate" title={i.file.name}>
                  {i.file.name}
                </span>
                <span className="shrink-0 text-muted-foreground">{formatBytes(i.file.size)}</span>
                {i.status === "uploading" && (
                  <span className="shrink-0 tabular-nums text-primary">{i.progress}%</span>
                )}
                {i.status === "error" && (
                  <button type="button" onClick={() => upload(i)} className="shrink-0 rounded p-0.5 text-primary hover:bg-primary/10" aria-label="ลองใหม่">
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                )}
                {i.status !== "uploading" && (
                  <button type="button" onClick={() => discard(i)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-danger" aria-label={`เอา ${i.file.name} ออก`}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {i.status === "uploading" && (
                <div className="h-1 overflow-hidden rounded bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(4, i.progress)}%` }} />
                </div>
              )}
              {i.status === "done" && <span className="text-success">อัปโหลดแล้ว — จะผูกกับรายการเมื่อกดบันทึก</span>}
              {i.status === "error" && <span className="text-danger">{i.error}</span>}
            </li>
          ))}
        </ul>
      )}

      {!recordId &&
        items.filter((i) => i.status === "done" && i.id).map((i) => <input key={i.key} type="hidden" name={name} value={i.id} />)}
    </div>
  );
}
