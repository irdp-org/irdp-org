import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { attachmentHeader } from "@/lib/content-disposition";
import { toCsv } from "@/lib/csv";
import { MAILING_CATEGORY_LABEL, MAILING_CSV_HEADERS } from "@/lib/tms-contacts";

/** ?template=1 → header-only import template; otherwise the data, optionally
 * narrowed with ?category=. Same column order either way, so an export can
 * be edited and re-imported. */
export async function GET(req: NextRequest) {
  const employee = await getCurrentEmployee();
  if (!employee) return new NextResponse("Unauthorized", { status: 401 });

  const header = MAILING_CSV_HEADERS.map(([, label]) => label);
  if (req.nextUrl.searchParams.get("template") === "1") {
    return new NextResponse(toCsv([header, ["ภาครัฐ", "ผู้อำนวยการ", "กรมตัวอย่าง", "กองบริหารงานทั่วไป", "เลขที่ 1 ถ.ตัวอย่าง แขวง… เขต…", "กรุงเทพมหานคร", "10200", "02-000-0000", "", ""]]), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": attachmentHeader("แม่แบบที่อยู่ส่งไปรษณีย์.csv") },
    });
  }

  const supabase = await createClient(); // RLS: can_use_tms()
  let q = supabase.from("tms_mailing_contacts").select("*").order("organization");
  const category = req.nextUrl.searchParams.get("category");
  if (category) q = q.eq("category", category);
  const { data } = await q;

  const csv = toCsv([
    header,
    ...(data ?? []).map((c) =>
      MAILING_CSV_HEADERS.map(([key]) => (key === "category" ? MAILING_CATEGORY_LABEL[c.category] ?? c.category : c[key]))
    ),
  ]);
  return new NextResponse(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": attachmentHeader("ที่อยู่ส่งไปรษณีย์.csv") },
  });
}
