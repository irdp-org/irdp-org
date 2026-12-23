"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bus, Plus, Trash2, ExternalLink, Pencil } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { EmptyState } from "@/components/shell/EmptyState";
import { SortableTable, type Column } from "@/components/shared/SortableTable";
import { VanBookingSheet, type EmployeeOption } from "./VanBookingSheet";
import { deleteVanBooking, generateVanDoc } from "@/app/(app)/booking/actions";
import { GenerateDocButton } from "./GenerateDocButton";
import { PrintFormLink } from "@/components/print/PrintFormLink";
import { BookingApprovalBadge, type BookingApproval } from "./BookingApprovalBadge";
import { VanBookingHistory } from "./VanBookingHistory";
import { cn } from "@/lib/utils";

export type VanBookingRow = {
  id: string;
  vehicle_id: string;
  requester_id: string;
  requester_name: string;
  destination: string | null;
  purpose: string | null;
  start_at: string;
  end_at: string;
  status: "booked" | "cancelled";
  has_tollway: boolean;
  has_fuel: boolean;
  other_expense: string | null;
  passengers: { employee_id: string; full_name: string }[];
  generated_doc_url: string | null;
  /** null = made before the approval step existed. */
  approval_status: BookingApproval;
};

export type VehicleInfo = {
  id: string;
  name: string;
  plate: string | null;
  driver_id: string | null;
  driver_name: string | null;
};

type Props = {
  bookings: VanBookingRow[];
  /** Every van booking ever made (any date/status) — feeds the history view. */
  history: VanBookingRow[];
  vehicle: VehicleInfo | null;
  employees: EmployeeOption[];
  currentEmployeeId: string;
  canEdit: boolean;
  /** Upcoming days the van's driver is on leave — booking is refused then (lib/driver-leave.ts). */
  driverOff?: DriverOffDay[];
};

export type DriverOffDay = { id: string; start_at: string; end_at: string; all_day: boolean; pending: boolean; label: string };

function formatTimeRange(startAt: string, endAt: string) {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const sameDay = format(start, "yyyy-MM-dd") === format(end, "yyyy-MM-dd");
  const timeOpts: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
    hour12: false,
  };
  const dateOpts: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Bangkok",
  };
  if (sameDay) {
    return `${start.toLocaleDateString("th-TH", dateOpts)} · ${start.toLocaleTimeString("th-TH", timeOpts)} – ${end.toLocaleTimeString("th-TH", timeOpts)}`;
  }
  return `${start.toLocaleDateString("th-TH", dateOpts)} ${start.toLocaleTimeString("th-TH", timeOpts)} – ${end.toLocaleDateString("th-TH", dateOpts)} ${end.toLocaleTimeString("th-TH", timeOpts)}`;
}

