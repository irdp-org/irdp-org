import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { attachmentHeader } from "@/lib/content-disposition";
import { toCsv } from "@/lib/csv";

export async function GET() {
  const employee = await getCurrentEmployee();
  if (!employee) return new NextResponse("Unauthorized", { status: 401 });

  const supabase = await createClient(); // RLS: can_use_tms()
  const { data } = await supabase.from("tms_speakers").select("*").order("first_name");

  const csv = toCsv([
    ["คำนำหน้า", "ชื่อ", "นามสกุล", "ตำแหน่ง", "หน่วยงาน", "หัวข้อ", "เบอร์โทร", "อีเมล", "LINE", "เลขา/ผู้ประสานงาน", "เบอร์เลขา", "อีเมลเลขา", "หมายเหตุ"],
    ...(data ?? []).map((s) => [
      s.prefix, s.first_name, s.last_name, s.title, s.organization, (s.topics ?? []).join(", "),
      s.phone, s.email, s.line_id, s.secretary_name, s.secretary_phone, s.secretary_email, s.note,
    ]),
  ]);
  return new NextResponse(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": attachmentHeader("รายชื่อวิทยากร.csv") },
  });
}
