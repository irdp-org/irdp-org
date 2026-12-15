import { notFound, redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { loadLeaveForm } from "@/lib/print-forms";
import { LEAVE_STATUS_LABELS_TH } from "@/lib/leave";
import { PRINT_PAGE_CSS } from "@/components/print/PrintParts";
import { LeaveFormView } from "@/components/print/LeaveFormView";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

/**
 * Printable ใบลา (A4) — laid out like the Google Doc "แบบใบลา". The applicant's
 * signature prints once the request is submitted; the หัวหน้าฝ่าย box shows the
 * approver's signature, the date and the ticked opinion once they decided in the
 * system. The ผู้อำนวยการอาวุโส box is left for signing by hand, as on the form.
 */
export default async function LeaveFormPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;
  const f = await loadLeaveForm(me, id);
  if (!f) notFound();

  const valid = f.status === "approved";

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{PRINT_PAGE_CSS}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3 text-sm">
        <span>
          ใบลา {f.applicant.full_name}
          {!valid && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">{LEAVE_STATUS_LABELS_TH[f.status as keyof typeof LEAVE_STATUS_LABELS_TH] ?? f.status}</span>}
        </span>
        <PrintButton />
      </div>

      <LeaveFormView f={f} />
    </div>
  );
}
