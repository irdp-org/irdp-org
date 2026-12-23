"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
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
import { ChevronLeft, ChevronRight, Megaphone, Pencil, Printer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatThaiDate } from "@/lib/format-th";
import type { Database } from "@/lib/database.types";
import { EventSheet, type ExistingOrgEvent } from "./EventSheet";
import {
  deleteVanBooking,
  deleteRoomBooking,
  deleteCameraBooking,
} from "@/app/(app)/booking/actions";
import { deleteOrgEvent } from "@/app/(app)/calendar/actions";

export type CalendarEventRow = {
  id: string;
  title: string;
  description: string | null;
  type: Database["public"]["Enums"]["cal_type_t"];
  scope: Database["public"]["Enums"]["cal_scope_t"];
  start_at: string;
  end_at: string | null;
  all_day: boolean;
  location: string | null;
  is_training: boolean;
  organizer: string | null;
  instructor: string | null;
  source_module: string | null;
  source_id: string | null;
};

const MANUAL_EVENT_TYPES = new Set<CalendarEventRow["type"]>(["holiday", "merit", "meeting", "activity"]);
const SYNCED_SOURCES = new Set(["announcement", "driver_leave"]);
const BOOKING_SOURCE_TAB: Record<string, "van" | "room" | "camera"> = {
  van: "van",
  room: "room",
  camera: "camera",
};

const TYPE_DOT: Record<CalendarEventRow["type"], string> = {
  holiday: "bg-danger",
  meeting: "bg-primary",
  merit: "bg-accent",
  activity: "bg-success",
  leave: "bg-warning",
  booking: "bg-accent",
  announcement: "bg-sky-500",
};

const TYPE_LABEL_TH: Record<CalendarEventRow["type"], string> = {
  holiday: "วันหยุด",
  meeting: "ประชุม",
  merit: "ทำบุญ",
  activity: "กิจกรรม",
  leave: "ลา",
  booking: "การจอง",
  announcement: "ประกาศ",
};

const WEEKDAYS_TH = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];

function ymKey(d: Date) {
  return format(d, "yyyy-MM");
}

