"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { compressImage } from "@/lib/image-compress";
import { IT_CATEGORIES, TASK_PRIORITY, type TaskRow } from "@/lib/tasks";
import { createTask, updateTask, createItRequest } from "@/app/(app)/tasks/actions";
import type { EmployeeOpt, TasksMe } from "./TasksClient";

const MAX_TOTAL = 4 * 1024 * 1024; // Vercel request-body cap (~4.5MB)

const selectCls = "h-9 rounded-md border border-input bg-background px-2 text-sm";

/** Images are shrunk on the phone before upload; everything is then checked
 * against the request-size cap so a big attachment fails with a clear message
 * instead of a blank platform error. */
export async function prepareFiles(input: FileList | null): Promise<{ files: File[]; error?: string }> {
  const files = await Promise.all([...(input ?? [])].map((f) => compressImage(f)));
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_TOTAL) {
    return { files: [], error: `ไฟล์รวมใหญ่เกินไป (${(total / 1024 / 1024).toFixed(1)}MB) แนบได้ไม่เกิน 4MB ต่อครั้ง — แนบทีละไฟล์ หรือใส่ลิงก์ Google Drive ในรายละเอียดแทน` };
  }
  return { files };
}

export function TaskFormSheet({
  open,
  onOpenChange,
  mode,
  existing,
  me,
  employees,
  planNames,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: "task" | "it_request";
  existing: TaskRow | null;
  me: TasksMe;
  employees: EmployeeOpt[];
  planNames: string[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const isIt = mode === "it_request";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!formRef.current) return;
    setError(null);
    const fd = new FormData(formRef.current);
    fd.delete("files");
    if (!existing) {
      const prepared = await prepareFiles(fileRef.current?.files ?? null);
      if (prepared.error) {
        setError(prepared.error);
        return;
      }
      prepared.files.forEach((f) => fd.append("files", f));
    }
    startTransition(async () => {
      const res = existing ? await updateTask(existing.id, fd) : isIt ? await createItRequest(fd) : await createTask(fd);
      if (res.error) {
        setError(res.error);
        if (!("id" in res) || !res.id) return;
      }
      onOpenChange(false);
      router.refresh();
    });
  }

  // Assignee picker grouped by department, me first.
  const others = employees.filter((e) => e.id !== me.id);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>{existing ? (isIt ? "แก้ไขเรื่องแจ้งซ่อม" : "แก้ไขงาน") : isIt ? "แจ้งซ่อม / ขอความช่วยเหลือ IT" : "สร้างงาน"}</SheetTitle>
        </SheetHeader>
        <form ref={formRef} onSubmit={submit} className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-6">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tk-title">{isIt ? "อาการ / เรื่องที่แจ้ง *" : "ชื่องาน *"}</Label>
            <Input id="tk-title" name="title" required defaultValue={existing?.title ?? ""} placeholder={isIt ? "เช่น ปริ้นเตอร์ชั้น 2 ปริ้นไม่ออก" : "เช่น ทำรายงานสรุปโครงการ"} />
          </div>

          {isIt ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tk-cat">ประเภท</Label>
                <select id="tk-cat" name="itCategory" defaultValue={existing?.it_category ?? IT_CATEGORIES[0]} className={selectCls}>
                  {IT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tk-loc">สถานที่ / เครื่อง</Label>
                <Input id="tk-loc" name="location" defaultValue={existing?.location ?? ""} placeholder="ห้อง / ชั้น / ชื่อเครื่อง" />
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tk-assignee">มอบหมายให้</Label>
                <select id="tk-assignee" name="assigneeId" defaultValue={existing?.assignee_id ?? me.id} className={selectCls}>
                  <option value={me.id}>ตัวฉันเอง ({me.name})</option>
                  {others.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tk-plan">แผนงาน / โครงการ (ใช้จัดกลุ่มและโฟลเดอร์ไฟล์)</Label>
                <Input id="tk-plan" name="planName" list="tk-plan-list" defaultValue={existing?.plan_name ?? ""} placeholder="เว้นว่าง = งานทั่วไป" />
                <datalist id="tk-plan-list">
                  {planNames.map((p) => <option key={p} value={p} />)}
                </datalist>
              </div>
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tk-detail">รายละเอียด</Label>
            <Textarea id="tk-detail" name="detail" rows={3} defaultValue={existing?.detail ?? ""} placeholder={isIt ? "เกิดขึ้นตอนไหน มีข้อความแจ้งเตือนอะไร ลองทำอะไรไปแล้วบ้าง" : ""} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            {!isIt && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tk-due">กำหนดส่ง</Label>
                <Input id="tk-due" name="dueDate" type="date" defaultValue={existing?.due_date ?? ""} />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tk-pri">{isIt ? "ความเร่งด่วน" : "ความสำคัญ"}</Label>
              <select id="tk-pri" name="priority" defaultValue={existing?.priority ?? "normal"} className={selectCls}>
                {TASK_PRIORITY.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </div>
          </div>

          {!existing && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tk-files">{isIt ? "รูปถ่ายอาการ / หน้าจอ (ถ้ามี)" : "ไฟล์แนบ (เก็บใน Google Drive)"}</Label>
              <input ref={fileRef} id="tk-files" name="files" type="file" multiple accept={isIt ? "image/*" : undefined} className="text-sm" />
            </div>
          )}

          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={isPending}>{isPending ? "กำลังบันทึก..." : existing ? "บันทึก" : isIt ? "ส่งเรื่อง" : "สร้างงาน"}</Button>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
