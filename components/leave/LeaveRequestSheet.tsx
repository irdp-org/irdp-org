"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { differenceInCalendarDays } from "date-fns";
import { AlertTriangle } from "lucide-react";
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
import { FormTimeInput } from "@/components/ui/form-time-input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  leaveRequestSchema,
  earliestLeaveDate,
  LEAVE_BACKDATE_DAYS,
  LEAVE_LABELS_TH,
  WORK_START,
  WORK_END,
  type LeaveRequestInput,
} from "@/lib/leave";
import {
  previewLeaveHours,
  createLeaveRequest,
  updateLeaveRequest,
  adminUpdateLeaveRequest,
} from "@/app/(app)/leave/actions";
import { bkkDateKey, formatThaiDateTime } from "@/lib/format-th";

const MAX_CERT_FILE_BYTES = 10 * 1024 * 1024;

type ExistingRequest = {
  id: string;
  leave_code: LeaveRequestInput["leaveCode"];
  reason: string | null;
  returnNote?: string | null;
  /** Bangkok-local yyyy-MM-dd / HH:mm of the saved request, to prefill the form. */
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  /** "submitted" = already sent for approval: edits keep it submitted. In admin
   * mode this is the request's real status (approved, rejected, …). */
  status: "draft" | "submitted" | "returned" | "approved" | "rejected";
  /** Signed link to the current attachment, if any. */
  certUrl?: string | null;
};

/** Admin/HR correcting somebody else's request (the pen icon). Status never
 * changes, a reason for the change is required, and the result is announced. */
export type AdminEditInfo = {
  employeeId: string;
  employeeName: string;
  /** Hours currently stored on the request, to show the balance before → after. */
  hours: number;
  approvedBy?: string | null;
  approvedAt?: string | null;
  exportedAt?: string | null;
};

const STATUS_NOTE: Record<ExistingRequest["status"], string> = {
  draft: "ฉบับร่าง",
  submitted: "รออนุมัติ",
  returned: "ตีกลับให้แก้ไข",
  approved: "อนุมัติแล้ว",
  rejected: "ไม่อนุมัติ",
};