export function MonthView({
  month,
  events,
  canManage,
}: {
  month: Date;
  events: CalendarEventRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [editingEvent, setEditingEvent] = useState<CalendarEventRow | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleDelete(ev: CalendarEventRow) {
    startTransition(async () => {
      const bookingTab = ev.source_module ? BOOKING_SOURCE_TAB[ev.source_module] : undefined;
      if (bookingTab && ev.source_id) {
        const action =
          bookingTab === "van" ? deleteVanBooking : bookingTab === "room" ? deleteRoomBooking : deleteCameraBooking;
        await action(ev.source_id);
      } else {
        await deleteOrgEvent(ev.id);
      }
      setConfirmDeleteId(null);
      router.refresh();
    });
  }

  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd });

  const eventsByDay = new Map<string, CalendarEventRow[]>();
  for (const ev of events) {
    const start = new Date(ev.start_at);
    const end = ev.end_at ? new Date(ev.end_at) : start;
    for (const d of eachDayOfInterval({ start, end })) {
      const key = format(d, "yyyy-MM-dd");
      const list = eventsByDay.get(key) ?? [];
      list.push(ev);
      eventsByDay.set(key, list);
    }
  }

  const selectedEvents = selectedDay ? (eventsByDay.get(format(selectedDay, "yyyy-MM-dd")) ?? []) : [];

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <Button asChild variant="ghost" size="icon" aria-label="เดือนก่อนหน้า">
          <Link href={`?month=${ymKey(subMonths(month, 1))}`}>
            <ChevronLeft className="h-4 w-4" />
          </Link>
        </Button>
        <span className="text-base font-medium text-foreground">{formatThaiDate(month, { month: "long", year: "numeric" })}</span>
        <Button asChild variant="ghost" size="icon" aria-label="เดือนถัดไป">
          <Link href={`?month=${ymKey(addMonths(month, 1))}`}>
            <ChevronRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>

      {/* Legend — what each dot color on the grid means */}
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {(Object.keys(TYPE_LABEL_TH) as CalendarEventRow["type"][]).map((t) => (
          <span key={t} className="flex items-center gap-1">
            <span className={cn("h-2 w-2 rounded-full", TYPE_DOT[t])} />
            {TYPE_LABEL_TH[t]}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
        {WEEKDAYS_TH.map((w) => (
          <div key={w} className="py-1">{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const key = format(day, "yyyy-MM-dd");
          const dayEvents = eventsByDay.get(key) ?? [];
          const inMonth = isSameMonth(day, month);
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelectedDay(day)}
              className={cn(
                "flex min-h-16 flex-col items-center gap-1 rounded-lg border border-border p-1 text-xs",
                inMonth ? "bg-background" : "bg-surface text-muted-foreground",
                isToday(day) && "ring-2 ring-primary"
              )}
            >
              <span className={cn(inMonth ? "text-foreground" : "text-muted-foreground")}>
                {format(day, "d")}
              </span>
              <div className="flex flex-wrap justify-center gap-0.5">
                {dayEvents.slice(0, 4).map((ev) => (
                  <span key={ev.id} className={cn("h-1.5 w-1.5 rounded-full", TYPE_DOT[ev.type])} />
                ))}
              </div>
            </button>
          );
        })}
      </div>

      {/* List view — same month, one row per day that actually has something,
       * skipping empty days entirely rather than listing every date. */}
      <div className="mt-4 flex flex-col gap-2">
        <p className="text-sm font-medium text-foreground">รายการในเดือนนี้</p>
        {days
          .filter((d) => isSameMonth(d, month) && (eventsByDay.get(format(d, "yyyy-MM-dd"))?.length ?? 0) > 0)
          .map((day) => {
            const key = format(day, "yyyy-MM-dd");
            const dayEvents = eventsByDay.get(key) ?? [];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedDay(day)}
                className="flex flex-col gap-1 rounded-xl border border-border bg-surface px-3 py-2 text-left"
              >
                <span className={cn("text-xs font-medium", isToday(day) ? "text-primary" : "text-muted-foreground")}>
                  {formatThaiDate(day, { day: "numeric", month: "long" })}{isToday(day) ? " (วันนี้)" : ""}
                </span>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                  {dayEvents.map((ev) => (
                    <span key={ev.id} className="flex items-center gap-1 text-sm text-foreground">
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TYPE_DOT[ev.type])} />
                      {ev.title}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        {days.filter((d) => isSameMonth(d, month) && (eventsByDay.get(format(d, "yyyy-MM-dd"))?.length ?? 0) > 0).length === 0 && (
          <p className="text-sm text-muted-foreground">ไม่มีรายการในเดือนนี้</p>
        )}
      </div>

      <Dialog open={!!selectedDay} onOpenChange={(open) => !open && setSelectedDay(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{selectedDay && formatThaiDate(selectedDay, { day: "numeric", month: "long", year: "numeric" })}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 py-1">
            {selectedEvents.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">ไม่มีกิจกรรมในวันนี้</p>
            ) : (
              selectedEvents.map((ev) => {
                const bookingTab = ev.source_module ? BOOKING_SOURCE_TAB[ev.source_module] : undefined;
                // Announcement dates and the van driver's leave are kept in sync by their own
                // module — edit them there, not here (an edit here would be overwritten).
                const isManual =
                  MANUAL_EVENT_TYPES.has(ev.type) && !bookingTab && !SYNCED_SOURCES.has(ev.source_module ?? "");
                return (
                  <div key={ev.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface px-3 py-3 text-sm">
                    <span className={cn("mt-1 h-2.5 w-2.5 shrink-0 rounded-full", TYPE_DOT[ev.type])} />
                    <div className="flex flex-1 flex-col gap-0.5 min-w-0">
                      <p className="font-semibold text-foreground break-words">{ev.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {TYPE_LABEL_TH[ev.type]}
                        {ev.all_day
                          ? " · ทั้งวัน"
                          : ` · ${format(new Date(ev.start_at), "HH:mm")}${ev.end_at ? `–${format(new Date(ev.end_at), "HH:mm")}` : ""}`}
                      </p>
                      {ev.description && (
                        <p className="text-xs text-foreground/70 mt-0.5 break-words">{ev.description}</p>
                      )}
                      {/* The booking form, printable straight from the calendar (every van/room booking is visible here). */}
                      {(ev.source_module === "van" || ev.source_module === "room") && ev.source_id && (
                        <div className="mt-2">
                          <Button asChild type="button" variant="outline" size="sm" className="gap-1 text-xs">
                            <a href={`/print/${ev.source_module}/${ev.source_id}`} target="_blank" rel="noopener noreferrer">
                              <Printer className="h-3.5 w-3.5" /> {ev.source_module === "van" ? "พิมพ์ใบจองรถ" : "พิมพ์ใบจองห้อง"}
                            </a>
                          </Button>
                        </div>
                      )}
                      {ev.source_module === "announcement" && ev.source_id && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button asChild type="button" variant="outline" size="sm" className="gap-1 text-xs">
                            <Link href={`/announcements/${ev.source_id}`}>
                              <Megaphone className="h-3.5 w-3.5" /> อ่านประกาศ
                            </Link>
                          </Button>
                          {canManage && (
                            <Button asChild type="button" variant="ghost" size="sm" className="gap-1 text-xs">
                              <Link href="/admin/announcements">
                                <Pencil className="h-3.5 w-3.5" /> แก้ไขที่หน้าประกาศ / ข่าวสาร
                              </Link>
                            </Button>
                          )}
                        </div>
                      )}
                      {ev.source_module === "driver_leave" && (
                        <div className="mt-2">
                          <Button asChild type="button" variant="outline" size="sm" className="gap-1 text-xs">
                            <Link href="/booking?tab=van">ดูการจองรถตู้</Link>
                          </Button>
                        </div>
                      )}
                      {canManage && (bookingTab || isManual) && (
                        <div className="mt-2 flex items-center gap-2">
                          {isManual ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="gap-1 text-xs"
                              onClick={() => setEditingEvent(ev)}
                            >
                              <Pencil className="h-3.5 w-3.5" /> แก้ไข
                            </Button>
                          ) : (
                            bookingTab && (
                              <Button asChild type="button" variant="outline" size="sm" className="gap-1 text-xs">
                                <Link href={`/booking?tab=${bookingTab}`}>
                                  <Pencil className="h-3.5 w-3.5" /> ไปแก้ไขที่หน้าจอง
                                </Link>
                              </Button>
                            )
                          )}
                          {confirmDeleteId === ev.id ? (
                            <>
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                className="text-xs"
                                disabled={isPending}
                                onClick={() => handleDelete(ev)}
                              >
                                ยืนยันลบ
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-xs"
                                disabled={isPending}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                ยกเลิก
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="gap-1 text-xs text-danger"
                              onClick={() => setConfirmDeleteId(ev.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> ลบ
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {canManage && (
        <EventSheet
          open={!!editingEvent}
          onOpenChange={(open) => !open && setEditingEvent(null)}
          existing={editingEvent as ExistingOrgEvent | null}
        />
      )}
    </div>
  );
}
