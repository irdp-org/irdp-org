"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { normalizeMailingCategory } from "@/lib/tms-contacts";

// Access is enforced by RLS (can_use_tms(), 0065) — the caller's own session
// client is used throughout, so someone outside ฝึกอบรม/วิจัยฯ/admin simply
// gets a policy error instead of writing.

const opt = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};

// ── วิทยากร ──────────────────────────────────────────────────────────────────

const speakerSchema = z.object({
  first_name: z.string().min(1, "กรุณากรอกชื่อ"),
  email: z.string().email("อีเมลไม่ถูกต้อง").nullable(),
  secretary_email: z.string().email("อีเมลเลขาไม่ถูกต้อง").nullable(),
});

export async function saveSpeaker(id: string | null, formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "ไม่มีสิทธิ์" };

  const row = {
    prefix: opt(formData.get("prefix")),
    first_name: opt(formData.get("first_name")) ?? "",
    last_name: opt(formData.get("last_name")),
    title: opt(formData.get("title")),
    organization: opt(formData.get("organization")),
    topics: String(formData.get("topics") ?? "")
      .split(/[,\n]/)
      .map((t) => t.trim())
      .filter(Boolean),
    phone: opt(formData.get("phone")),
    email: opt(formData.get("email")),
    line_id: opt(formData.get("line_id")),
    secretary_name: opt(formData.get("secretary_name")),
    secretary_phone: opt(formData.get("secretary_phone")),
    secretary_email: opt(formData.get("secretary_email")),
    note: opt(formData.get("note")),
  };
  const parsed = speakerSchema.safeParse(row);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("tms_speakers").update(row).eq("id", id)
    : await supabase.from("tms_speakers").insert({ ...row, created_by: employee.id });
  if (error) return { error: error.message };

  revalidatePath("/training/speakers");
  return { ok: true };
}

export async function deleteSpeaker(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("tms_speakers").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/training/speakers");
  return { ok: true };
}

// ── ที่อยู่ส่งไปรษณีย์ ─────────────────────────────────────────────────────────

const mailingSchema = z.object({
  organization: z.string().min(1, "กรุณากรอกหน่วยงาน"),
  email: z.string().email("อีเมลไม่ถูกต้อง").nullable(),
});

function mailingRow(get: (k: string) => string | null) {
  return {
    category: normalizeMailingCategory(get("category")),
    recipient: get("recipient"),
    organization: get("organization") ?? "",
    division: get("division"),
    address: get("address"),
    province: get("province"),
    postal_code: get("postal_code"),
    phone: get("phone"),
    email: get("email"),
    note: get("note"),
  };
}

export async function saveMailingContact(id: string | null, formData: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "ไม่มีสิทธิ์" };

  const row = mailingRow((k) => opt(formData.get(k)));
  const parsed = mailingSchema.safeParse(row);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("tms_mailing_contacts").update(row).eq("id", id)
    : await supabase.from("tms_mailing_contacts").insert({ ...row, created_by: employee.id });
  if (error) return { error: error.message };

  revalidatePath("/training/mailing");
  return { ok: true };
}

export async function deleteMailingContact(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("tms_mailing_contacts").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/training/mailing");
  return { ok: true };
}

/** Bulk import from the CSV template (rows already parsed client-side with
 * MAILING_CSV_HEADER_KEY). Bad rows are reported, good rows still go in. */
export async function importMailingContacts(rows: Record<string, string>[]) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "ไม่มีสิทธิ์" };
  if (rows.length === 0) return { error: "ไม่มีข้อมูลในไฟล์" };
  if (rows.length > 2000) return { error: "นำเข้าได้ครั้งละไม่เกิน 2,000 รายการ" };

  const toInsert: (ReturnType<typeof mailingRow> & { created_by: string })[] = [];
  const rowErrors: { row: number; message: string }[] = [];
  rows.forEach((raw, i) => {
    const row = mailingRow((k) => (raw[k] ?? "").trim() || null);
    const parsed = mailingSchema.safeParse(row);
    if (!parsed.success) {
      rowErrors.push({ row: i + 2, message: parsed.error.issues[0].message });
      return;
    }
    toInsert.push({ ...row, created_by: employee.id });
  });
  if (toInsert.length === 0) return { error: "ไม่มีแถวที่นำเข้าได้", rowErrors };

  const supabase = await createClient();
  const { error } = await supabase.from("tms_mailing_contacts").insert(toInsert);
  if (error) return { error: error.message };

  revalidatePath("/training/mailing");
  return { ok: true as const, inserted: toInsert.length, rowErrors };
}
