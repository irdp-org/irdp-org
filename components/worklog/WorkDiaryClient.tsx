"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatThaiDate, bkkDateKey } from "@/lib/format-th";
import { TimeInput } from "@/components/ui/time-input";
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  FileText,
  CheckCircle2,
  MessageSquare,
  Clock,
} from "lucide-react";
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createWorkLog, updateWorkLog, deleteWorkLog, acknowledgeDay } from "@/app/(app)/worklog/actions";
import { removeFile } from "@/app/(app)/files/actions";
import { FileUploader } from "@/components/files/FileUploader";
import { AttachmentList } from "@/components/files/AttachmentList";
import type { AttachmentDto } from "@/lib/attachments-shared";
import { LEAVE_STATUS_LABELS_TH } from "@/lib/leave";
import type { RequestStatusT } from "@/lib/database.types";

const PENDING_STATUS_BADGE: Partial<Record<RequestStatusT, string>> = {
  draft: "bg-muted text-muted-foreground",
  submitted: "bg-warning/15 text-warning",
  returned: "bg-danger/10 text-danger",
  rejected: "bg-danger/10 text-danger",
};

export type DiaryEntry = {
  id: string;
  kind: "worklog" | "field" | "leave" | "task" | "it" | "activity" | "booking";
  typeLabel: string;
  timeLabel: string | null;
  /** HH:mm used only to order the entries inside a day. */
  sortKey?: string | null;
  /** Check-in proof line, e.g. "เช็คอิน 10:00 น. · เช็คเอ้าท์ 17:02 น." */
  evidence?: string | null;
  /** Raw HH:mm for the edit form (worklog entries only). */
  startTime?: string | null;
  endTime?: string | null;
  /** end time was filled by the nightly auto check-out, not by the person. */
  endAuto?: boolean;
  detail: string | null;
  projectName: string | null;
  /** The single file of entries saved before 0078 (kept as a plain link). */
  attachmentUrl: string | null;
  /** Files attached through the attachments register (any number, any type). */
  attachments?: AttachmentDto[];
  status: string | null;
  editable: boolean;
};

type EditingEntry = {
  id: string;
  work_date: string;
  start_time: string | null;
  end_time: string | null;
  tasks: string | null;
  projectName: string | null;
  attachments: AttachmentDto[];
};

export type DiaryDay = {
  date: string;
  isWeekend: boolean;
  holidayName: string | null;
  entries: DiaryEntry[];
  ack: { comment: string | null; acknowledgedByName: string; acknowledgedAt: string } | null;
};

const KIND_BADGE: Record<DiaryEntry["kind"], string> = {
  worklog: "bg-primary/10 text-primary",
  field: "bg-accent/20 text-accent-foreground",
  leave: "bg-warning/15 text-warning",
  task: "bg-success/15 text-success",
  it: "bg-danger/10 text-danger",
  activity: "bg-primary/10 text-primary",
  booking: "bg-muted text-muted-foreground",
};

export type DiarySummary = {
  officeDays: number;
  leaveDays: number;
  offsite: number;
  wfh: number;
  activities: number;
  tasksDone: number;
};

const todayStr = () => bkkDateKey(new Date());
const nowHHMM = () => new Date().toTimeString().slice(0, 5);

