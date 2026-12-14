"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronRight, FileText, Plus, Search, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { createDar, addQmr, removeQmr } from "@/app/(app)/qms/dar/actions";
import { DOC_TYPE_CODE_LABEL, DAR_STATUS_LABEL, stepRoleLabels } from "@/lib/qms-dar";
import { formatThaiDate } from "@/lib/format-th";
import type { QmsDarStep, QmsDocTypeCodeT } from "@/lib/database.types";
import { cn } from "@/lib/utils";

export type DarListRow = {
  id: string;
  dar_no: string | null;
  action_type: string;
  doc_code: string;
  title: string;
  status: string;
  current_step: number;
  steps: QmsDarStep[];
  created_by_name: string;
  created_at: string;
  effective_date: string | null;
  /** Set once DCC has published the approved DAR. */
  resulting_document_id: string | null;
};

type Matrix = {
  process_code: string;
  process_label: string;
  doc_type_code: QmsDocTypeCodeT;
  author_position: string;
  reviewer_position: string;
  approver_position: string;
};

// Only the non-default kinds get a pill — "จัดทำใหม่" is the norm and just noise.
const ACTION_LABEL: Record<string, string> = { revise: "แก้ไข", cancel: "ยกเลิก" };

type TabKey = "pending" | "approved" | "other";

const shortDate = (ymd: string) =>
  formatThaiDate(new Date(`${ymd}T00:00:00`), { day: "numeric", month: "short", year: "numeric" });

/** One dot per step: done / current / waiting — the whole chain at a glance. */
function StepDots({ steps }: { steps: QmsDarStep[] }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {steps.map((s, i) => (
        <span
          key={i}
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            s.status === "approved" && "bg-success",
            s.status === "current" && "bg-primary ring-2 ring-primary/25",
            s.status === "waiting" && "bg-muted-foreground/25",
            s.status === "rejected" && "bg-danger"
          )}
        />
      ))}
    </span>
  );
}

