import { Badge } from "@/components/ui/badge";
import { BOOKING_APPROVAL_LABEL } from "@/lib/booking-approval-const";

export type BookingApproval = keyof typeof BOOKING_APPROVAL_LABEL | null;

/** Approval state of a booking. Nothing for bookings made before the approval step existed (null). */
export function BookingApprovalBadge({ status }: { status: BookingApproval | undefined }) {
  if (!status) return null;
  if (status === "pending") {
    return <Badge className="border-transparent bg-amber-100 text-[10px] text-amber-700 hover:bg-amber-100">{BOOKING_APPROVAL_LABEL.pending}</Badge>;
  }
  if (status === "rejected") return <Badge variant="destructive" className="text-[10px]">{BOOKING_APPROVAL_LABEL.rejected}</Badge>;
  return <Badge variant="outline" className="text-[10px] text-success">{BOOKING_APPROVAL_LABEL.approved}</Badge>;
}
