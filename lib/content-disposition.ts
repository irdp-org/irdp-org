/**
 * Build a Content-Disposition header that survives non-ASCII (Thai) file names.
 * HTTP header values must be Latin-1; putting a Thai name straight into
 * `filename="..."` makes the runtime throw and the download 500s. So send an
 * ASCII fallback plus the RFC 5987 `filename*` form that browsers prefer.
 */
export function attachmentHeader(fileName: string): string {
  const clean = fileName.replace(/[\r\n"\\/]+/g, "_");
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}