export function VanBookingClient({
  bookings,
  history,
  vehicle,
  employees,
  currentEmployeeId,
  canEdit,
  driverOff = [],
}: Props) {
  const [view, setView] = useState<"upcoming" | "history">("upcoming");
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<VanBookingRow | null>(null);
  // Remount the sheet on every open so its fields start from the right booking.
  const [sheetKey, setSheetKey] = useState(0);
  const [isPending, startTransition] = useTransition();
  // Captured once per mount (render must stay pure); used for "has it ended".
  const [nowMs] = useState(() => Date.now());

  function openCreate() {
    setEditing(null);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }

  function openEdit(b: VanBookingRow) {
    setEditing(b);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      const res = await deleteVanBooking(id);
      if (res && "error" in res && res.error) {
        window.alert(res.error);
        return;
      }
      router.refresh();
    });
  }

  const columns: Column<VanBookingRow>[] = [
    {
      key: "requester_name",
      label: "ผู้จอง",
      sortValue: (b) => b.requester_name,
      render: (b) => (
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground">{b.requester_name}</span>
          {b.requester_id === currentEmployeeId && <Badge variant="secondary" className="text-xs">ฉัน</Badge>}
          <BookingApprovalBadge status={b.approval_status} />
        </div>
      ),
    },
    {
      key: "start_at",
      label: "วันที่ / เวลา",
      sortValue: (b) => b.start_at,
      render: (b) => <span className="whitespace-nowrap text-foreground">{formatTimeRange(b.start_at, b.end_at)}</span>,
    },
    {
      key: "destination",
      label: "ปลายทาง",
      sortValue: (b) => b.destination ?? "",
      render: (b) => <span className="text-foreground">{b.destination || "-"}</span>,
    },
    {
      key: "passengers",
      label: "ผู้ร่วมเดินทาง",
      sortValue: (b) => b.passengers.length,
      render: (b) => <span className="text-muted-foreground">{b.passengers.map((p) => p.full_name).join(", ") || "-"}</span>,
      className: "max-w-[220px]",
    },
    {
      key: "expenses",
      label: "ค่าใช้จ่ายเพิ่มเติม",
      render: (b) =>
        b.has_tollway || b.has_fuel || b.other_expense ? (
          <div className="flex flex-wrap gap-1">
            {b.has_tollway && <Badge variant="outline" className="text-[10px]">ค่าทางด่วน</Badge>}
            {b.has_fuel && <Badge variant="outline" className="text-[10px]">ค่าน้ำมัน</Badge>}
            {b.other_expense && <Badge variant="outline" className="text-[10px]">{b.other_expense}</Badge>}
          </div>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      key: "actions",
      label: "จัดการ",
      render: (b) => {
        const isMine = b.requester_id === currentEmployeeId;
        const cancellable = isMine || canEdit;
        return (
          <div className="flex shrink-0 items-center gap-1">
            {cancellable && b.status === "booked" && (
              <Button
                size="icon"
                variant="ghost"
                className="text-muted-foreground hover:text-primary"
                disabled={isPending}
                aria-label="แก้ไขการจอง"
                title="แก้ไขการจอง"
                onClick={() => openEdit(b)}
              >
                <Pencil className="h-4 w-4" />
              </Button>
            )}
            <PrintFormLink href={`/print/van/${b.id}`} label="พิมพ์ใบจองรถ" />
            <GenerateDocButton id={b.id} generate={generateVanDoc} label="ออกใบจองรถ" />
            {b.generated_doc_url && (
              <a
                href={b.generated_doc_url}
                target="_blank"
                rel="noopener noreferrer"
                title="เปิดเอกสารที่สร้างไว้"
                className="inline-flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-primary"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            {(canEdit || (isMine && new Date(b.end_at).getTime() > nowMs)) && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="icon" variant="ghost" className="text-muted-foreground hover:text-danger" disabled={isPending}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>ลบการจองรถตู้</AlertDialogTitle>
                    <AlertDialogDescription>ลบแล้วรถตู้จะว่างให้คนอื่นจองได้ทันที และกู้คืนไม่ได้</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
                    <AlertDialogAction className="bg-danger hover:bg-danger/90" onClick={() => handleDelete(b.id)}>
                      ลบการจอง
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {driverOff.length > 0 && (
        <div className="rounded-2xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm">
          <p className="font-medium text-danger">วันที่คนขับรถลา — งดจองรถตู้</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-xs text-foreground">
            {driverOff.map((d) => (
              <li key={d.id}>
                • {d.label}
                {d.pending && <span className="text-muted-foreground"> (ใบลารออนุมัติ)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Vehicle info + book button */}
      <div className="flex items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <Bus className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="font-medium text-foreground">
              {vehicle?.name ?? "รถตู้ส่วนกลาง"}
            </p>
            {vehicle?.plate && (
              <p className="text-xs text-muted-foreground">ทะเบียน {vehicle.plate}</p>
            )}
            {vehicle?.driver_name && (
              <p className="text-xs text-muted-foreground">คนขับ: {vehicle.driver_name}</p>
            )}
          </div>
        </div>
        <Button
          size="sm"
          onClick={openCreate}
          className="shrink-0"
        >
          <Plus className="mr-1 h-4 w-4" /> จอง
        </Button>
      </div>

      <div className="flex rounded-xl border border-border bg-surface p-1 text-sm">
        {(
          [
            ["upcoming", "กำลังจะถึง"],
            ["history", "ประวัติการจอง"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={cn(
              "flex-1 rounded-lg px-3 py-1.5 font-medium transition-colors",
              view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Booking list */}
      {view === "history" ? (
        <VanBookingHistory rows={history} currentEmployeeId={currentEmployeeId} />
      ) : bookings.length === 0 ? (
        <EmptyState icon={Bus} title="ยังไม่มีการจองรถตู้ใน 30 วันข้างหน้า" description="กดปุ่ม 'จอง' เพื่อจองรถตู้ส่วนกลาง" />
      ) : (
        <SortableTable columns={columns} rows={bookings} rowKey={(b) => b.id} />
      )}

      {vehicle && (
        <VanBookingSheet
          key={sheetKey}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          vehicleId={vehicle.id}
          employees={employees}
          currentEmployeeId={currentEmployeeId}
          existing={
            editing
              ? {
                  id: editing.id,
                  requester_id: editing.requester_id,
                  destination: editing.destination,
                  purpose: editing.purpose,
                  start_at: editing.start_at,
                  end_at: editing.end_at,
                  has_tollway: editing.has_tollway,
                  has_fuel: editing.has_fuel,
                  other_expense: editing.other_expense,
                  passenger_ids: editing.passengers.map((p) => p.employee_id),
                }
              : null
          }
        />
      )}
    </div>
  );
}
