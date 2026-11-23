"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DoorOpen, Plus, X, Trash2, LayoutList, CalendarRange, Pencil } from "lucide-react";
import { isToday, isTomorrow } from "date-fns";
import { formatThaiDate } from "@/lib/format-th";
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
import { RoomBookingSheet, type RoomOption } from "./RoomBookingSheet";
import { RoomTimeline, type TimelineBooking } from "./RoomTimeline";
import { cancelRoomBooking, adminDeleteRoomBooking, generateRoomDoc } from "@/app/(app)/booking/actions";
import { GenerateDocButton } from "./GenerateDocButton";

export type RoomBookingRow = {
  id: string;
  room_id: string;
  requester_id: string;
  requester_name: string;
  title: string | null;
  start_at: string;
  end_at: string;
  status: "booked" | "cancelled";
  equipment: string[];
};

type Props = {
  bookings: RoomBookingRow[];
  rooms: RoomOption[];
  currentEmployeeId: string;
  canEdit: boolean;
};

function timeRange(startAt: string, endAt: string) {
  const opts: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
    hour12: false,
  };
  const s = new Date(startAt).toLocaleTimeString("th-TH", opts);
  const e = new Date(endAt).toLocaleTimeString("th-TH", opts);
  return `${s} – ${e}`;
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  if (isToday(d)) return "วันนี้";
  if (isTomorrow(d)) return "พรุ่งนี้";
  return formatThaiDate(d, { day: "numeric", month: "long", year: "numeric" });
}

function todayStr() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
}

