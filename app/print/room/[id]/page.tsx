import { notFound, redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { loadRoomForm } from "@/lib/print-forms";
import { PRINT_PAGE_CSS } from "@/components/print/PrintParts";
import { RoomFormView } from "@/components/print/RoomFormView";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

/**
 * Printable ใบจองห้องประชุม (A4), built straight from the booking — opens instantly and
 * doesn't depend on Google Docs. `[id]` is the room_bookings id (the same id the calendar
 * event carries as source_id). The requester's signature and the date print while the
 * booking is in force; the ผู้อนุมัติ box is left for signing by hand since room bookings
 * have no approval step in the system.
 */
export default async function RoomFormPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;
  const f = await loadRoomForm(id);
  if (!f) notFound();

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{PRINT_PAGE_CSS}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3 text-sm">
        <span>
          ใบจองห้องประชุม {f.requester.full_name}
          {f.status === "cancelled" && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">{f.approval.status === "rejected" ? "ไม่อนุมัติ (ยกเลิกแล้ว)" : "ยกเลิกแล้ว"}</span>}
          {f.status !== "cancelled" && f.approval.status === "pending" && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">รอหัวหน้าฝ่ายอนุมัติ</span>}
        </span>
        <PrintButton />
      </div>

      <RoomFormView f={f} />
    </div>
  );
}
