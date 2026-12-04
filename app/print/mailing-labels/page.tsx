import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { mailingLabelLines, type MailingContact } from "@/lib/tms-contacts";
import { PrintButton } from "./PrintButton";

export const dynamic = "force-dynamic";

/**
 * Print-only page for address labels — lives outside the (app) group so the
 * app's top bar / nav don't end up on paper. Layout: A4, 2 × 7 labels
 * (99 × 38 mm, the common 14-up sheet). Rows are read with the caller's own
 * session, so RLS (can_use_tms) decides what can be printed.
 */
export default async function MailingLabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string; category?: string }>;
}) {
  const employee = await getCurrentEmployee();
  if (!employee) redirect("/login");

  const { ids, category } = await searchParams;
  const supabase = await createClient();
  let q = supabase
    .from("tms_mailing_contacts")
    .select("id, category, recipient, organization, division, address, province, postal_code, phone, email, note")
    .order("organization");
  const idList = (ids ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/i.test(s));
  if (idList.length) q = q.in("id", idList);
  else if (category) q = q.eq("category", category);
  const { data } = await q;
  const contacts = (data ?? []) as MailingContact[];

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{`
        @page { size: A4; margin: 10mm 5mm; }
        @media print { .no-print { display: none !important; } }
      `}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-white px-4 py-3">
        <p className="text-sm text-gray-700">ฉลากที่อยู่ {contacts.length} รายการ (A4 · 2 × 7 ดวง)</p>
        <PrintButton />
      </div>
      <div className="mx-auto grid w-[200mm] grid-cols-2 gap-x-[2mm] bg-white py-2 print:py-0">
        {contacts.map((c) => {
          const lines = mailingLabelLines(c);
          return (
            <div key={c.id} className="flex h-[38mm] flex-col justify-center overflow-hidden px-[6mm] text-[11pt] leading-snug text-black [break-inside:avoid]">
              {c.recipient && <p className="font-semibold">เรียน {lines[0]}</p>}
              {(c.recipient ? lines.slice(1) : lines).map((l, i) => (
                <p key={i} className={!c.recipient && i === 0 ? "font-semibold" : ""}>{l}</p>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
