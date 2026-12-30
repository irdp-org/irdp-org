"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle, ExternalLink, FileSignature, UserCog, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { actOnDarStep, actOnDarStepOnBehalf, ratifyDarStep, publishDar, delegateDarStep, deleteDar } from "@/app/(app)/qms/dar/actions";
import { DOC_TYPE_CODE_LABEL, DAR_STATUS_LABEL, STEP_ROLE_LABEL, stepRoleLabels } from "@/lib/qms-dar";
import type { QmsDarStep } from "@/lib/database.types";
import { cn } from "@/lib/utils";

type DarDetail = {
  id: string;
  dar_no: string | null;
  action_type: string;
  doc_code: string;
  title: string;
  doc_type_code: string;
  process_code: string;
  reason: string | null;
  change_summary: string | null;
  confidentiality: string;
  qmr_waived: boolean;
  effective_date: string | null;
  source_google_view_url: string | null;
  status: string;
  steps: QmsDarStep[];
  created_by_name: string;
  created_at: string;
};

const CONFIDENTIALITY_LABEL: Record<string, string> = {
  public: "ทั่วไป (Public)",
  internal: "ใช้ภายใน (Internal)",
  confidential: "ลับ (Confidential)",
};

export function DarDetailClient({
  dar,
  canAct,
  canActOnBehalf,
  ratifyIndexes,
  canPublish,
  canDelegate,
  canDelete,
  hasSignature,
  employeeOptions,
}: {
  dar: DarDetail;
  canAct: boolean;
  canActOnBehalf: boolean;
  ratifyIndexes: number[];
  canPublish: boolean;
  canDelegate: boolean;
  canDelete: boolean;
  hasSignature: boolean;
  employeeOptions: { id: string; full_name: string; position: string | null }[];
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [behalfReason, setBehalfReason] = useState("ช่วงทดสอบระบบ — ผู้บริหารไม่สะดวกเข้าระบบ");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reminder, setReminder] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function act(action: "approve" | "reject") {
    setError(null);
    startTransition(async () => {
      const res = await actOnDarStep(dar.id, action, note);
      if (res?.error) {
        setError(res.error);
        return;
      }
      setNote("");
      router.refresh();
    });
  }

  function actOnBehalf() {
    setError(null);
    startTransition(async () => {
      const res = await actOnDarStepOnBehalf(dar.id, behalfReason);
      if (res?.error) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  function ratify(stepIndex: number) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await ratifyDarStep(dar.id, stepIndex);
      if (res?.error) {
        setError(res.error);
        return;
      }
      if (res?.warning) setNotice(res.warning);
      router.refresh();
    });
  }

  function handlePublish() {
    setError(null);
    startTransition(async () => {
      const res = await publishDar(dar.id);
      if (res?.error) {
        setError(res.error);
        return;
      }
      if (res?.warning) setReminder(res.warning);
      router.refresh();
    });
  }

  function handleDelete() {
    startTransition(async () => {
      const res = await deleteDar(dar.id);
      if (res?.error) {
        setError(res.error);
        setConfirmDelete(false);
        return;
      }
      router.push("/qms/dar");
    });
  }

  return (
    <div className="flex flex-col gap-4 pb-8">
      {reminder && <p className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">{reminder}</p>}
      <div className="rounded-2xl border border-border bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {dar.dar_no && <span className="text-xs font-mono text-muted-foreground">{dar.dar_no}</span>}
            <span
              className={cn(
                "px-1.5 py-0.5 rounded-full text-[10px] font-medium",
                dar.status === "approved" && "bg-success/10 text-success",
                dar.status === "pending" && "bg-amber-100 text-amber-700",
                dar.status === "returned" && "bg-danger/10 text-danger",
                dar.status === "cancelled" && "bg-muted text-muted-foreground"
              )}
            >
              {DAR_STATUS_LABEL[dar.status]}
            </span>
          </div>
          {canDelete &&
            (confirmDelete ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">ลบใบนี้ทิ้ง?</span>
                <button type="button" onClick={handleDelete} disabled={isPending} className="font-medium text-danger">
                  ยืนยัน
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="text-muted-foreground">
                  ยกเลิก
                </button>
              </div>
            ) : (
              <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs text-danger hover:text-danger" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5" /> ลบ
              </Button>
            ))}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {DOC_TYPE_CODE_LABEL[dar.doc_type_code]} · {CONFIDENTIALITY_LABEL[dar.confidentiality]}
          {dar.effective_date ? ` · มีผลบังคับใช้ ${new Date(dar.effective_date).toLocaleDateString("th-TH", { year: "numeric", month: "long", day: "numeric" })}` : ""}
        </p>
        <p className="text-xs text-muted-foreground">สร้างโดย {dar.created_by_name}</p>
        {dar.reason && <p className="mt-2 text-sm"><span className="text-muted-foreground">เหตุผล: </span>{dar.reason}</p>}
        {dar.change_summary && <p className="text-sm"><span className="text-muted-foreground">รายละเอียดที่เปลี่ยนแปลง: </span>{dar.change_summary}</p>}
        {dar.source_google_view_url && (
          <a
            href={dar.source_google_view_url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
          >
            เปิดดูไฟล์เอกสาร <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">สายอนุมัติ</h3>
          {canDelegate && (
            <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs" onClick={() => setDelegateOpen(true)}>
              <UserCog className="h-3.5 w-3.5" /> มอบหมายชั่วคราว
            </Button>
          )}
        </div>
        <ol className="flex flex-col gap-3">
          {dar.steps.map((step, i) => (
            <li key={i} className="flex items-start gap-3">
              <div
                className={cn(
                  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  step.status === "approved" && "bg-success/10 text-success",
                  step.status === "current" && "bg-primary text-primary-foreground",
                  step.status === "waiting" && "bg-muted text-muted-foreground",
                  step.status === "rejected" && "bg-danger/10 text-danger"
                )}
              >
                {step.status === "approved" ? <CheckCircle2 className="h-4 w-4" /> : step.status === "rejected" ? <XCircle className="h-4 w-4" /> : i + 1}
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium text-foreground">
                  {stepRoleLabels(step)}: {step.full_name_snapshot}
                </p>
                <p className="text-xs text-muted-foreground">{step.position_snapshot}</p>
                {step.delegation && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-700">
                    <UserCog className="h-3 w-3" />
                    มอบหมายแทน {step.delegation.original_name_snapshot} โดย {step.delegation.delegated_by_name_snapshot}
                    {step.delegation.reason ? ` — ${step.delegation.reason}` : ""}
                  </p>
                )}
                {/* The "signed on behalf" note is intentionally not shown on this
                  * screen (owner's call) — it stays in the step data and on the
                  * cover PDF, and the assignee sees it in the confirm card below. */}
                {step.acted_at && (
                  <p className="text-xs text-muted-foreground">
                    {step.status === "rejected" ? "ตีกลับเมื่อ " : "ลงนามเมื่อ "}
                    {new Date(step.acted_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                )}
                {step.note && <p className="text-xs text-foreground">หมายเหตุ: {step.note}</p>}
              </div>
            </li>
          ))}
        </ol>
      </div>

      {canDelegate && (
        <DelegateDialog
          open={delegateOpen}
          onOpenChange={setDelegateOpen}
          darId={dar.id}
          currentName={dar.steps[dar.steps.findIndex((s) => s.status === "current")]?.full_name_snapshot ?? ""}
          employeeOptions={employeeOptions}
        />
      )}

      {ratifyIndexes.map((i) => {
        const step = dar.steps[i];
        return (
          <div key={i} className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <FileSignature className="h-4 w-4" /> กรุณายืนยันการอนุมัติของคุณ — {stepRoleLabels(step)}
            </h3>
            <p className="mb-2 text-xs text-muted-foreground">
              {step.on_behalf?.by_name_snapshot} อนุมัติขั้นนี้แทนคุณเมื่อ{" "}
              {step.on_behalf ? new Date(step.on_behalf.at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : ""}
              {step.on_behalf?.reason ? ` (${step.on_behalf.reason})` : ""}
              {" "}— หน้ารับรองของเอกสารจะมีข้อความ &ldquo;ลงนามแทนโดย {step.on_behalf?.by_name_snapshot}&rdquo; ใต้ลายเซ็นของคุณ
              จนกว่าคุณจะเปิดตรวจเอกสารและกดยืนยัน (ใช้ลายเซ็นในโปรไฟล์ของคุณ และลงวันที่ที่คุณยืนยัน)
            </p>
            {!hasSignature && (
              <p className="mb-2 rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-700">
                คุณยังไม่ได้ตั้งลายเซ็นในโปรไฟล์ (<a href="/profile" className="underline">ไปตั้งลายเซ็น</a>)
              </p>
            )}
            {error && <p className="mb-2 text-sm text-danger">{error}</p>}
            {notice && <p className="mb-2 text-sm text-amber-700">{notice}</p>}
            <Button type="button" disabled={isPending || !hasSignature} onClick={() => ratify(i)}>
              {isPending ? "กำลังบันทึก..." : "ยืนยันว่าเป็นการอนุมัติของฉัน"}
            </Button>
          </div>
        );
      })}

      {canAct && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <FileSignature className="h-4 w-4" /> ถึงคิวของคุณ
          </h3>
          {!hasSignature && (
            <p className="mb-2 rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-700">
              คุณยังไม่ได้ตั้งลายเซ็นในโปรไฟล์ — ตั้งลายเซ็นก่อนจึงจะกด &ldquo;อนุมัติ&rdquo; ได้
              (<a href="/profile" className="underline">ไปตั้งลายเซ็น</a>)
            </p>
          )}
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="หมายเหตุ (จำเป็นถ้าตีกลับ)" rows={2} />
          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
          <div className="mt-3 flex gap-2">
            <Button type="button" disabled={isPending || !hasSignature} onClick={() => act("approve")}>
              {isPending ? "กำลังบันทึก..." : "อนุมัติ"}
            </Button>
            <Button type="button" variant="outline" className="text-danger hover:text-danger" disabled={isPending} onClick={() => act("reject")}>
              ตีกลับ
            </Button>
          </div>
        </div>
      )}

      {canActOnBehalf && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <UserCog className="h-4 w-4" /> อนุมัติแทน (ช่วงทดสอบระบบ)
          </h3>
          <p className="mb-2 text-xs text-muted-foreground">
            ขั้นนี้รออยู่ที่ <span className="font-medium text-foreground">{dar.steps[dar.steps.findIndex((s) => s.status === "current")]?.full_name_snapshot}</span>
            {" "}— DCC กดแทนได้ในช่วงทดสอบ ระบบใช้ลายเซ็นในโปรไฟล์ของเขา แต่จะบันทึกและแสดงไว้ทั้งบนหน้านี้และบนหน้ารับรองการอนุมัติว่าลงนามแทนโดยใคร
          </p>
          <Textarea value={behalfReason} onChange={(e) => setBehalfReason(e.target.value)} placeholder="เหตุผล" rows={2} />
          {error && !canAct && <p className="mt-2 text-sm text-danger">{error}</p>}
          <Button type="button" className="mt-3" disabled={isPending} onClick={actOnBehalf}>
            {isPending ? "กำลังบันทึก..." : "อนุมัติแทน"}
          </Button>
        </div>
      )}

      {canPublish && (
        <div className="rounded-2xl border border-success/30 bg-success/5 p-4">
          <h3 className="mb-2 text-sm font-semibold text-foreground">อนุมัติครบทุกขั้นแล้ว</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            กดเพื่อนำเอกสารขึ้นระบบกลาง — ถ้าไฟล์ที่อัปโหลดตอนสร้าง DAR เป็น PDF ระบบจะสร้างหน้ารับรองการอนุมัติ
            (รายชื่อ/ตำแหน่ง/ลายเซ็น/เวลาที่ลงนามของทุกขั้น) แล้วรวมไว้หน้าแรกของไฟล์ให้อัตโนมัติ
          </p>
          {error && <p className="mb-2 text-sm text-danger">{error}</p>}
          <Button type="button" disabled={isPending} onClick={handlePublish}>
            {isPending ? "กำลังประกาศใช้..." : "ประกาศใช้เอกสาร"}
          </Button>
        </div>
      )}

      {!canAct && !canActOnBehalf && !canPublish && dar.status === "pending" && (
        <p className="text-sm text-muted-foreground">รอ{STEP_ROLE_LABEL[dar.steps[dar.steps.findIndex((s) => s.status === "current")]?.roles[0] ?? "author"]}ดำเนินการ</p>
      )}
    </div>
  );
}

function DelegateDialog({
  open,
  onOpenChange,
  darId,
  currentName,
  employeeOptions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  darId: string;
  currentName: string;
  employeeOptions: { id: string; full_name: string; position: string | null }[];
}) {
  const router = useRouter();
  const [newEmployeeId, setNewEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit() {
    setError(null);
    if (!newEmployeeId) {
      setError("กรุณาเลือกผู้รับมอบหมาย");
      return;
    }
    if (!reason.trim()) {
      setError("กรุณาระบุเหตุผล");
      return;
    }
    startTransition(async () => {
      const res = await delegateDarStep(darId, newEmployeeId, reason);
      if (res?.error) {
        setError(res.error);
        return;
      }
      setNewEmployeeId("");
      setReason("");
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>มอบหมายชั่วคราว</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            ขั้นนี้รออยู่ที่ <span className="font-medium text-foreground">{currentName}</span> — เลือกผู้รับมอบหมายให้ดำเนินการแทนชั่วคราว
            (ยังต้องเปิดไฟล์และกดอนุมัติเองอยู่ ระบบจะบันทึกไว้ว่ามอบหมายจากใครและเพราะอะไร)
          </p>
          <div className="flex flex-col gap-1.5">
            <Label>มอบหมายให้</Label>
            <Select value={newEmployeeId} onValueChange={setNewEmployeeId}>
              <SelectTrigger className="w-full"><SelectValue placeholder="เลือกพนักงาน" /></SelectTrigger>
              <SelectContent>
                {employeeOptions.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.full_name}{e.position ? ` — ${e.position}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>เหตุผล</Label>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="เช่น ลาพักร้อน" rows={2} />
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button type="button" disabled={isPending} onClick={handleSubmit}>
              {isPending ? "กำลังมอบหมาย..." : "มอบหมาย"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
