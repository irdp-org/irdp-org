"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bus, DoorOpen, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shell/EmptyState";
import { formatThaiDate, bkkTimeHHMM } from "@/lib/format-th";
import { decideBooking } from "@/app/(app)/booking/actions";
import { BOOKING_KIND_LABEL, type BookingKind } from "@/lib/booking-approval-const";

export type BookingApprovalItem = {
  kind: BookingKind;
  id: string;
  requester_name: string;
  /** Where the van goes / which room. */
  what: string;
  /** Purpose / meeting title. */
  detail: string | null;
  start_at: string;
  end_at: string;
};

function when(startAt: string, endAt: string) {
  const day = (iso: string) => formatThaiDate(iso, { day: "numeric", month: "short", year: "numeric" });
  return day(startAt) === day(endAt)
    ? `${day(startAt)} ${bkkTimeHHMM(startAt)}–${bkkTimeHHMM(endAt)} น.`
    : `${day(startAt)} ${bkkTimeHHMM(startAt)} น. – ${day(endAt)} ${bkkTimeHHMM(endAt)} น.`;
}

/** Bookings waiting for the department head (or admin) to approve — the "รออนุมัติ" tab on /booking. */
export function BookingApprovalList({ items }: { items: BookingApprovalItem[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState<BookingApprovalItem | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  function decide(item: BookingApprovalItem, decision: "approve" | "reject", note: string) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await decideBooking(item.kind, item.id, decision, note);
        if (res && "error" in res && res.error) {
          setError(res.error);
          return;
        }
        setRejecting(null);
        setReason("");
        router.refresh();
      } catch {
        setError("ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง");
      }
    });
  }

  if (items.length === 0) {
    return <EmptyState icon={Check} title="ไม่มีรายการรออนุมัติ" description="การจองรถตู้และห้องประชุมที่รอคุณอนุมัติจะแสดงที่นี่" />;
  }

  return (
    <div className="flex flex-col gap-3">
      {error && !rejecting && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {items.map((it) => {
        const Icon = it.kind === "van" ? Bus : DoorOpen;
        return (
          <div key={`${it.kind}-${it.id}`} className="rounded-xl border border-border bg-surface px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{it.what}</span>
                </p>
                <p className="mt-0.5 text-sm text-foreground">{when(it.start_at, it.end_at)}</p>
              </div>
              <Badge variant="secondary" className="shrink-0 text-xs">{BOOKING_KIND_LABEL[it.kind]}</Badge>
            </div>
            <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              <p>ผู้จอง: {it.requester_name}</p>
              {it.detail && <p>{it.kind === "van" ? "วัตถุประสงค์" : "หัวข้อ"}: {it.detail}</p>}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Button size="sm" className="gap-1.5" disabled={isPending} onClick={() => decide(it, "approve", "")}>
                <Check className="h-4 w-4" /> อนุมัติ
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5 text-danger"
                disabled={isPending}
                onClick={() => {
                  setError(null);
                  setReason("");
                  setRejecting(it);
                }}
              >
                <X className="h-4 w-4" /> ไม่อนุมัติ
              </Button>
            </div>
          </div>
        );
      })}

      <Dialog open={!!rejecting} onOpenChange={(open) => !open && !isPending && setRejecting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>ไม่อนุมัติการจอง</DialogTitle>
            <DialogDescription>
              การจองจะถูกยกเลิกและคืนช่วงเวลาให้คนอื่นจองได้ ผู้จองจะได้รับเหตุผลที่คุณระบุ
            </DialogDescription>
          </DialogHeader>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="เหตุผลที่ไม่อนุมัติ (จำเป็น)"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" disabled={isPending} onClick={() => setRejecting(null)}>ยกเลิก</Button>
            <Button
              variant="destructive"
              disabled={isPending || !reason.trim()}
              onClick={() => rejecting && decide(rejecting, "reject", reason)}
            >
              ยืนยันไม่อนุมัติ
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