export function LeaveRequestSheet({
  open,
  onOpenChange,
  existing,
  admin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing?: ExistingRequest | null;
  admin?: AdminEditInfo;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isPending, startTransition] = useTransition();
  const [preview, setPreview] = useState<{ hours: number; available?: number } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [removeCert, setRemoveCert] = useState(false);
  const [editNote, setEditNote] = useState("");
  const [notifyPeople, setNotifyPeople] = useState(true);

  const form = useForm<LeaveRequestInput>({
    resolver: zodResolver(leaveRequestSchema),
    defaultValues: {
      leaveCode: existing?.leave_code ?? "vacation",
      startDate: existing?.startDate ?? "",
      endDate: existing?.endDate ?? "",
      startTime: existing?.startTime ?? WORK_START,
      endTime: existing?.endTime ?? WORK_END,
      reason: existing?.reason ?? "",
    },
  });

  const leaveCode = form.watch("leaveCode");
  const startDate = form.watch("startDate");
  const endDate = form.watch("endDate");
  const startTime = form.watch("startTime");
  const endTime = form.watch("endTime");

  // Keep endDate from drifting before startDate when the user edits dates
  // out of order (multi-day ranges are now the norm, not a special mode).
  useEffect(() => {
    if (startDate && endDate && endDate < startDate) {
      form.setValue("endDate", startDate);
    }
  }, [startDate, endDate, form]);

  useEffect(() => {
    if (!startDate || !endDate || !leaveCode || !startTime || !endTime) {
      setPreview(null);
      return;
    }
    const handle = setTimeout(() => {
      previewLeaveHours({ leaveCode, startDate, endDate, startTime, endTime }, admin?.employeeId).then((res) => {
        if ("error" in res && res.error) return;
        setPreview({ hours: res.hours, available: res.balance?.available_hours });
      });
    }, 350);
    return () => clearTimeout(handle);
  }, [leaveCode, startDate, endDate, startTime, endTime, admin?.employeeId]);

  // Leave can be filed after the fact (up to LEAVE_BACKDATE_DAYS back). A saved
  // request that starts even earlier can still be edited — the server only
  // rejects *moving* the start earlier than the limit. Admin/HR have no limit.
  const todayKey = bkkDateKey(new Date());
  const earliest = earliestLeaveDate(todayKey);
  const minDate = admin ? undefined : existing && existing.startDate < earliest ? existing.startDate : earliest;

  // Balance before → after an admin edit of an approved request: the stored hours
  // are already deducted from the current balance, so add them back when the new
  // dates land in the same year and bucket as the old ones.
  const isApprovedEdit = !!admin && existing?.status === "approved";
  const sameBucket =
    !!existing && existing.leave_code === leaveCode && existing.startDate.slice(0, 4) === startDate.slice(0, 4);
  const balanceAfter =
    isApprovedEdit && preview?.available !== undefined && admin
      ? preview.available + (sameBucket ? admin.hours : 0) - preview.hours
      : null;

  const showCertHint =
    leaveCode === "sick" &&
    startDate &&
    endDate &&
    differenceInCalendarDays(new Date(endDate), new Date(startDate)) + 1 >= 3;

  function submitForm(submit: boolean) {
    form.handleSubmit((values) => {
      setFormError(null);
      if (admin && editNote.trim().length < 3) {
        setFormError("กรุณาระบุเหตุผลที่แก้ไข (บันทึกไว้ในประวัติของใบลา)");
        return;
      }
      const formData = new FormData();
      formData.set("leaveCode", values.leaveCode);
      formData.set("startDate", values.startDate);
      formData.set("endDate", values.endDate);
      formData.set("startTime", values.startTime);
      formData.set("endTime", values.endTime);
      formData.set("reason", values.reason ?? "");
      formData.set("submit", String(submit));
      if (admin) {
        formData.set("editNote", editNote.trim());
        formData.set("notify", String(notifyPeople));
      }
      if (removeCert) formData.set("removeCert", "true");
      const file = fileInputRef.current?.files?.[0];
      if (file) {
        // Matches leave-certs' bucket file_size_limit (10MB, 0002_storage.sql).
        // Catching this client-side gives a clear Thai message instead of a
        // generic network failure from the Server Action body-size limit.
        if (file.size > MAX_CERT_FILE_BYTES) {
          setFormError("ไฟล์แนบใหญ่เกินไป (จำกัด 10MB) กรุณาเลือกไฟล์ที่เล็กลง");
          return;
        }
        formData.set("certFile", file);
      }

      startTransition(async () => {
        const action =
          existing && admin
            ? adminUpdateLeaveRequest.bind(null, existing.id)
            : existing
              ? updateLeaveRequest.bind(null, existing.id)
              : createLeaveRequest;
        const res = await action(formData);
        if (res && "error" in res && res.error) {
          setFormError(res.error);
          return;
        }
        if (res && "warning" in res && res.warning) window.alert(res.warning);
        onOpenChange(false);
        form.reset();
        router.refresh();
      });
    })();
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>
            {admin ? `แก้ไขใบลา · ${admin.employeeName}` : existing ? "แก้ไขคำขอลา" : "ยื่นคำขอลา"}
          </SheetTitle>
          {admin && existing && (
            <p className="text-xs text-muted-foreground">
              สถานะ: {STATUS_NOTE[existing.status]} — การแก้ไขไม่เปลี่ยนสถานะและไม่ต้องอนุมัติใหม่
            </p>
          )}
          {!admin && existing?.status === "submitted" && (
            <p className="text-xs text-muted-foreground">คำขอนี้ส่งให้หัวหน้าแล้วและยังไม่อนุมัติ แก้ไขได้จนกว่าจะอนุมัติ</p>
          )}
        </SheetHeader>

        <div className="flex flex-col gap-4 px-4 pb-4">
          {isApprovedEdit && admin && (
            <div className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>
                อนุมัติแล้ว
                {admin.approvedBy ? ` โดย ${admin.approvedBy}` : ""}
                {admin.approvedAt ? ` เมื่อ ${formatThaiDateTime(admin.approvedAt)}` : ""}
                {admin.exportedAt
                  ? ` · ส่งออกให้การเงินไปแล้วเมื่อ ${formatThaiDateTime(admin.exportedAt)} — การแก้ไขนี้จะไม่แก้ข้อมูลที่ส่งออกไปแล้ว ต้องแจ้งฝ่ายการเงินเอง`
                  : ""}
              </span>
            </div>
          )}
          {existing?.returnNote && (
            <div className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>
                <span className="font-medium">หัวหน้าฝ่ายตีกลับพร้อมหมายเหตุ:</span> {existing.returnNote}
              </span>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label>ประเภทการลา</Label>
            <Select
              value={leaveCode}
              onValueChange={(v) => form.setValue("leaveCode", v as LeaveRequestInput["leaveCode"])}
            >
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(LEAVE_LABELS_TH).map(([code, label]) => (
                  <SelectItem key={code} value={code}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {leaveCode === "unpaid" && (
              <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted-foreground">
                ลาไม่รับเงินเดือน: ไม่หักวันลาคงเหลือ แต่จะไม่ได้รับเงินเดือนในช่วงที่ลา (HR ใช้ข้อมูลนี้คำนวณเงินเดือน) · ต้องระบุเหตุผล
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>วันที่เริ่ม</Label>
              <Input type="date" min={minDate} {...form.register("startDate")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>วันที่สิ้นสุด</Label>
              <Input type="date" min={startDate || minDate} {...form.register("endDate")} />
            </div>
          </div>
          {form.formState.errors.endDate && (
            <p className="text-sm text-danger">{form.formState.errors.endDate.message}</p>
          )}
          {!admin && startDate && startDate < todayKey && (
            <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
              เป็นการลาย้อนหลัง — หัวหน้าฝ่ายจะเห็นว่าเป็นคำขอย้อนหลังตอนพิจารณา (ย้อนหลังได้ไม่เกิน {LEAVE_BACKDATE_DAYS} วัน)
            </p>
          )}

          {/* Quick presets — only useful for single-day leave */}
          {startDate && startDate === endDate && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground active:bg-border"
                onClick={() => { form.setValue("startTime", "08:30"); form.setValue("endTime", "17:00"); }}
              >เต็มวัน</button>
              <button
                type="button"
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground active:bg-border"
                onClick={() => { form.setValue("startTime", "08:30"); form.setValue("endTime", "12:00"); }}
              >ครึ่งวันเช้า</button>
              <button
                type="button"
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground active:bg-border"
                onClick={() => { form.setValue("startTime", "13:00"); form.setValue("endTime", "17:00"); }}
              >ครึ่งวันบ่าย</button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>เวลาเริ่ม{startDate !== endDate && startDate && endDate ? " (วันแรก)" : ""}</Label>
              <FormTimeInput control={form.control} name="startTime" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>เวลาสิ้นสุด{startDate !== endDate && startDate && endDate ? " (วันสุดท้าย)" : ""}</Label>
              <FormTimeInput control={form.control} name="endTime" />
            </div>
          </div>
          {startDate && endDate && startDate !== endDate && (
            <p className="text-xs text-muted-foreground">
              วันระหว่างกลางถือเป็นลาเต็มวันอัตโนมัติ (7.5 ชม./วัน)
            </p>
          )}
          {(form.formState.errors.startTime || form.formState.errors.endTime) && (
            <p className="text-sm text-danger">
              {form.formState.errors.startTime?.message ?? form.formState.errors.endTime?.message}
            </p>
          )}

          {preview && (
            <div className="rounded-xl bg-surface px-3 py-2 text-sm">
              <span className="text-foreground">
                คิดเป็น {preview.hours} ชั่วโมง
                {admin && admin.hours !== preview.hours ? ` (เดิม ${admin.hours})` : ""}
              </span>
              {preview.available !== undefined && (
                <span className="text-muted-foreground">
                  {" "}
                  {balanceAfter !== null
                    ? `— คงเหลือตอนนี้ ${(preview.available / 7.5).toFixed(2)} วัน → หลังแก้ไข ${(balanceAfter / 7.5).toFixed(2)} วัน`
                    : `— คงเหลือ${admin ? " (ยังไม่รวมใบนี้)" : "ก่อนยื่น"} ${(preview.available / 7.5).toFixed(2)} วัน`}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label>เหตุผล{leaveCode === "unpaid" ? " *" : ""}</Label>
            <Textarea rows={3} {...form.register("reason")} />
            {form.formState.errors.reason && (
              <p className="text-sm text-danger">{form.formState.errors.reason.message}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>แนบไฟล์ (ใบรับรองแพทย์ ฯลฯ)</Label>
            {existing?.certUrl && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <a href={existing.certUrl} target="_blank" rel="noreferrer" className={removeCert ? "text-muted-foreground line-through" : "text-primary hover:underline"}>
                  เปิดไฟล์ที่แนบไว้
                </a>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={removeCert} onChange={(e) => setRemoveCert(e.target.checked)} /> ลบไฟล์เดิม
                </label>
              </div>
            )}
            {existing?.certUrl && <p className="text-xs text-muted-foreground">เลือกไฟล์ใหม่ด้านล่างเพื่อแทนที่ไฟล์เดิม</p>}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              className="text-sm"
            />
            {showCertHint && (
              <p className="flex items-center gap-1.5 text-xs text-warning">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ลาป่วยตั้งแต่ 3 วันขึ้นไป ควรแนบใบรับรองแพทย์
              </p>
            )}
          </div>

          {admin && (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface px-3 py-3">
              <div className="flex flex-col gap-1.5">
                <Label>เหตุผลที่แก้ไข (จำเป็น — บันทึกไว้ในประวัติของใบลา)</Label>
                <Textarea
                  rows={2}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="เช่น พนักงานแจ้งวันลาผิด ที่ถูกต้องคือ 14 ธ.ค."
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="checkbox" checked={notifyPeople} onChange={(e) => setNotifyPeople(e.target.checked)} />
                แจ้งพนักงานและหัวหน้าฝ่ายว่ามีการแก้ไข
              </label>
            </div>
          )}

          {formError && <p className="text-sm text-danger">{formError}</p>}
        </div>

        <SheetFooter className="flex-row gap-2">
          {admin ? (
            <>
              <Button type="button" variant="outline" disabled={isPending} className="flex-1" onClick={() => onOpenChange(false)}>
                ยกเลิก
              </Button>
              <Button type="button" disabled={isPending} className="flex-1" onClick={() => submitForm(true)}>
                {isPending ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}
              </Button>
            </>
          ) : existing?.status === "submitted" ? (
            <Button type="button" disabled={isPending} className="flex-1" onClick={() => submitForm(true)}>
              {isPending ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isPending}
                className="flex-1"
                onClick={() => submitForm(false)}
              >
                บันทึกฉบับร่าง
              </Button>
              <Button type="button" disabled={isPending} className="flex-1" onClick={() => submitForm(true)}>
                {existing?.status === "returned" ? "ยื่นขออีกครั้ง" : "ยื่นขอ"}
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
