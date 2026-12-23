"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  isToday,
  format,
  addMonths,
  subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight, Bus, DoorOpen, Camera, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatThaiDate } from "@/lib/format-th";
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
import { VanBookingSheet, type EmployeeOption } from "./VanBookingSheet";
import { RoomBookingSheet, type RoomOption } from "./RoomBookingSheet";
import { CameraBookingSheet } from "./CameraBookingSheet";
import { deleteVanBooking, deleteRoomBooking, deleteCameraBooking } from "@/app/(app)/booking/actions";

export type BookingEvent = {
  id: string;
  /** driver_leave = the van driver's leave (read-only; van can't be booked then) */
  type: "van" | "room" | "camera" | "driver_leave";
  title: string;
  sub: string;
  start_at: string;
  end_at: string;
  requester: string;
  status: string;
  requester_id: string;
  /** Payloads that prefill the edit sheets (only the one matching `type` is set). */
  van?: {
    id: string;
    requester_id: string;
    destination: string | null;
    purpose: string | null;
    start_at: string;
    end_at: string;
    has_tollway: boolean;
    has_fuel: boolean;
    other_expense: string | null;
    passenger_ids: string[];
  };
  room?: { id: string; room_id: string; title: string | null; start_at: string; end_at: string; equipment: string[] };
  camera?: { id: string; location: string | null; purpose: string | null; start_at: string; end_at: string };
  /** Extra label:value lines shown in the day-detail dialog (passengers, equipment, expenses, etc.) */
  detailLines?: { label: string; value: string }[];
};

const WEEKDAYS_TH = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const TZ = "Asia/Bangkok";

function ymKey(d: Date) {
  return format(d, "yyyy-MM");
}
function dayKey(iso: string) {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
}
function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
}

type Props = {
  events: BookingEvent[];
  vehicleId: string | null;
  employees: EmployeeOption[];
  rooms: RoomOption[];
  currentEmployeeId: string;
  canEdit: boolean;
};