function WorkLogForm({
  existing,
  onDone,
}: {
  existing: EditingEntry | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [files, setFiles] = useState<AttachmentDto[]>(existing?.attachments ?? []);
  const [isPending, startTransition] = useTransition();

  async function removeExisting(id: string) {
    const res = await removeFile(id);
    if (res.error) {
      setError(res.error);
      return;
    }
    setFiles((list) => list.filter((f) => f.id !== id));
    router.refresh();
  }

  return (
    <form
      className="flex flex-col gap-3"
      action={(formData) => {
        setError(null);
        startTransition(async () => {
          const res = existing ? await updateWorkLog(existing.id, formData) : await createWorkLog(formData);
          if ("error" in res) {
            setError(res.error ?? "บันทึกไม่สำเร็จ");
            return;
          }
          if (res.warning) window.alert(res.warning);
          router.refresh();
          onDone();
        });
      }}
    >
      <div className="grid grid-cols-3 gap-2">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">วันที่</label>
          <input
            type="date"
            name="workDate"
            defaultValue={existing?.work_date ?? todayStr()}
            max={todayStr()}
            required
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">เริ่มงาน</label>
          <TimeInput
            name="startTime"
            defaultValue={existing?.start_time?.slice(0, 5) ?? nowHHMM()}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">สิ้นสุดงาน</label>
          <TimeInput
            name="endTime"
            defaultValue={existing?.end_time?.slice(0, 5) ?? ""}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground -mt-1">บันทึกย้อนหลังได้ ไม่ต้องรออนุมัติ — วันเดียวกันเท่านั้น (ไม่บันทึกข้ามวัน)</p>

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-muted-foreground">งานที่ทำ</label>
        <textarea
          name="tasks"
          rows={3}
          defaultValue={existing?.tasks ?? ""}
          placeholder="สรุปงานที่ทำ เช่น ประชุมทีม, ทำเอกสาร..."
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-muted-foreground">โครงการ</label>
        <input
          name="projectName"
          list="project-list"
          defaultValue={existing?.projectName ?? ""}
          placeholder="พิมพ์หรือเลือกโครงการที่เคยบันทึกไว้"
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground">ไฟล์แนบ / รูปภาพ</label>
        {files.length > 0 && <AttachmentList items={files} onRemove={removeExisting} compact />}
        {/* Editing: each file attaches to the entry as soon as it finishes. New entry: on save. */}
        <FileUploader
          module="worklog"
          recordId={existing?.id ?? null}
          onBusyChange={setUploading}
          onUploaded={(a) => setFiles((list) => [...list, a])}
        />
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}

      <Button type="submit" disabled={isPending || uploading}>
        {isPending ? "กำลังบันทึก..." : uploading ? "รออัปโหลดไฟล์ให้เสร็จ..." : "บันทึก"}
      </Button>
    </form>
  );
}

