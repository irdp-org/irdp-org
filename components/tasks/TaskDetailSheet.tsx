"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BookPlus, ExternalLink, FolderOpen, Paperclip, Pencil, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { TASK_STATUS, priorityOf, statusBadge, statusLabel, type TaskFile, type TaskRow, type TaskUpdate } from "@/lib/tasks";
import {
  getTaskDetail,
  setTaskStatus,
  addTaskComment,
  attachTaskFiles,
  deleteTask,
  takeItRequest,
  saveItResult,
} from "@/app/(app)/tasks/actions";
import { prepareFiles } from "./TaskFormSheet";
import { fmtDue, type TasksMe } from "./TasksClient";
import type { TaskStatusT } from "@/lib/database.types";

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });

export function TaskDetailSheet({
  task,
  open,
  onOpenChange,
  me,
  isItTeam,
  isAdmin,
  today,
  onEdit,
}: {
  task: TaskRow;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  me: TasksMe;
  isItTeam: boolean;
  isAdmin: boolean;
  today: string;
  onEdit: () => void;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<TaskFile[] | null>(null);
  const [updates, setUpdates] = useState<TaskUpdate[]>([]);
  const [comment, setComment] = useState("");
  const [result, setResult] = useState(task.result_note ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [reloadKey, setReloadKey] = useState(0);

  const isIt = task.kind === "it_request";
  const involved = task.created_by === me.id || task.assignee_id === me.id;
  const canChangeStatus = involved || isAdmin || (isIt && isItTeam);
  const canEditTask = task.created_by === me.id || isAdmin;
  const overdue = !!task.due_date && task.due_date < today && ["todo", "in_progress", "waiting"].includes(task.status);

  useEffect(() => {
    let cancelled = false;
    getTaskDetail(task.id).then((res) => {
      if (cancelled || "error" in res) return;
      setFiles(res.files);
      setUpdates(res.updates);
    });
    return () => {
      cancelled = true;
    };
  }, [task.id, reloadKey]);

  function run(fn: () => Promise<{ error?: string } | { ok: boolean }>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      after?.();
      setReloadKey((k) => k + 1);
      router.refresh();
    });
  }

  async function handleAttach() {
    const prepared = await prepareFiles(fileRef.current?.files ?? null);
    if (prepared.error) {
      setError(prepared.error);
      return;
    }
    if (prepared.files.length === 0) return;
    const fd = new FormData();
    prepared.files.forEach((f) => fd.append("files", f));
    run(() => attachTaskFiles(task.id, fd), () => {
      if (fileRef.current) fileRef.current.value = "";
    });
  }

  const pr = priorityOf(task.priority);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[92vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle className="pr-6 text-left">{task.title}</SheetTitle>
        </SheetHeader>
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 pb-8">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className={cn("rounded-full px-2 py-0.5 font-medium", statusBadge(task.status))}>{statusLabel(task.status, task.kind)}</span>
            <span className={cn("rounded-full px-2 py-0.5 font-medium", pr.badge)}>{isIt ? "เร่งด่วน" : "ความสำคัญ"}: {pr.label}</span>
            {task.plan_name && <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700">{task.plan_name}</span>}
            {task.it_category && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">{task.it_category}</span>}
          </div>

          <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{isIt ? "ผู้แจ้ง" : "ผู้มอบหมาย"}</dt>
            <dd>{task.creator_name}{task.department_name ? ` · ${task.department_name}` : ""}</dd>
            <dt className="text-muted-foreground">{isIt ? "ผู้รับเรื่อง" : "ผู้รับงาน"}</dt>
            <dd>{task.assignee_name ?? "ยังไม่มี"}</dd>
            {task.location && (<><dt className="text-muted-foreground">สถานที่</dt><dd>{task.location}</dd></>)}
            {task.due_date && (<><dt className="text-muted-foreground">กำหนดส่ง</dt><dd className={cn(overdue && "font-medium text-red-600")}>{fmtDue(task.due_date)}{overdue ? " (เกินกำหนด)" : ""}</dd></>)}
            <dt className="text-muted-foreground">สร้างเมื่อ</dt>
            <dd>{fmtDateTime(task.created_at)}</dd>
            {task.completed_at && (<><dt className="text-muted-foreground">เสร็จเมื่อ</dt><dd>{fmtDateTime(task.completed_at)}</dd></>)}
          </dl>

          {task.detail && <p className="whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 text-sm">{task.detail}</p>}

          {/* IT actions */}
          {isIt && isItTeam && !task.assignee_id && task.status === "todo" && (
            <Button disabled={isPending} onClick={() => run(() => takeItRequest(task.id))}>รับเรื่องนี้</Button>
          )}

          {canChangeStatus && (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">เปลี่ยนสถานะ</p>
              <div className="flex flex-wrap gap-1.5">
                {TASK_STATUS.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    disabled={isPending || s.value === task.status}
                    onClick={() => run(() => setTaskStatus(task.id, s.value as TaskStatusT))}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs",
                      s.value === task.status ? cn(s.badge, "border-transparent font-medium") : "border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {isIt ? s.itLabel : s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isIt && (isItTeam || isAdmin) && (
            <div className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
              <p className="text-sm font-medium">รายงานผล / วิธีแก้</p>
              <Textarea value={result} onChange={(e) => setResult(e.target.value)} rows={3} placeholder="สาเหตุ และวิธีที่แก้ไข" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={isPending} onClick={() => run(() => saveItResult(task.id, result, false))}>บันทึกผล</Button>
                <Button size="sm" disabled={isPending} onClick={() => run(() => saveItResult(task.id, result, true))}>บันทึกและปิดงาน</Button>
                {task.status === "done" && (
                  <Link href={`/knowledge?new=1&fromTask=${task.id}`} className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white">
                    <BookPlus className="h-3.5 w-3.5" /> บันทึกเป็นความรู้
                  </Link>
                )}
              </div>
            </div>
          )}
          {isIt && !isItTeam && !isAdmin && task.result_note && (
            <div className="rounded-xl bg-green-50 px-3 py-2 text-sm">
              <p className="text-xs font-medium text-green-800">ผลการดำเนินการจาก IT</p>
              <p className="whitespace-pre-wrap">{task.result_note}</p>
            </div>
          )}

          {/* Files */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1 text-sm font-medium"><Paperclip className="h-4 w-4" /> ไฟล์แนบ</p>
              {task.drive_folder_id && (
                <a href={`https://drive.google.com/drive/folders/${task.drive_folder_id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary">
                  <FolderOpen className="h-3.5 w-3.5" /> เปิดโฟลเดอร์ Drive
                </a>
              )}
            </div>
            {files === null ? (
              <p className="text-xs text-muted-foreground">กำลังโหลด…</p>
            ) : files.length === 0 ? (
              <p className="text-xs text-muted-foreground">ยังไม่มีไฟล์</p>
            ) : (
              files.map((f) => (
                <a key={f.id} href={f.web_view_link} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-sm hover:bg-primary/5">
                  <span className="truncate">{f.name}</span>
                  <span className="ml-2 flex shrink-0 items-center gap-1 text-xs text-muted-foreground">{f.uploader_name} <ExternalLink className="h-3.5 w-3.5" /></span>
                </a>
              ))
            )}
            <div className="flex items-center gap-2">
              <input ref={fileRef} type="file" multiple className="min-w-0 flex-1 text-xs" />
              <Button size="sm" variant="outline" disabled={isPending} onClick={handleAttach}>แนบ</Button>
            </div>
          </div>

          {/* Timeline */}
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">ความเคลื่อนไหว</p>
            <ol className="flex flex-col gap-2 border-l border-border pl-3">
              {updates.map((u) => (
                <li key={u.id} className="text-sm">
                  <p className="text-xs text-muted-foreground">
                    {fmtDateTime(u.created_at)} · {u.actor_name}
                    {u.to_status && u.from_status !== u.to_status && <> · <span className="font-medium text-foreground">{statusLabel(u.to_status, task.kind)}</span></>}
                  </p>
                  {u.body && <p className="whitespace-pre-wrap">{u.body}</p>}
                </li>
              ))}
            </ol>
            <div className="flex gap-2">
              <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="พิมพ์ความคิดเห็น / อัปเดตความคืบหน้า" className="flex-1" />
              <Button size="icon" disabled={isPending || !comment.trim()} aria-label="ส่ง" onClick={() => run(() => addTaskComment(task.id, comment), () => setComment(""))}>
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}

          {canEditTask && (
            <div className="flex items-center gap-3 border-t border-border pt-3">
              <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" /> แก้ไข</Button>
              {confirmDelete ? (
                <>
                  <button disabled={isPending} onClick={() => run(() => deleteTask(task.id), () => onOpenChange(false))} className="text-xs text-red-600">ยืนยันลบ</button>
                  <button onClick={() => setConfirmDelete(false)} className="text-xs text-gray-400">ยกเลิก</button>
                </>
              ) : (
                <button onClick={() => setConfirmDelete(true)} className="text-xs text-gray-400">ลบ</button>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
