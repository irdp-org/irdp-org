"use client";

import { useState } from "react";
import { Download, File, FileArchive, FileHeadphone, FileImage, FileSpreadsheet, FileText, FileVideoCamera, Trash2 } from "lucide-react";
import { fileUrl, formatBytes, isImageMime, type AttachmentDto } from "@/lib/attachments-shared";

export function FileTypeIcon({ mime, className = "h-4 w-4" }: { mime: string | null; className?: string }) {
  const m = mime ?? "";
  if (m.startsWith("image/")) return <FileImage className={className} />;
  if (m.startsWith("video/")) return <FileVideoCamera className={className} />;
  if (m.startsWith("audio/")) return <FileHeadphone className={className} />;
  if (/sheet|excel|csv/.test(m)) return <FileSpreadsheet className={className} />;
  if (/zip|rar|7z|compressed|tar/.test(m)) return <FileArchive className={className} />;
  if (/pdf|word|document|text|presentation|powerpoint/.test(m)) return <FileText className={className} />;
  return <File className={className} />;
}

/** Preview from /api/files/<id>?thumb=1; Drive makes thumbnails a little after upload, so fall
 * back to the type icon instead of a broken image. */
function ImageThumb({ a }: { a: AttachmentDto }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="flex h-full w-full items-center justify-center text-primary">
        <FileImage className="h-6 w-6" />
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- served by our own authenticated route
  return <img src={fileUrl(a.id, { thumb: true })} alt={a.name} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />;
}

/**
 * Files on a record: photos as small previews, everything else as a row with its type icon.
 * Every link goes through /api/files/<id>, which checks the viewer may see the record.
 */
export function AttachmentList({
  items,
  onRemove,
  compact = false,
}: {
  items: AttachmentDto[];
  /** Shown only when given; asks once more before removing. */
  onRemove?: (id: string) => Promise<void> | void;
  compact?: boolean;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  if (items.length === 0) return null;

  const images = items.filter((a) => isImageMime(a.mimeType));
  const others = items.filter((a) => !isImageMime(a.mimeType));
  const thumb = compact ? "h-12 w-12" : "h-20 w-20";

  async function remove(id: string) {
    if (!onRemove) return;
    setBusyId(id);
    try {
      await onRemove(id);
    } finally {
      setBusyId(null);
      setConfirmId(null);
    }
  }

  const removeButton = (a: AttachmentDto) =>
    onRemove ? (
      confirmId === a.id ? (
        <span className="flex items-center gap-1 text-[11px]">
          <button type="button" disabled={busyId === a.id} onClick={() => remove(a.id)} className="text-danger hover:underline">
            {busyId === a.id ? "กำลังลบ..." : "ยืนยันลบ"}
          </button>
          <button type="button" onClick={() => setConfirmId(null)} className="text-muted-foreground hover:underline">
            ยกเลิก
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirmId(a.id)} className="rounded p-1 text-muted-foreground hover:text-danger" aria-label={`ลบ ${a.name}`}>
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )
    ) : null;

  return (
    <div className="flex flex-col gap-1.5">
      {images.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {images.map((a) => (
            <div key={a.id} className="flex flex-col items-center gap-0.5">
              <a href={fileUrl(a.id)} target="_blank" rel="noopener noreferrer" title={a.name} className={`block overflow-hidden rounded-md border border-border bg-muted ${thumb}`}>
                <ImageThumb a={a} />
              </a>
              {removeButton(a)}
            </div>
          ))}
        </div>
      )}
      {others.map((a) => (
        <div key={a.id} className="flex min-w-0 items-center gap-2 rounded-md bg-surface px-2 py-1 text-xs">
          <FileTypeIcon mime={a.mimeType} className="h-4 w-4 shrink-0 text-primary" />
          <a href={fileUrl(a.id)} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-foreground hover:text-primary hover:underline" title={a.name}>
            {a.name}
          </a>
          {a.size ? <span className="shrink-0 text-muted-foreground">{formatBytes(a.size)}</span> : null}
          <a href={fileUrl(a.id, { download: true })} className="shrink-0 rounded p-1 text-muted-foreground hover:text-primary" aria-label={`ดาวน์โหลด ${a.name}`}>
            <Download className="h-3.5 w-3.5" />
          </a>
          {removeButton(a)}
        </div>
      ))}
    </div>
  );
}
