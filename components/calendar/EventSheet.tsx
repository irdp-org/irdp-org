"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createOrgEvent, updateOrgEvent, deleteOrgEvent } from "@/app/(app)/calendar/actions";
import type { Database } from "@/lib/database.types";
import { bkkDateKey, bkkTimeHHMM } from "@/lib/format-th";

type CalType = Database["public"]["Enums"]["cal_type_t"];

const TYPE_OPTIONS: { value: CalType; label: string }[] = [
  { value: "holiday", label: "วันหยุดประจำปี" },
  { value: "merit", label: "วันทำบุญ" },
  { value: "meeting", label: "วันประชุม" },
  { value: "activity", label: "จัดอบรมภายใน" },
];

export type ExistingOrgEvent = {
  id: string;
  title: string;
  description: string | null;
  type: CalType;
  start_at: string;
  end_at: string | null;
  all_day: boolean;
  location: string | null;
  is_training: boolean;
  organizer: string | null;
  instructor: string | null;
};

export function EventSheet({
  open,
  onOpenChange,
  existing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing?: ExistingOrgEvent | null;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [allDay, setAllDay] = useState(existing?.all_day ?? true);
  const [type, setType] = useState<CalType>(existing?.type ?? "holiday");
  const [isTraining, setIsTraining] = useState(existing?.is_training ?? false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Bangkok wall-clock, not the UTC slice of the ISO string (which showed
  // times 7h early and the previous date for all-day events starting 00:00).
  function toDateInput(iso?: string | null) {
    return iso ? bkkDateKey(iso) : "";
  }
  function toTimeInput(iso?: string | null) {
    return iso ? bkkTimeHHMM(iso) : "";
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formRef.current) return;
    const formData = new FormData(formRef.current);
    formData.set("allDay", String(allDay));
    const training = type === "activity" && isTraining;
    formData.set("isTraining", String(training));
    if (training) formData.set("allDay", "false"); // เช็คอิน/เช็คเอ้าท์ต้องมีเวลาเริ่ม-สิ้นสุดเสมอ

    startTransition(async () => {
      const action = existing ? updateOrgEvent.bind(null, existing.id) : createOrgEvent;
      const res = await action(formData);
      if (res && "error" in res && res.error) {
        setError(res.error);
        return;
      }
      onOpenChange(false);
      router.refresh();
    });
  }

  function handleDelete() {
    if (!existing) return;
    startTransition(async () => {
      await deleteOrgEvent(existing.id);
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>{existing ? "แก้ไขกิจกรรมองค์กร" : "เพิ่มกิจกรรมองค์กร"}</SheetTitle>
        </SheetHeader>
        <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4 px-4 pb-4">
          <div className="flex flex-col gap-1.5">
            <Label>ชื่อกิจกรรม</Label>
            <Input name="title" defaultValue={existing?.title} required />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>ประเภท</Label>
            <Select value={type} onValueChange={(v) => setType(v as CalType)}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TYPE_OPTIONS.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {/* Select isn't a native form field — mirror its value for FormData */}
            <input type="hidden" name="type" value={type} />
          </div>

          {!(type === "activity" && isTraining) && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => setAllDay(e.target.checked)}
              />
              ทั้งวัน
            </label>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>วันที่เริ่ม</Label>
              <Input type="date" name="startDate" defaultValue={toDateInput(existing?.start_at)} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>วันที่สิ้นสุด</Label>
              <Input type="date" name="endDate" defaultValue={toDateInput(existing?.end_at)} />
            </div>
          </div>

          {(!allDay || (type === "activity" && isTraining)) && (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label>เวลาเริ่ม{type === "activity" && isTraining ? " (เปิดให้เช็คอินได้)" : ""}</Label>
                <TimeInput name="startTime" defaultValue={toTimeInput(existing?.start_at)} required={type === "activity" && isTraining} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>เวลาสิ้นสุด{type === "activity" && isTraining ? " (เปิดให้เช็คเอ้าท์ได้)" : ""}</Label>
                <TimeInput name="endTime" defaultValue={toTimeInput(existing?.end_at)} required={type === "activity" && isTraining} />
              </div>
            </div>
          )}

          {type === "activity" && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label>สถานที่จัดกิจกรรม</Label>
                <Input name="location" defaultValue={existing?.location ?? ""} placeholder="เช่น ห้องประชุมใหญ่ ชั้น 5" />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isTraining} onChange={(e) => setIsTraining(e.target.checked)} />
                เป็นการจัดอบรม (พนักงานเช็คอิน/เช็คเอ้าท์จะถูกบันทึกลงประวัติการอบรมด้วย)
              </label>
              {isTraining && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label>จัดโดย</Label>
                    <Input name="organizer" defaultValue={existing?.organizer ?? ""} placeholder="เช่น ฝ่ายฝึกอบรม IRDP" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label>วิทยากร</Label>
                    <Input name="instructor" defaultValue={existing?.instructor ?? ""} placeholder="ชื่อวิทยากร" />
                  </div>
                </div>
              )}
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <Label>รายละเอียด</Label>
            <Textarea name="description" rows={3} defaultValue={existing?.description ?? ""} />
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}

          <SheetFooter className="flex-row gap-2 px-0">
            {existing && (
              <Button type="button" variant="outline" disabled={isPending} onClick={handleDelete}>
                ลบ
              </Button>
            )}
            <Button type="submit" disabled={isPending} className="flex-1">
              บันทึก
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