function DarRow({ r, meId }: { r: DarListRow; meId: string }) {
  const step = r.steps[r.current_step];
  const mine = r.status === "pending" && step?.employee_id === meId;
  const awaitingPublish = r.status === "approved" && !r.resulting_document_id;

  return (
    <li>
      <Link href={`/qms/dar/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">{r.doc_code}</span>
            {ACTION_LABEL[r.action_type] && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {ACTION_LABEL[r.action_type]}
              </span>
            )}
            {mine && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">รอคุณ</span>}
            {awaitingPublish && (
              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">รอประกาศใช้</span>
            )}
          </div>
          <p className="truncate text-sm font-medium text-foreground">{r.title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {r.status === "pending" && step ? (
              <>
                <StepDots steps={r.steps} />
                <span>รอ{stepRoleLabels(step)} · {step.full_name_snapshot}</span>
              </>
            ) : r.status === "approved" ? (
              <span>
                {r.dar_no}
                {r.effective_date ? ` · มีผล ${shortDate(r.effective_date)}` : ""}
              </span>
            ) : (
              <span>
                {DAR_STATUS_LABEL[r.status]} · {r.created_by_name}
              </span>
            )}
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40" />
      </Link>
    </li>
  );
}

function Group({ title, count, children }: { title: string | null; count: number; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title && (
        <h3 className="px-1 text-xs font-medium text-muted-foreground">
          {title} <span className="text-muted-foreground/60">{count}</span>
        </h3>
      )}
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">{children}</ul>
    </section>
  );
}

export function DarListClient({
  rows,
  currentEmployeeId,
  isDcc,
  isAdmin,
  matrix,
  departments,
  employeeOptions,
  qmrMembers,
  activeDocuments,
}: {
  rows: DarListRow[];
  currentEmployeeId: string;
  isDcc: boolean;
  isAdmin: boolean;
  matrix: Matrix[];
  departments: { id: string; name: string }[];
  employeeOptions: { id: string; full_name: string; position: string | null }[];
  qmrMembers: { employee_id: string; full_name: string }[];
  activeDocuments: { id: string; doc_code: string; title: string }[];
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [qmrOpen, setQmrOpen] = useState(false);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<TabKey>(() => (rows.some((r) => r.status === "pending") ? "pending" : "approved"));

  // Search first, so the tab counts always match what the list would show.
  const searched = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) => {
      const current = r.steps[r.current_step];
      return [r.doc_code, r.title, r.dar_no ?? "", r.created_by_name, r.status === "pending" ? current?.full_name_snapshot ?? "" : ""]
        .some((v) => v.toLowerCase().includes(needle));
    });
  }, [rows, q]);

  const pending = searched.filter((r) => r.status === "pending");
  const approved = searched.filter((r) => r.status === "approved");
  const other = searched.filter((r) => r.status !== "pending" && r.status !== "approved");

  const tabs: { key: TabKey; label: string; count: number }[] = [
    { key: "pending", label: "รออนุมัติ", count: pending.length },
    { key: "approved", label: "อนุมัติแล้ว", count: approved.length },
    // Returned / cancelled requests are rare — only get a tab when there are some.
    ...(other.length > 0 ? [{ key: "other" as const, label: "ตีกลับ / ยกเลิก", count: other.length }] : []),
  ];
  const activeTab = tabs.some((t) => t.key === tab) ? tab : "pending";

  const groups: { title: string | null; rows: DarListRow[] }[] = (() => {
    if (activeTab === "pending") {
      const mine = pending.filter((r) => r.steps[r.current_step]?.employee_id === currentEmployeeId);
      const rest = pending.filter((r) => !mine.includes(r));
      // Section headings only when there's something to tell apart.
      return mine.length > 0 && rest.length > 0
        ? [{ title: "ถึงคิวคุณ", rows: mine }, { title: "อยู่ระหว่างดำเนินการ", rows: rest }]
        : [{ title: null, rows: pending }];
    }
    if (activeTab === "approved") {
      const toPublish = approved.filter((r) => !r.resulting_document_id);
      const published = approved.filter((r) => r.resulting_document_id);
      return toPublish.length > 0 && published.length > 0
        ? [{ title: "รอประกาศใช้", rows: toPublish }, { title: "ประกาศใช้แล้ว", rows: published }]
        : [{ title: null, rows: approved }];
    }
    return [{ title: null, rows: other }];
  })();
  const shown = groups.reduce((n, g) => n + g.rows.length, 0);

  return (
    <div className="flex flex-col gap-4 pb-8">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ค้นหารหัส ชื่อเอกสาร หรือชื่อผู้ลงนาม"
            className="pl-9"
          />
        </div>
        {isDcc && (
          <Button type="button" size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> สร้างใบ DAR
          </Button>
        )}
        {isAdmin && (
          <Button type="button" size="icon" variant="ghost" title="จัดการ QMR" aria-label="จัดการ QMR" onClick={() => setQmrOpen(true)}>
            <Users className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="flex gap-5 border-b border-border">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={cn(
              "-mb-px border-b-2 pb-2 text-sm transition-colors",
              activeTab === t.key ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label} <span className="ml-0.5 text-xs text-muted-foreground">{t.count}</span>
          </button>
        ))}
      </div>

      {shown === 0 ? (
        <div className="flex flex-col items-center gap-2 py-12 text-center">
          <FileText className="h-8 w-8 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">
            {q.trim() ? "ไม่พบรายการที่ค้นหา" : activeTab === "pending" ? "ไม่มีคำขอที่รออนุมัติ" : "ยังไม่มีรายการ"}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((g, i) => (
            <Group key={g.title ?? i} title={g.title} count={g.rows.length}>
              {g.rows.map((r) => (
                <DarRow key={r.id} r={r} meId={currentEmployeeId} />
              ))}
            </Group>
          ))}
        </div>
      )}

      {isDcc && (
        <CreateDarDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          matrix={matrix}
          departments={departments}
          employeeOptions={employeeOptions}
          qmrMembers={qmrMembers}
          activeDocuments={activeDocuments}
        />
      )}
      {isAdmin && (
        <QmrManageDialog open={qmrOpen} onOpenChange={setQmrOpen} qmrMembers={qmrMembers} employeeOptions={employeeOptions} />
      )}
    </div>
  );
}

function QmrManageDialog({
  open,
  onOpenChange,
  qmrMembers,
  employeeOptions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  qmrMembers: { employee_id: string; full_name: string }[];
  employeeOptions: { id: string; full_name: string; position: string | null }[];
}) {
  const router = useRouter();
  const [pickId, setPickId] = useState("");
  const [isPending, startTransition] = useTransition();

  function handleAdd() {
    if (!pickId) return;
    startTransition(async () => {
      await addQmr(pickId);
      setPickId("");
      router.refresh();
    });
  }

  function handleRemove(employeeId: string) {
    startTransition(async () => {
      await removeQmr(employeeId);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>จัดการสิทธิ์ QMR</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            ใบ DAR ทุกใบต้องเลือก QMR อย่างน้อย 1 คน (เว้นแต่ติ๊กยกเว้น) — ต้องเพิ่มรายชื่อ QMR ที่นี่ก่อน DCC จึงจะเลือกได้ตอนสร้างใบ DAR
          </p>
          {qmrMembers.length === 0 ? (
            <p className="text-sm text-muted-foreground">ยังไม่มีใครถูกตั้งเป็น QMR</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {qmrMembers.map((m) => (
                <li key={m.employee_id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-1.5 text-sm">
                  {m.full_name}
                  <button type="button" onClick={() => handleRemove(m.employee_id)} disabled={isPending} className="text-muted-foreground/60 hover:text-danger">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Select value={pickId} onValueChange={setPickId}>
              <SelectTrigger className="w-full"><SelectValue placeholder="เลือกพนักงาน" /></SelectTrigger>
              <SelectContent>
                {employeeOptions
                  .filter((e) => !qmrMembers.some((m) => m.employee_id === e.id))
                  .map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.full_name}</SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button type="button" disabled={!pickId || isPending} onClick={handleAdd}>เพิ่ม</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CreateDarDialog({
  open,
  onOpenChange,
  matrix,
  departments,
  employeeOptions,
  qmrMembers,
  activeDocuments,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matrix: Matrix[];
  departments: { id: string; name: string }[];
  employeeOptions: { id: string; full_name: string; position: string | null }[];
  qmrMembers: { employee_id: string; full_name: string }[];
  activeDocuments: { id: string; doc_code: string; title: string }[];
}) {
  const router = useRouter();
  const [actionType, setActionType] = useState<"create" | "revise" | "cancel">("create");
  const [targetDocumentId, setTargetDocumentId] = useState("");
  const [docTypeCode, setDocTypeCode] = useState<QmsDocTypeCodeT>("PM");
  const [processCode, setProcessCode] = useState(matrix[0]?.process_code ?? "");
  const [departmentId, setDepartmentId] = useState(departments[0]?.id ?? "");
  const [confidentiality, setConfidentiality] = useState<"public" | "internal" | "confidential">("internal");
  const [authorId, setAuthorId] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [approverId, setApproverId] = useState("");
  const [qmrWaived, setQmrWaived] = useState(false);
  const [qmrId, setQmrId] = useState(qmrMembers[0]?.employee_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const processOptions = useMemo(() => [...new Map(matrix.map((m) => [m.process_code, m.process_label])).entries()], [matrix]);
  const selectedMatrix = matrix.find((m) => m.process_code === processCode && m.doc_type_code === docTypeCode);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set("actionType", actionType);
    formData.set("docTypeCode", docTypeCode);
    formData.set("processCode", processCode);
    formData.set("departmentId", departmentId);
    formData.set("confidentiality", confidentiality);
    formData.set("authorId", authorId);
    formData.set("reviewerId", reviewerId);
    formData.set("approverId", approverId);
    formData.set("qmrId", qmrId);
    if (qmrWaived) formData.set("qmrWaived", "on");
    if (targetDocumentId) formData.set("targetDocumentId", targetDocumentId);
    setError(null);
    if (actionType !== "create" && !targetDocumentId) {
      setError("กรุณาเลือกเอกสารที่จะแก้ไข/ยกเลิก");
      return;
    }
    // Vercel's serverless functions cap a request body at ~4.5MB regardless
    // of Next's own server-actions bodySizeLimit setting — a scanned
    // multi-page PDF routinely blows past that, and the failure shows up as
    // a blank "This page couldn't load" instead of a readable error since
    // the platform rejects the connection before our code ever runs. Catch
    // it client-side with an actionable message instead.
    const attachedFile = formData.get("file");
    if (attachedFile instanceof File && attachedFile.size > 4 * 1024 * 1024) {
      setError(
        `ไฟล์ใหญ่เกินไป (${(attachedFile.size / 1024 / 1024).toFixed(1)}MB) ระบบรองรับไม่เกิน 4MB — ลองสแกนที่ความละเอียดต่ำลง หรือบีบอัดไฟล์ PDF ก่อนแนบ`
      );
      return;
    }
    startTransition(async () => {
      const res = await createDar(formData);
      if (res?.error) {
        setError(res.error);
        return;
      }
      onOpenChange(false);
      router.refresh();
      if (res?.id) router.push(`/qms/dar/${res.id}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        // This is a long form — closing it on a stray outside click (e.g.
        // a mis-tap while reaching for a dropdown) would silently discard
        // everything typed so far. Only the X button or Escape close it.
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>สร้างใบคำขอดำเนินการเอกสาร (DAR)</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label>ลักษณะคำขอ</Label>
            <Select value={actionType} onValueChange={(v) => { setActionType(v as typeof actionType); setTargetDocumentId(""); }}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="create">จัดทำเอกสารใหม่</SelectItem>
                <SelectItem value="revise">แก้ไข/ปรับปรุงเอกสารเดิม</SelectItem>
                <SelectItem value="cancel">ยกเลิกเอกสารเดิม</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {actionType !== "create" && (
            <div className="flex flex-col gap-1.5">
              <Label>เอกสารที่จะ{actionType === "revise" ? "แก้ไข" : "ยกเลิก"} *</Label>
              <Select value={targetDocumentId} onValueChange={setTargetDocumentId}>
                <SelectTrigger className="w-full"><SelectValue placeholder="เลือกเอกสาร" /></SelectTrigger>
                <SelectContent>
                  {activeDocuments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.doc_code} — {d.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>รหัสเอกสาร *</Label>
              <Input
                name="docCode"
                placeholder="เช่น PM-HR-02"
                required
                defaultValue={activeDocuments.find((d) => d.id === targetDocumentId)?.doc_code ?? ""}
                key={targetDocumentId || "new"}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>ประเภท</Label>
              <Select value={docTypeCode} onValueChange={(v) => setDocTypeCode(v as QmsDocTypeCodeT)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(DOC_TYPE_CODE_LABEL) as QmsDocTypeCodeT[]).map((t) => (
                    <SelectItem key={t} value={t}>{DOC_TYPE_CODE_LABEL[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>ชื่อเอกสาร *</Label>
            <Input
              name="title"
              required
              defaultValue={activeDocuments.find((d) => d.id === targetDocumentId)?.title ?? ""}
              key={(targetDocumentId || "new") + "-title"}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>กระบวนการ (SD-DCC-01-01)</Label>
              <Select value={processCode} onValueChange={setProcessCode}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {processOptions.map(([code, label]) => (
                    <SelectItem key={code} value={code}>{label} ({code})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>ฝ่ายเจ้าของเอกสาร</Label>
              <Select value={departmentId} onValueChange={setDepartmentId}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {selectedMatrix && (
            <div className="rounded-xl bg-surface px-3 py-2 text-xs text-muted-foreground">
              ตามตารางสิทธิ์: ผู้จัดทำ = {selectedMatrix.author_position} · ผู้ทบทวน = {selectedMatrix.reviewer_position} · ผู้อนุมัติ = {selectedMatrix.approver_position}
            </div>
          )}

          <EmployeePicker label="ผู้จัดทำ *" value={authorId} onChange={setAuthorId} options={employeeOptions} />
          <EmployeePicker label="ผู้ทบทวน *" value={reviewerId} onChange={setReviewerId} options={employeeOptions} />
          <EmployeePicker label="ผู้อนุมัติ *" value={approverId} onChange={setApproverId} options={employeeOptions} />

          <div className="flex items-center gap-2">
            <input id="qmrWaived" type="checkbox" checked={qmrWaived} onChange={(e) => setQmrWaived(e.target.checked)} className="h-4 w-4 rounded border-input" />
            <Label htmlFor="qmrWaived" className="cursor-pointer">ได้รับการยกเว้นจาก QMR ไม่ต้องผ่านขั้น QMR</Label>
          </div>
          {!qmrWaived && (
            <>
              <EmployeePicker
                label="QMR *"
                value={qmrId}
                onChange={setQmrId}
                options={qmrMembers.map((q) => ({ id: q.employee_id, full_name: q.full_name, position: null }))}
              />
              {qmrMembers.length === 0 && (
                <p className="text-xs text-danger">
                  ยังไม่มีใครถูกตั้งเป็น QMR ในระบบ — ให้ผู้ดูแลระบบไปที่ปุ่ม &ldquo;จัดการ QMR&rdquo; เพื่อเพิ่มก่อน หรือติ๊กยกเว้นด้านบน
                </p>
              )}
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <Label>เหตุผลของการดำเนินการ</Label>
            <Textarea name="reason" rows={2} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>รายละเอียดที่เปลี่ยนแปลง</Label>
            <Textarea name="changeSummary" rows={2} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>ชั้นความลับ</Label>
              <Select value={confidentiality} onValueChange={(v) => setConfidentiality(v as typeof confidentiality)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">ทั่วไป (Public)</SelectItem>
                  <SelectItem value="internal">ใช้ภายใน (Internal)</SelectItem>
                  <SelectItem value="confidential">ลับ (Confidential)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>วันที่มีผลบังคับใช้ *</Label>
              <Input type="date" name="effectiveDate" required />
            </div>
          </div>
          {actionType !== "cancel" && (
            <div className="flex flex-col gap-1.5">
              <Label>ไฟล์เอกสาร (ยังไม่ลงนาม) *</Label>
              <input
                name="file"
                type="file"
                accept=".pdf,.doc,.docx"
                className="text-sm text-muted-foreground file:mr-2 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1 file:text-xs file:font-medium file:text-primary"
              />
            </div>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={isPending}>{isPending ? "กำลังสร้าง..." : "ส่งเข้าสายอนุมัติ"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EmployeePicker({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { id: string; full_name: string; position: string | null }[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full"><SelectValue placeholder="เลือกพนักงาน" /></SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.full_name}{o.position ? ` — ${o.position}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
