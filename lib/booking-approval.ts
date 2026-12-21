import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";
import { resolveApprovers } from "@/lib/stock-requisition";
import type { Employee } from "@/lib/auth";
import type { BookingApprovalT, BookingStatusT } from "@/lib/database.types";
import { BOOKING_KIND_LABEL, type BookingKind } from "@/lib/booking-approval-const";

// Head-of-department approval for van / room bookings (migration 0077).
// The slot is held the moment the booking is made; the head then approves or
// rejects (a rejection cancels the booking and frees the slot). Who approves
// follows the same rule as leave and stock slips — see resolveApprovers.

type ApprovalPatch = {
  status?: BookingStatusT;
  approval_status?: BookingApprovalT | null;
  approver_id?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
};

/** Writes with the service role: the DB guard (0077) rejects approval changes from any user session. */
export async function patchBooking(
  kind: BookingKind,
  id: string,
  patch: ApprovalPatch,
  opts: { onlyIfPending?: boolean } = {}
) {
  const admin = createAdminClient();
  if (kind === "van") {
    let q = admin.from("van_bookings").update(patch).eq("id", id);
    if (opts.onlyIfPending) q = q.eq("status", "booked").eq("approval_status", "pending");
    return q.select("id");
  }
  let q = admin.from("room_bookings").update(patch).eq("id", id);
  if (opts.onlyIfPending) q = q.eq("status", "booked").eq("approval_status", "pending");
  return q.select("id");
}

/**
 * Called right after a booking is made (and again when the requester edits it):
 * decides whether anyone has to approve. Nobody → approved automatically (same
 * rule as leave); otherwise it stays/returns to "รออนุมัติ" and the department
 * head(s) are notified.
 */
export async function settleBookingApproval(
  kind: BookingKind,
  bookingId: string,
  requester: Pick<Employee, "id" | "role" | "department_id">,
  summary: string
): Promise<void> {
  const a = await resolveApprovers(requester, "ผู้จอง");
  if (a.auto) {
    await patchBooking(kind, bookingId, {
      approval_status: "approved",
      approver_id: null,
      decided_at: new Date().toISOString(),
      decision_note: a.autoReason,
    });
    return;
  }
  await patchBooking(kind, bookingId, { approval_status: "pending", approver_id: null, decided_at: null, decision_note: null });
  await Promise.allSettled(
    a.headIds.map((userId) =>
      notify({
        userId,
        type: "booking_approval_pending",
        title: `รออนุมัติการจอง${BOOKING_KIND_LABEL[kind]}`,
        body: summary,
        link: "/booking?tab=approvals",
      })
    )
  );
}

/** Who may approve / reject: the requester's department head (never the requester), or admin. */
export function canDecideBooking(
  me: Pick<Employee, "id" | "role" | "department_id">,
  requester: { id: string; department_id: string | null }
): boolean {
  if (me.role === "admin") return true;
  return me.role === "dept_head" && !!me.department_id && me.department_id === requester.department_id && me.id !== requester.id;
}
