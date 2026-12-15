"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { approveRequisition, rejectRequisition, cancelRequisition, markRequisitionIssued } from "@/app/(app)/stock/requisition-actions";

/** Buttons on the approval page: approve / reject (dept head), cancel (recorder), confirm issued (ผู้จ่ายวัสดุ). */
export function RequisitionActions({
  id,
  canDecide,
  canCancel,
  canIssue,
  hasSignature,
}: {
  id: string;
  canDecide: boolean;
  canCancel: boolean;
  canIssue: boolean;
  hasSignature: boolean;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function run(action: () => Promise<{ error?: string } | { ok: boolean }>) {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      setNote("");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {canDecide && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
          <h3 className="mb-2 text-sm font-semibold text-foreground">ถึงคิวคุณอนุมัติ</h3>
          {!hasSignature && (
            <p className="mb-2 rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-700">
              คุณยังไม่ได้ตั้งลายเซ็นในโปรไฟล์ — อนุมัติได้ แต่ใบเบิกจะไม่มีลายเซ็นของคุณ (<a href="/profile" className="underline">ไปตั้งลายเซ็น</a>)
            </p>
          )}
          <p className="mb-2 text-xs text-muted-foreground">อนุมัติแล้วระบบตัดสต๊อคทุกรายการทันที และลงลายเซ็นกับวันที่ของคุณในใบเบิก</p>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="หมายเหตุ (จำเป็นถ้าไม่อนุมัติ)" rows={2} />
          <div className="mt-3 flex gap-2">
            <Button type="button" disabled={isPending} onClick={() => run(() => approveRequisition(id, note))}>
              <Check className="h-4 w-4" /> {isPending ? "กำลังบันทึก..." : "อนุมัติ"}
            </Button>
            <Button type="button" variant="outline" className="text-danger hover:text-danger" disabled={isPending} onClick={() => run(() => rejectRequisition(id, note))}>
              ไม่อนุมัติ
            </Button>
          </div>
        </div>
      )}

      {canIssue && (
        <div className="rounded-2xl border border-success/30 bg-success/5 p-4">
          <h3 className="mb-1 text-sm font-semibold text-foreground">อนุมัติแล้ว — จ่ายของได้</h3>
          <p className="mb-2 text-xs text-muted-foreground">เมื่อส่งมอบวัสดุให้ผู้เบิกแล้ว กดยืนยัน ระบบลงลายเซ็นและวันที่ของคุณในช่อง &ldquo;ผู้จ่ายวัสดุ&rdquo;</p>
          <Button type="button" disabled={isPending} onClick={() => run(() => markRequisitionIssued(id))}>
            {isPending ? "กำลังบันทึก..." : "ยืนยันว่าจ่ายของแล้ว"}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <a href={`/print/stock-requisition/${id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary">
          <Printer className="h-4 w-4" /> พิมพ์ใบเบิก
        </a>
        {canCancel && (
          <button type="button" disabled={isPending} onClick={() => run(() => cancelRequisition(id))} className="text-sm text-muted-foreground hover:text-danger">
            ยกเลิกใบเบิก
          </button>
        )}
      </div>

      {error && <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
    </div>
  );
}
