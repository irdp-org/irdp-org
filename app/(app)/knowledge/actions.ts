"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { KB_CATEGORIES, kbCategory } from "@/lib/knowledge";
import type { KbImage } from "@/lib/database.types";

// Write access (IT team / admin) is enforced by RLS (0067): a non-member gets
// a policy error from the insert/update below.

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};

async function uploadImages(files: File[], category: string): Promise<KbImage[]> {
  if (files.length === 0) return [];
  const { getOrCreatePath, uploadToDrive, driveThumbUrl } = await import("@/lib/google-drive");
  const folderId = await getOrCreatePath(["คลังความรู้", kbCategory(category).label.replace(/\//g, "-")]);
  const out: KbImage[] = [];
  for (const f of files) {
    const up = await uploadToDrive(Buffer.from(await f.arrayBuffer()), `${Date.now()}-${f.name}`, f.type || "application/octet-stream", folderId);
    out.push({ name: f.name, url: f.type.startsWith("image/") ? driveThumbUrl(up.id, 1600) : up.webViewLink, view_url: up.webViewLink, drive_id: up.id });
  }
  return out;
}

export async function saveArticle(id: string | null, formData: FormData) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };

  const title = str(formData, "title");
  if (!title) return { error: "กรุณากรอกหัวข้อ" };
  const category = str(formData, "category") ?? "it";
  if (!KB_CATEGORIES.some((c) => c.value === category)) return { error: "หมวดไม่ถูกต้อง" };
  const files = formData.getAll("images").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) return { error: "ไฟล์รวมใหญ่เกินไป (ไม่เกิน 4MB ต่อครั้ง)" };

  const supabase = await createClient();
  let existingImages: KbImage[] = [];
  if (id) {
    const { data } = await supabase.from("kb_articles").select("images").eq("id", id).maybeSingle();
    if (!data) return { error: "ไม่พบบทความ" };
    existingImages = (data.images ?? []) as KbImage[];
  }
  const removed = new Set(formData.getAll("removeImage").map(String));

  let newImages: KbImage[] = [];
  try {
    newImages = await uploadImages(files, category);
  } catch (err) {
    console.error("[knowledge] upload failed", err);
    return { error: "อัปโหลดรูปไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)" };
  }

  const row = {
    title,
    category,
    tags: String(formData.get("tags") ?? "").split(/[,\n]/).map((t) => t.trim()).filter(Boolean),
    problem: str(formData, "problem"),
    solution: str(formData, "solution"),
    images: [...existingImages.filter((i) => !removed.has(i.drive_id)), ...newImages],
  };

  if (id) {
    const { error } = await supabase.from("kb_articles").update(row).eq("id", id);
    if (error) return { error: error.message.includes("row-level security") ? "เขียนบทความได้เฉพาะทีม IT และแอดมิน" : error.message };
    revalidatePath("/knowledge");
    revalidatePath(`/knowledge/${id}`);
    return { ok: true, id };
  }

  const { data, error } = await supabase
    .from("kb_articles")
    .insert({ ...row, author_id: me.id, source_task_id: str(formData, "sourceTaskId") })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message.includes("row-level security") ? "เขียนบทความได้เฉพาะทีม IT และแอดมิน" : error?.message ?? "บันทึกไม่สำเร็จ" };
  revalidatePath("/knowledge");
  return { ok: true, id: data.id };
}

/** Count a read (once per page visit, client-side guarded). Goes through the
 * kb_increment_view SECURITY DEFINER function since readers can't UPDATE. */
export async function bumpArticleView(id: string) {
  const supabase = await createClient();
  await supabase.rpc("kb_increment_view", { p_id: id });
}

export async function deleteArticle(id: string) {
  const supabase = await createClient();
  const { error, count } = await supabase.from("kb_articles").delete({ count: "exact" }).eq("id", id);
  if (error) return { error: error.message };
  if (!count) return { error: "ลบได้เฉพาะทีม IT และแอดมิน" };
  revalidatePath("/knowledge");
  return { ok: true };
}
