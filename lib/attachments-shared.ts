// Shared by the browser uploader and the server (no server-only imports here).

/** Menus that can carry attachments. Add a key here + a handler in lib/attachments.ts. */
export const ATTACHMENT_MODULES = ["worklog", "task", "it_request", "announcement", "record"] as const;
export type AttachmentModule = (typeof ATTACHMENT_MODULES)[number];

export function isAttachmentModule(v: unknown): v is AttachmentModule {
  return typeof v === "string" && (ATTACHMENT_MODULES as readonly string[]).includes(v);
}

/** Largest file accepted, any type. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Upload chunk size. Must be a multiple of 256 KiB (Google resumable uploads) and stay under
 * Vercel's 4.5 MB request-body limit — the browser sends one chunk per request to our server,
 * which forwards it to Google, so a file of any size never needs a single big request.
 */
export const CHUNK_BYTES = 4 * 1024 * 1024;

export type AttachmentDto = {
  id: string;
  name: string;
  mimeType: string | null;
  size: number | null;
  createdAt: string;
  uploadedBy: string;
};

/** /api/files/<id> — opens in the browser (images, PDF, video, text) or downloads. */
export const fileUrl = (id: string, opts: { download?: boolean; thumb?: boolean } = {}) =>
  `/api/files/${id}${opts.download ? "?download=1" : opts.thumb ? "?thumb=1" : ""}`;

export function formatBytes(n: number | null | undefined): string {
  if (!n && n !== 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export const isImageMime = (m: string | null | undefined) => !!m && m.startsWith("image/");