export function BookingCalendar({ events, vehicleId, employees, rooms, currentEmployeeId, canEdit }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [month, setMonth] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editing, setEditing] = useState<BookingEvent | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Requesters may edit their own live bookings; hr/admin may edit anything,
  // including cancelled/history rows that no list shows. Delete is hr/admin only
  // (same rule as the trash button in each list). The server re-checks both.
  // Captured once per mount (render must stay pure); fine for a "has it ended" check.
  const [nowMs] = useState(() => Date.now());
  const canEditEvent = (ev: BookingEvent) =>
    ev.type !== "driver_leave" && (canEdit || (ev.requester_id === currentEmployeeId && ev.status === "booked"));
  // Owners may delete their own booking until it has ended (past ones stay as
  // history); hr/admin may delete anything. The server enforces the same rule.
  const canDeleteEvent = (ev: BookingEvent) =>
    ev.type !== "driver_leave" && (canEdit || (ev.requester_id === currentEmployeeId && new Date(ev.end_at).getTime() > nowMs));

  function handleDelete(ev: BookingEvent) {
    setDeleteError(null);
    startTransition(async () => {
      const res =
        ev.type === "van"
          ? await deleteVanBooking(ev.id)
          : ev.type === "room"
            ? await deleteRoomBooking(ev.id)
            : await deleteCameraBooking(ev.id);
      if (res && "error" in res && res.error) {
        setDeleteError(res.error);
        return;
      }
      router.refresh();
    });
  }

  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd });

  // Bucket events into EVERY Bangkok day they cover — a booking from 18 Jan
  // 08:00 to 19 Jan 16:00 has to show on the 19th too, or that day looks free
  // when it isn't. An end of exactly 00:00 doesn't spill into the next day.
  const byDay = new Map<string, BookingEvent[]>();
  for (const ev of events) {
    const first = dayKey(ev.start_at);
    const last = dayKey(new Date(Date.parse(ev.end_at) - 1).toISOString());
    let k = first;
    for (let i = 0; i < 62 && k <= last; i++) {
      const list = byDay.get(k) ?? [];
      list.push(ev);
      byDay.set(k, list);
      const next = new Date(`${k}T12:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      k = next.toISOString().slice(0, 10);
    }
  }

  const selectedEvents = selectedDay
    ? (byDay.get(selectedDay) ?? []).sort((a, b) => a.start_at.localeCompare(b.start_at))
    : [];

  return (
    <div>
      {/* Month nav */}
      <div className="mb-3 flex items-center justify-between">
        <Button variant="ghost" size="icon" onClick={() => setMonth(subMonths(month, 1))} aria-label="เดือนก่อนหน้า">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="text-base font-medium text-foreground">{formatThaiDate(month, { month: "long", year: "numeric" })}</span>
        <Button variant="ghost" size="icon" onClick={() => setMonth(addMonths(month, 1))} aria-label="เดือนถัดไป">
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {/* Legend */}
      <div className="mb-2 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-primary" /> รถตู้</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-success" /> ห้องประชุม</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-accent" /> กล้อง</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-danger" /> คนขับลา</span>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
        {WEEKDAYS_TH.map((w) => (
          <div key={w} className="py-1">{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const key = format(day, "yyyy-MM-dd");
          const dayEvents = byDay.get(key) ?? [];
          const inMonth = isSameMonth(day, month);
          const vanCount = dayEvents.filter((e) => e.type === "van").length;
          const roomCount = dayEvents.filter((e) => e.type === "room").length;
          const cameraCount = dayEvents.filter((e) => e.type === "camera").length;
          const driverOff = dayEvents.some((e) => e.type === "driver_leave");
          return (
            <button
              key={key}
              type="button"
              onClick={() => dayEvents.length && setSelectedDay(key)}
              className={cn(
                "flex min-h-16 flex-col items-center gap-1 rounded-lg border border-border p-1 text-xs",
                inMonth ? "bg-background" : "bg-surface text-muted-foreground",
                isToday(day) && "ring-2 ring-primary",
                !dayEvents.length && "cursor-default"
              )}
            >
              <span className={cn(inMonth ? "text-foreground" : "text-muted-foreground")}>{format(day, "d")}</span>
              <div className="flex flex-wrap justify-center gap-0.5">
                {driverOff && (
                  <span className="rounded bg-danger/15 px-1 text-[10px] font-medium text-danger" title="คนขับรถลา — งดจองรถตู้">🚫🚐</span>
                )}
                {vanCount > 0 && (
                  <span className="rounded bg-primary/15 px-1 text-[10px] font-medium text-primary">🚐{vanCount}</span>
                )}
                {roomCount > 0 && (
                  <span className="rounded bg-success/15 px-1 text-[10px] font-medium text-success">🚪{roomCount}</span>
                )}
                {cameraCount > 0 && (
                  <span className="rounded bg-accent/15 px-1 text-[10px] font-medium text-accent-foreground">📷{cameraCount}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Day detail */}
      <Dialog open={!!selectedDay && selectedEvents.length > 0} onOpenChange={(o) => !o && setSelectedDay(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {selectedDay && new Date(selectedDay + "T00:00:00+07:00").toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ })}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 py-1">
            {selectedEvents.map((ev) => (
              <div key={ev.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface px-3 py-2.5 text-sm">
                <div
                  className={cn(
                    "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                    ev.type === "driver_leave" ? "bg-danger/10" : ev.type === "van" ? "bg-primary/10" : ev.type === "room" ? "bg-success/10" : "bg-accent/10"
                  )}
                >
                  {ev.type === "driver_leave" ? (
                    <Bus className="h-4 w-4 text-danger" />
                  ) : ev.type === "van" ? (
                    <Bus className="h-4 w-4 text-primary" />
                  ) : ev.type === "room" ? (
                    <DoorOpen className="h-4 w-4 text-success" />
                  ) : (
                    <Camera className="h-4 w-4 text-accent-foreground" />
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="font-medium text-foreground">{ev.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {ev.type === "driver_leave" ? ev.sub : `${ev.sub} · ${timeLabel(ev.start_at)}–${timeLabel(ev.end_at)}`}
                  </p>
                  {ev.type !== "driver_leave" && <p className="text-xs">
                    <span className="font-medium text-foreground">โดย {ev.requester}</span>
                    {ev.status === "cancelled" && <span className="text-muted-foreground"> · (ประวัติ/ยกเลิก)</span>}
                  </p>}
                  {ev.detailLines && ev.detailLines.length > 0 && (
                    <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-1.5">
                      {ev.detailLines.map((d, i) => (
                        <p key={i} className="text-xs text-muted-foreground">
                          <span className="text-foreground">{d.label}:</span> {d.value}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
                {(canEditEvent(ev) || canDeleteEvent(ev)) && (
                  <div className="flex shrink-0 items-center">
                    {canEditEvent(ev) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-muted-foreground hover:text-primary"
                        disabled={isPending}
                        aria-label="แก้ไขการจอง"
                        title="แก้ไขการจอง"
                        onClick={() => {
                          setSelectedDay(null);
                          setEditing(ev);
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    )}
                    {canDeleteEvent(ev) && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-muted-foreground hover:text-danger"
                            disabled={isPending}
                            aria-label="ลบรายการ"
                            title="ลบรายการ"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>ลบรายการจอง</AlertDialogTitle>
                            <AlertDialogDescription>
                              ลบ &ldquo;{ev.title}&rdquo; ({ev.sub}) ออกจากระบบถาวร ไม่สามารถกู้คืนได้
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
                            <AlertDialogAction className="bg-danger hover:bg-danger/90" onClick={() => handleDelete(ev)}>
                              ลบถาวร
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                )}
              </div>
            ))}
            {deleteError && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{deleteError}</p>}
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit sheets — mounted per click so fields start from that booking */}
      {editing?.type === "van" && editing.van && vehicleId && (
        <VanBookingSheet
          key={editing.id}
          open
          onOpenChange={(v) => !v && setEditing(null)}
          vehicleId={vehicleId}
          employees={employees}
          currentEmployeeId={currentEmployeeId}
          existing={editing.van}
        />
      )}
      {editing?.type === "room" && editing.room && (
        <RoomBookingSheet
          key={editing.id}
          open
          onOpenChange={(v) => !v && setEditing(null)}
          rooms={rooms}
          existing={editing.room}
        />
      )}
      {editing?.type === "camera" && editing.camera && (
        <CameraBookingSheet key={editing.id} open onOpenChange={(v) => !v && setEditing(null)} existing={editing.camera} />
      )}
    </div>
  );
}
