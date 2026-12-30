import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { driveClient } from "@/lib/google-sa";

export const dynamic = "force-dynamic";

/**
 * Open a restricted ("confidential") QMS document.
 *
 * These files live outside the shared Drive tree with no public link, so this
 * route is the only way to read them. Access is decided by RLS on
 * qms_documents (0063): the row is read with the caller's own session, so a
 * user who isn't DCC/admin or on qms_confidential_readers gets a 404 — the same
 * response as for a document that doesn't exist.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const employee = await getCurrentEmployee();
  if (!employee) return new NextResponse("Unauthorized", { status: 401 });

  const supabase = await createClient();
  const { data: doc } = await supabase
    .from("qms_documents")
    .select("doc_code, title, google_file_id")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return new NextResponse("Not found", { status: 404 });

  let bytes: Buffer;
  let mimeType: string;
  try {
    const drive = driveClient();
    const [meta, media] = await Promise.all([
      drive.files.get({ fileId: doc.google_file_id, fields: "mimeType", supportsAllDrives: true }),
      drive.files.get({ fileId: doc.google_file_id, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" }),
    ]);
    mimeType = meta.data.mimeType ?? "application/octet-stream";
    bytes = Buffer.from(media.data as ArrayBuffer);
  } catch (err) {
    console.error("[qms] restricted document download failed", err);
    return new NextResponse("เปิดเอกสารไม่สำเร็จ", { status: 502 });
  }

  // PDFs open in the browser; spreadsheets etc. download.
  const isPdf = mimeType === "application/pdf";
  const inline = isPdf && !new URL(req.url).searchParams.has("download");
  const ext = isPdf ? ".pdf" : mimeType.includes("spreadsheet") ? ".xlsx" : "";
  const fileName = `${doc.doc_code} ${doc.title}${ext}`.replace(/[\\/:*?"<>|\r\n]+/g, " ");

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="document${ext}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
