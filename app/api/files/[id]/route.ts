import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { driveAccessToken, driveClient } from "@/lib/google-sa";
import { canViewAttachment } from "@/lib/attachments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Open an attached file through the web — the only way staff reach these files (they are not
 * members of the system's Drive and the files carry no public link).
 *   /api/files/<id>            open in the browser when it can show it, otherwise download
 *   /api/files/<id>?download=1 always download
 *   /api/files/<id>?thumb=1    small preview image (from Drive's thumbnail)
 * Someone who may not see the file gets the same 404 as for a file that doesn't exist.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getCurrentEmployee();
  if (!me) return new NextResponse("Unauthorized", { status: 401 });

  const admin = createAdminClient();
  const { data: a } = await admin
    .from("file_attachments")
    .select("id, module, record_id, employee_id, uploaded_by, name, mime_type, size_bytes, drive_file_id, restricted, status")
    .eq("id", id)
    .maybeSingle();
  if (!a || a.status !== "ready" || !a.drive_file_id || !(await canViewAttachment(a, me))) {
    return new NextResponse("Not found", { status: 404 });
  }

  const url = new URL(req.url);
  const drive = driveClient();

  if (url.searchParams.has("thumb")) {
    try {
      const { data } = await drive.files.get({ fileId: a.drive_file_id, fields: "thumbnailLink", supportsAllDrives: true });
      if (data.thumbnailLink) {
        const r = await fetch(data.thumbnailLink.replace(/=s\d+$/, "=s480"), { headers: { Authorization: `Bearer ${await driveAccessToken()}` } });
        if (r.ok && r.body) {
          return new NextResponse(r.body, {
            headers: { "Content-Type": r.headers.get("content-type") ?? "image/jpeg", "Cache-Control": "private, max-age=86400" },
          });
        }
      }
    } catch (err) {
      console.warn("[files] thumbnail failed", a.id, err instanceof Error ? err.message : err);
    }
    return new NextResponse("No preview", { status: 404 });
  }

  let stream: Readable;
  try {
    const res = await drive.files.get({ fileId: a.drive_file_id, alt: "media", supportsAllDrives: true }, { responseType: "stream" });
    stream = res.data as unknown as Readable;
  } catch (err) {
    console.error("[files] download failed", a.id, err);
    return new NextResponse("เปิดไฟล์ไม่สำเร็จ", { status: 502 });
  }

  const mime = a.mime_type || "application/octet-stream";
  // Shown in the browser only for types that can't run script on our origin (no HTML, no SVG).
  const showable = /^(image\/(?!svg)|video\/|audio\/|text\/plain|application\/pdf)/.test(mime);
  const inline = showable && !url.searchParams.has("download");
  const headers: Record<string, string> = {
    "Content-Type": inline ? mime : "application/octet-stream",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="file"; filename*=UTF-8''${encodeURIComponent(a.name)}`,
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };
  if (a.size_bytes) headers["Content-Length"] = String(a.size_bytes);
  // Streamed straight from Drive, so large files are not held in memory.
  return new NextResponse(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { headers });
}
