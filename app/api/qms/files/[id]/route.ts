import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { downloadFromDrive } from "@/lib/google-drive";

export const dynamic = "force-dynamic";

/**
 * Download an editable Word/Excel source of a QMS form.
 *
 * The Drive file is private (no public link) and the published PDF is
 * view-only, so this route is the only way to get the editable copy. Access is
 * decided by RLS on qms_document_files (visible iff the parent document is) —
 * the row is read with the caller's own session, not the service role.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const employee = await getCurrentEmployee();
  if (!employee) return new NextResponse("Unauthorized", { status: 401 });

  const supabase = await createClient();
  const { data: file } = await supabase
    .from("qms_document_files")
    .select("file_name, mime_type, google_file_id")
    .eq("id", id)
    .maybeSingle();
  if (!file) return new NextResponse("Not found", { status: 404 });

  let bytes: Buffer;
  try {
    bytes = await downloadFromDrive(file.google_file_id);
  } catch (err) {
    console.error("[qms] editable file download failed", err);
    return new NextResponse("ดาวน์โหลดไม่สำเร็จ", { status: 502 });
  }

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.mime_type,
      "Content-Length": String(bytes.length),
      // RFC 5987 so Thai file names survive; ASCII fallback for old clients.
      "Content-Disposition": `attachment; filename="download${extFrom(file.file_name)}"; filename*=UTF-8''${encodeURIComponent(file.file_name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

function extFrom(name: string): string {
  const m = name.match(/\.[A-Za-z0-9]+$/);
  return m ? m[0] : "";
}
