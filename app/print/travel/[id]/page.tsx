import { notFound, redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { loadTravelForm } from "@/lib/print-forms";
import { LEAVE_STATUS_LABELS_TH } from "@/lib/leave";
import { PRINT_PAGE_CSS } from "@/components/print/PrintParts";
import { TravelFormView } from "@/components/print/TravelFormView";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

/**
 * Printable ใบรับรองแทนใบเสร็จรับเงิน (เบิกค่าเดินทาง), A4 — from the Google Doc
 * template. Signatures and dates fill in from the system: the applicant once
 * the claim is submitted; the approver, ดร. เสรี (ทุกวงเงิน) and, from 5,000
 * baht, ศ.ดร. วรภัทร once it is approved. Evidence photos follow on the next page.
 */
export default async function TravelFormPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;
  const f = await loadTravelForm(me, id);
  if (!f) notFound();

  const approved = f.status === "approved";
  const statusText = LEAVE_STATUS_LABELS_TH[f.status as keyof typeof LEAVE_STATUS_LABELS_TH] ?? f.status;

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{PRINT_PAGE_CSS}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3 text-sm">
        <span>
          ใบรับรองแทนใบเสร็จรับเงิน — {f.applicant.full_name}
          {!approved && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">{statusText}</span>}
        </span>
        <PrintButton />
      </div>

      <TravelFormView f={f} />
    </div>
  );
}
