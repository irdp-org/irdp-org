"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, LogIn, LogOut, NotebookPen, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createWorkLog, checkOutWorkLog } from "@/app/(app)/worklog/actions";
import { bkkDateKey } from "@/lib/format-th";

const nowHHMM = () => new Date().toTimeString().slice(0, 5);
const todayStr = () => bkkDateKey(new Date());

/**
 * One-tap "I'm here, start my day" check-in for people who open the app
 * right when they start working — prefills start_time to the current
 * moment instead of making them retype it on /worklog. People logging
 * after the fact still use /worklog as usual (linked below either way).
 *
 * Once checked in, the same card offers "เช็คเอ้าท์" (stamps the real time,
 * after 17:00 too). Entries left open are closed at 17:00 by the nightly
 * auto check-out cron.
 */
export function QuickWorkCheckin({
  todayEntryCount,
  openLog,
}: {
  todayEntryCount: number;
  openLog: { id: string; startTime: string } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const nowTime = nowHHMM();

  function submit() {
    setError(null);
    const fd = new FormData();
    fd.set("workDate", todayStr());
    fd.set("startTime", nowTime);
    fd.set("tasks", tasks);
    startTransition(async () => {
      const res = await createWorkLog(fd);
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      setOpen(false);
      setTasks("");
      router.refresh();
    });
  }

  function checkOut() {
    if (!openLog) return;
    setError(null);
    startTransition(async () => {
      const res = await checkOutWorkLog(openLog.id);
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <LogIn className="h-4 w-4 text-primary" /> เช็คอินเข้างานวันนี้
      </h3>

      {todayEntryCount > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-success">
          <CheckCircle2 className="h-3.5 w-3.5" /> วันนี้บันทึกเวลางานไปแล้ว {todayEntryCount} รายการ
        </p>
      )}

      {openLog ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            เช็คอินเวลา {openLog.startTime} น. — กดเช็คเอ้าท์เมื่อเลิกงาน (ถ้าลืม ระบบจะเช็คเอ้าท์ให้ 17:00 น.)
          </p>
          {error && <p className="text-xs text-danger">{error}</p>}
          <Button type="button" size="sm" variant="outline" className="self-start gap-1.5" disabled={isPending} onClick={checkOut}>
            <LogOut className="h-4 w-4" /> {isPending ? "กำลังบันทึก..." : `เช็คเอ้าท์ (${nowTime} น.)`}
          </Button>
        </div>
      ) : !open ? (
        <Button type="button" size="sm" className="self-start gap-1.5" onClick={() => setOpen(true)}>
          <LogIn className="h-4 w-4" /> เช็คอิน ({nowTime} น.)
        </Button>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            บันทึกเวลาเริ่มงาน {nowTime} น. — เพิ่มรายละเอียดงานที่ทำได้ (ไม่บังคับ)
          </p>
          <textarea
            value={tasks}
            onChange={(e) => setTasks(e.target.value)}
            rows={2}
            placeholder="เช่น ประชุมทีม, ทำเอกสาร..."
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={isPending} onClick={submit}>
              {isPending ? "กำลังบันทึก..." : "ยืนยันเช็คอิน"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={isPending} onClick={() => setOpen(false)}>
              ยกเลิก
            </Button>
          </div>
        </div>
      )}

      <Link href="/worklog" className="mt-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
        <NotebookPen className="h-3.5 w-3.5" /> บันทึกเวลางาน (ย้อนหลังได้) <ArrowRight className="h-3 w-3" />
      </Link>
    </div>
  );
}
