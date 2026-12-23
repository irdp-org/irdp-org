import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { afterDirectUpload } from "@/lib/attachments";
import { CHUNK_BYTES, isAttachmentModule, type AttachmentDto } from "@/lib/attachments-shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const QUANTUM = 256 * 1024; // Google: every chunk but the last is a multiple of 256 KiB

/**
 * Step 2 of an upload (see app/(app)/files/actions.ts → beginUpload): the browser posts the file
 * here one chunk at a time; each chunk is forwarded to the Google resumable session. The last
 * chunk returns the finished attachment. Only the uploader can feed their own upload.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getCurrentEmployee();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const offset = Number(req.headers.get("x-upload-offset"));
  const total = Number(req.headers.get("x-upload-total"));

  const admin = createAdminClient();
  const { data: a } = await admin
    .from("file_attachments")
    .select("id, module, record_id, uploaded_by, name, mime_type, size_bytes, status, upload_session, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!a || a.uploaded_by !== me.id) return NextResponse.json({ error: "ไม่พบไฟล์" }, { status: 404 });
  if (a.status !== "uploading" || !a.upload_session) return NextResponse.json({ error: "ไฟล์นี้อัปโหลดเสร็จหรือถูกยกเลิกแล้ว" }, { status: 409 });
  if (!Number.isInteger(offset) || offset < 0 || total !== a.size_bytes) return NextResponse.json({ error: "ข้อมูลชิ้นไฟล์ไม่ถูกต้อง" }, { status: 400 });

  const body = new Uint8Array(await req.arrayBuffer());
  const end = offset + body.byteLength - 1;
  const isLast = end === total - 1;
  if (body.byteLength === 0 || body.byteLength > CHUNK_BYTES || end >= total || (!isLast && body.byteLength % QUANTUM !== 0)) {
    return NextResponse.json({ error: "ขนาดชิ้นไฟล์ไม่ถูกต้อง" }, { status: 400 });
  }

  let g: Response;
  try {
    g = await fetch(a.upload_session, { method: "PUT", headers: { "Content-Range": `bytes ${offset}-${end}/${total}` }, body });
  } catch (err) {
    console.error("[files] chunk forward failed", err);
    return NextResponse.json({ error: "ส่งไฟล์ไป Drive ไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 502 });
  }

  if (g.status === 308) {
    // Not finished: Google says how much it has (Range: bytes=0-N).
    const range = g.headers.get("range");
    const next = range ? Number(range.split("-")[1]) + 1 : offset;
    return NextResponse.json({ done: false, next });
  }

  if (!g.ok) {
    console.error("[files] Google rejected chunk", g.status, await g.text().catch(() => ""));
    if (g.status === 404 || g.status === 410) {
      await admin.from("file_attachments").update({ status: "trashed", upload_session: null, trashed_at: new Date().toISOString() }).eq("id", a.id);
      return NextResponse.json({ error: "การอัปโหลดหมดเวลา กรุณาเลือกไฟล์ใหม่" }, { status: 410 });
    }
    return NextResponse.json({ error: `อัปโหลดไม่สำเร็จ (Drive ตอบ ${g.status})` }, { status: 502 });
  }

  const file = (await g.json().catch(() => null)) as { id?: string } | null;
  if (!file?.id) return NextResponse.json({ error: "Drive ไม่ส่งรหัสไฟล์กลับมา" }, { status: 502 });

  await admin.from("file_attachments").update({ drive_file_id: file.id, status: "ready", upload_session: null }).eq("id", a.id);
  if (a.record_id && isAttachmentModule(a.module)) await afterDirectUpload(a.module, a.record_id, a.name, me);

  const attachment: AttachmentDto = { id: a.id, name: a.name, mimeType: a.mime_type, size: a.size_bytes, createdAt: a.created_at, uploadedBy: me.id };
  return NextResponse.json({ done: true, attachment });
}