function AckBox({
  date,
  employeeId,
  ack,
  canAcknowledge,
}: {
  date: string;
  employeeId: string;
  ack: DiaryDay["ack"];
  canAcknowledge: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState(ack?.comment ?? "");
  const [isPending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      await acknowledgeDay(employeeId, date, comment);
      setEditing(false);
      router.refresh();
    });
  }

  if (!canAcknowledge && !ack) return null;

  return (
    <div className="rounded-lg bg-primary/5 border border-primary/10 px-3 py-2 text-xs min-w-[180px]">
      {ack && !editing && (
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <span className="flex items-center gap-1 font-medium text-primary">
              <CheckCircle2 className="h-3.5 w-3.5" /> รับทราบโดย {ack.acknowledgedByName}
            </span>
            {ack.comment && <span className="text-foreground">{ack.comment}</span>}
          </div>
          {canAcknowledge && (
            <button type="button" onClick={() => setEditing(true)} className="text-muted-foreground hover:text-primary shrink-0">
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      {canAcknowledge && (!ack || editing) && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1 text-muted-foreground">
            <MessageSquare className="h-3.5 w-3.5" /> รับทราบ / คอมเมนต์วันนี้
          </div>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="เพิ่มคอมเมนต์ (ไม่บังคับ)"
            className="rounded-md border border-input bg-background px-2 py-1.5 text-xs"
          />
          <div className="flex gap-1.5">
            <Button size="sm" className="h-7 text-xs" disabled={isPending} onClick={save}>
              {isPending ? "กำลังบันทึก..." : "รับทราบ"}
            </Button>
            {editing && (
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(false)}>
                ยกเลิก
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkDiaryClient({
  month,
  viewingId,
  viewingName,
  viewingSelf,
  employees,
  days,
  totalWorkedHours,
  totalOtHours,
  summary,
  canAcknowledge,
}: {
  month: string;
  viewingId: string;
  viewingName: string;
  viewingSelf: boolean;
  employees: { id: string; full_name: string }[];
  days: DiaryDay[];
  totalWorkedHours: number;
  totalOtHours: number;
  summary: DiarySummary;
  canAcknowledge: boolean;
}) {
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<EditingEntry | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const projectNames = [...new Set(days.flatMap((d) => d.entries.map((e) => e.projectName).filter(Boolean)))] as string[];

  function handleDelete(id: string) {
    startTransition(async () => {
      await deleteWorkLog(id);
      setConfirmId(null);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <datalist id="project-list">
        {projectNames.sort((a, b) => a.localeCompare(b, "th")).map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>

      {/* Filters */}
      <form method="GET" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface px-4 py-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-muted-foreground">เดือน</label>
          <input type="month" name="month" defaultValue={month} className="rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </div>
        {employees.length > 0 && (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-muted-foreground">พนักงาน</label>
            <select name="emp" defaultValue={viewingId} className="rounded-md border border-input bg-background px-3 py-2 text-sm">
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.full_name}</option>
              ))}
            </select>
          </div>
        )}
        <Button type="submit" className="gap-2">
          <Search className="h-4 w-4" /> ดูบันทึก
        </Button>
      </form>

      {/* Monthly summary */}
      <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary" />
          <span className="text-muted-foreground">{viewingName ? `${viewingName} — ` : ""}ชั่วโมงทำงานที่บันทึก</span>
          <span className="font-semibold text-foreground">{totalWorkedHours} ชม.</span>
        </div>
        {[
          ["เข้าทำงาน", summary.officeDays, "วัน"],
          ["ลา", summary.leaveDays, "วัน"],
          ["นอกสถานที่", summary.offsite, "ครั้ง"],
          ["WFH", summary.wfh, "ครั้ง"],
          ["อบรม/กิจกรรม", summary.activities, "ครั้ง"],
          ["งานที่เสร็จ", summary.tasksDone, "งาน"],
        ]
          .filter(([, n]) => Number(n) > 0)
          .map(([label, n, unit]) => (
            <div key={label as string} className="text-muted-foreground">
              {label}: <span className="font-semibold text-foreground">{n} {unit}</span>
            </div>
          ))}
        {totalOtHours > 0 && (
          <div className="text-muted-foreground">
            นอกเวลา: <span className="font-semibold text-foreground">{totalOtHours} ชม.</span>
          </div>
        )}
      </div>

      {viewingSelf && (
        <Button
          type="button"
          className="self-start gap-2"
          onClick={() => {
            setEditing(null);
            setSheetOpen(true);
          }}
        >
          <Plus className="h-4 w-4" /> ลงบันทึกเวลางาน
        </Button>
      )}

      {/* Diary — table view */}
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-surface text-xs text-muted-foreground">
            <tr>
              <th className="whitespace-nowrap px-3 py-2 font-medium">วันที่</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">ประเภท</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">เวลา</th>
              <th className="px-3 py-2 font-medium">รายละเอียด / โครงการ</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">รับทราบ</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">จัดการ</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const empty = d.entries.length === 0;
              const faded = empty && (d.isWeekend || !!d.holidayName);
              const dateLabel = (
                <>
                  {formatThaiDate(new Date(`${d.date}T00:00:00`))}
                  <span className="block font-normal text-muted-foreground">
                    {formatThaiDate(new Date(`${d.date}T00:00:00`), { weekday: "long" })}
                  </span>
                  {d.holidayName && (
                    <Badge variant="outline" className="mt-1 text-[10px]">{d.holidayName}</Badge>
                  )}
                </>
              );
              const rowSpan = Math.max(d.entries.length, 1);

              if (empty) {
                return (
                  <tr key={d.date} className={`border-t border-border align-top ${faded ? "opacity-50" : ""}`}>
                    <td className="whitespace-nowrap px-3 py-2 font-semibold text-foreground">{dateLabel}</td>
                    <td colSpan={3} className="px-3 py-2 text-xs text-muted-foreground">
                      {d.holidayName ? "วันหยุด" : d.isWeekend ? "วันหยุดสุดสัปดาห์" : "ยังไม่มีบันทึก"}
                    </td>
                    <td className="px-3 py-2">
                      <AckBox date={d.date} employeeId={viewingId} ack={d.ack} canAcknowledge={canAcknowledge} />
                    </td>
                    <td className="px-3 py-2" />
                  </tr>
                );
              }

              return d.entries.map((e, i) => (
                <tr key={e.id} className="border-t border-border align-top">
                  {i === 0 && (
                    <td rowSpan={rowSpan} className="whitespace-nowrap px-3 py-2 font-semibold text-foreground">
                      {dateLabel}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-2">
                    <div className="flex flex-col items-start gap-1">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${KIND_BADGE[e.kind]}`}>{e.typeLabel}</span>
                      {e.status && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PENDING_STATUS_BADGE[e.status as RequestStatusT] ?? "bg-muted text-muted-foreground"}`}>
                          {LEAVE_STATUS_LABELS_TH[e.status as RequestStatusT] ?? e.status}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-foreground">
                    {e.timeLabel ?? "-"}
                    {e.endAuto && <span className="ml-1 text-xs text-warning">(ระบบเช็คเอ้าท์อัตโนมัติ)</span>}
                  </td>
                  <td className="px-3 py-2">
                    {e.projectName && <p className="text-xs text-primary">โครงการ: {e.projectName}</p>}
                    {e.detail && <p className="text-foreground">{e.detail}</p>}
                    {e.evidence && <p className="text-xs text-muted-foreground">{e.evidence}</p>}
                    {e.attachmentUrl && (
                      <a href={e.attachmentUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-primary hover:underline w-fit">
                        <FileText className="h-3 w-3" /> เปิดไฟล์แนบ
                      </a>
                    )}
                    {e.attachments && e.attachments.length > 0 && (
                      <div className="mt-1 max-w-md">
                        <AttachmentList items={e.attachments} compact />
                      </div>
                    )}
                    {!e.projectName && !e.detail && !e.attachmentUrl && !e.attachments?.length && !e.evidence && "-"}
                  </td>
                  {i === 0 && (
                    <td rowSpan={rowSpan} className="px-3 py-2">
                      <AckBox date={d.date} employeeId={viewingId} ack={d.ack} canAcknowledge={canAcknowledge} />
                    </td>
                  )}
                  <td className="px-3 py-2">
                    {e.editable && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing({
                              id: e.id,
                              work_date: d.date,
                              start_time: e.startTime ?? null,
                              end_time: e.endTime ?? null,
                              tasks: e.detail,
                              projectName: e.projectName,
                              attachments: e.attachments ?? [],
                            });
                            setSheetOpen(true);
                          }}
                          className="rounded p-1 text-muted-foreground hover:text-primary"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <AlertDialog open={confirmId === e.id} onOpenChange={(o) => !o && setConfirmId(null)}>
                          <AlertDialogTrigger asChild>
                            <button type="button" onClick={() => setConfirmId(e.id)} className="rounded p-1 text-muted-foreground hover:text-danger">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>ลบบันทึกนี้?</AlertDialogTitle>
                              <AlertDialogDescription>ไม่สามารถกู้คืนได้หลังลบ</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>ปิด</AlertDialogCancel>
                              <AlertDialogAction onClick={() => handleDelete(e.id)}>ลบ</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    )}
                  </td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>

      <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "แก้ไขบันทึกเวลาทำงาน" : "ลงบันทึกเวลางาน"}</DialogTitle>
          </DialogHeader>
          <WorkLogForm key={editing?.id ?? "new"} existing={editing} onDone={() => setSheetOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