export function RoomBookingClient({ bookings, rooms, currentEmployeeId, canEdit }: Props) {
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [defaultRoomId, setDefaultRoomId] = useState<string | undefined>();
  const [editing, setEditing] = useState<RoomBookingRow | null>(null);
  // Remount the sheet on every open so its fields start from the right booking.
  const [sheetKey, setSheetKey] = useState(0);
  const [isPending, startTransition] = useTransition();
  const [view, setView] = useState<"list" | "timeline">("list");
  const [timelineDate, setTimelineDate] = useState(todayStr());

  function openSheet(roomId?: string) {
    setEditing(null);
    setDefaultRoomId(roomId);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }

  function openEdit(b: RoomBookingRow) {
    setEditing(b);
    setDefaultRoomId(undefined);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }

  function handleCancel(id: string) {
    startTransition(async () => {
      await cancelRoomBooking(id);
      router.refresh();
    });
  }

  function handleAdminDelete(id: string) {
    startTransition(async () => {
      await adminDeleteRoomBooking(id);
      router.refresh();
    });
  }

  const roomById = new Map(rooms.map((r) => [r.id, r]));

  const todayKey = todayStr();
  const todayByRoom = new Map<string, number>();
  for (const b of bookings) {
    const bDate = new Date(b.start_at).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    if (bDate === todayKey) {
      todayByRoom.set(b.room_id, (todayByRoom.get(b.room_id) ?? 0) + 1);
    }
  }

  const columns: Column<RoomBookingRow>[] = [
    {
      key: "title",
      label: "หัวข้อ",
      sortValue: (b) => b.title ?? "",
      render: (b) => (
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground">{b.title ?? "(ไม่ระบุหัวข้อ)"}</span>
          {b.requester_id === currentEmployeeId && <Badge variant="secondary" className="text-xs">ฉัน</Badge>}
        </div>
      ),
    },
    {
      key: "start_at",
      label: "วันที่ / เวลา",
      sortValue: (b) => b.start_at,
      render: (b) => <span className="whitespace-nowrap text-foreground">{dayLabel(b.start_at)} · {timeRange(b.start_at, b.end_at)}</span>,
    },
    {
      key: "room",
      label: "ห้อง",
      sortValue: (b) => roomById.get(b.room_id)?.name ?? "",
      render: (b) => <span className="text-foreground">{roomById.get(b.room_id)?.name ?? "—"}</span>,
    },
    {
      key: "requester_name",
      label: "ผู้จอง",
      sortValue: (b) => b.requester_name,
      render: (b) => <span className="text-foreground">{b.requester_name}</span>,
    },
    {
      key: "equipment",
      label: "อุปกรณ์",
      render: (b) =>
        b.equipment.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {b.equipment.map((eq) => (
              <Badge key={eq} variant="outline" className="text-[10px]">{eq}</Badge>
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      key: "actions",
      label: "จัดการ",
      render: (b) => {
        const room = roomById.get(b.room_id);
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
            <GenerateDocButton id={b.id} generate={generateRoomDoc} label="ออกใบจองห้อง" />
            {cancellable && b.status === "booked" && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="icon" variant="ghost" className="text-muted-foreground hover:text-danger" disabled={isPending}>
                    <X className="h-4 w-4" />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>ยืนยันการยกเลิก</AlertDialogTitle>
                    <AlertDialogDescription>
                      ต้องการยกเลิกการจอง{room?.name ? `ห้อง${room.name}` : "ห้องประชุม"}{b.title ? ` "${b.title}"` : ""} ใช่หรือไม่?
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>ไม่</AlertDialogCancel>
                    <AlertDialogAction className="bg-danger hover:bg-danger/90" onClick={() => handleCancel(b.id)}>
                      ยกเลิกการจอง
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {canEdit && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="icon" variant="ghost" className="text-muted-foreground hover:text-danger" disabled={isPending}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>ลบรายการจองห้องประชุม</AlertDialogTitle>
                    <AlertDialogDescription>ลบรายการนี้ออกจากระบบถาวร ไม่สามารถกู้คืนได้</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
                    <AlertDialogAction className="bg-danger hover:bg-danger/90" onClick={() => handleAdminDelete(b.id)}>
                      ลบถาวร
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

  const timelineBookings: TimelineBooking[] = bookings.map((b) => ({
    id: b.id,
    room_id: b.room_id,
    title: b.title,
    start_at: b.start_at,
    end_at: b.end_at,
    requester_name: b.requester_name,
  }));

  return (
    <div className="flex flex-col gap-4">
      {/* Room cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {rooms.map((room) => {
          const todayCount = todayByRoom.get(room.id) ?? 0;
          return (
            <div
              key={room.id}
              className="flex items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
                  <DoorOpen className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <p className="font-medium text-foreground">{room.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {room.size === "small" ? "ห้องเล็ก" : room.size === "large" ? "ห้องใหญ่" : ""}
                    {todayCount > 0 ? ` · วันนี้ ${todayCount} รายการ` : " · ว่างวันนี้"}
                  </p>
                </div>
              </div>
              <Button size="sm" onClick={() => openSheet(room.id)} className="shrink-0">
                <Plus className="mr-1 h-4 w-4" /> จอง
              </Button>
            </div>
          );
        })}
      </div>

      {/* View toggle */}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant={view === "list" ? "default" : "outline"}
          onClick={() => setView("list")}
          className="gap-1.5"
        >
          <LayoutList className="h-3.5 w-3.5" /> รายการ
        </Button>
        <Button
          size="sm"
          variant={view === "timeline" ? "default" : "outline"}
          onClick={() => setView("timeline")}
          className="gap-1.5"
        >
          <CalendarRange className="h-3.5 w-3.5" /> ตารางเวลา
        </Button>
      </div>

      {/* Timeline view */}
      {view === "timeline" && (
        <RoomTimeline
          rooms={rooms}
          bookings={timelineBookings}
          selectedDate={timelineDate}
          onDateChange={setTimelineDate}
        />
      )}

      {/* List view */}
      {view === "list" && (
        bookings.length === 0 ? (
          <EmptyState
            icon={DoorOpen}
            title="ยังไม่มีการจองห้องประชุมใน 30 วันข้างหน้า"
            description="กดปุ่ม 'จอง' ที่ห้องที่ต้องการ"
          />
        ) : (
          <SortableTable columns={columns} rows={bookings} rowKey={(b) => b.id} />
        )
      )}

      <RoomBookingSheet
        key={sheetKey}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        rooms={rooms}
        defaultRoomId={defaultRoomId}
        existing={editing}
      />
    </div>
  );
}
