"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { formatThaiDate, formatThaiDateTime, bkkDateKey, bkkTimeHHMM } from "@/lib/format-th";
import {
  Check,
  Undo2,
  X,
  Ban,
  Pencil,
  ThumbsUp,
  AlertTriangle,
  Trash2,
  Trash,
  MoreHorizontal,
  Printer,
  ChevronDown,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EmptyState } from "@/components/shell/EmptyState";
import { LeaveRequestSheet } from "./LeaveRequestSheet";
import { LEAVE_LABELS_TH, LEAVE_STATUS_LABELS_TH, formatLeaveAmount } from "@/lib/leave";
import {
  decideLeaveRequest,
  acknowledgeLeaveRequest,
  adminCancelApprovedLeave,
  adminDeleteLeaveRequest,
} from "@/app/(app)/leave/approval-actions";
import { LeaveExportPanel } from "./LeaveExportPanel";
import { RequestFilterBar } from "@/components/shared/RequestFilterBar";
import { ApprovalSummary } from "@/components/shared/ApprovalSummary";
import { MY_ACTION_LABELS_TH, type MyApprovalAction, type TrailEntry } from "@/lib/my-approval-actions";
import { ApprovalTrail } from "@/components/shared/ApprovalTrail";
import { splitAttachment, isImageUrl } from "@/lib/attachment-link";
import { FileText } from "lucide-react";
import { ClipboardList } from "lucide-react";
import { GenerateDocButton } from "@/components/booking/GenerateDocButton";
import { PrintFormLink } from "@/components/print/PrintFormLink";
import { generateLeaveDoc } from "@/app/(app)/leave/actions";
import type { RoleT, RequestStatusT, LeaveCodeT } from "@/lib/database.types";

export type ApprovalQueueRow = {
  id: string;
  leave_code: LeaveCodeT;
  start_at: string;
  end_at: string;
  hours: number;
  status: RequestStatusT;
  reason: string | null;
  exported_at: string | null;
  created_at: string;
  /** Signed URL of the uploaded leave certificate, if any. */
  cert_url: string | null;
  /** Hours still available for this leave type that year, before this request
   * is deducted — only filled for requests that are still waiting. */
  balanceHours: number | null;
  /** Everyone's actions on this request, oldest first. */
  trail: TrailEntry[];
  /** Latest thing the signed-in user did on this request (from approvals). */
  myAction: MyApprovalAction | null;
  employee: { id: string; full_name: string; department_id: string | null };
  acknowledgements: { actor_id: string; actor_name: string; created_at: string }[];
};

const STATUS_VARIANT: Record<RequestStatusT, "default" | "secondary" | "destructive" | "outline"> = {
  draft: "outline",
  submitted: "secondary",
  approved: "default",
  rejected: "destructive",
  returned: "destructive",
  cancelled: "outline",
};

const MENU_ITEM =
  "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-foreground hover:bg-surface";

const days = (hours: number) => Number((hours / 7.5).toFixed(2));

/** "14 ธ.ค. 2569 · เต็มวัน" for a single day, "24 ธ.ค. – 29 ธ.ค. 2569" for a range. */
function whenLabel(r: ApprovalQueueRow): string {
  if (bkkDateKey(r.start_at) === bkkDateKey(r.end_at)) {
    const part = r.hours >= 7.5 ? "เต็มวัน" : `${bkkTimeHHMM(r.start_at)}–${bkkTimeHHMM(r.end_at)} น.`;
    return `${formatThaiDate(r.start_at)} · ${part}`;
  }
  return `${formatThaiDate(r.start_at, { day: "numeric", month: "short" })} – ${formatThaiDate(r.end_at)}`;
}

function NoteDialog({
  label,
  icon: Icon,
  onConfirm,
  disabled,
}: {
  label: string;
  icon: typeof Check;
  onConfirm: (note: string) => void;
  disabled?: boolean;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          <Icon className="h-4 w-4" /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
        </DialogHeader>
        <Textarea
          placeholder="หมายเหตุ (ไม่บังคับ)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <DialogFooter>
          <Button type="button" onClick={() => onConfirm(note)}>
            ยืนยัน{label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Controlled so it can be opened from a card's ⋯ menu. */
function CancelApprovedDialog({
  row,
  onClose,
  onConfirm,
  disabled,
}: {
  row: ApprovalQueueRow | null;
  onClose: () => void;
  onConfirm: (id: string, reason: string) => void;
  disabled?: boolean;
}) {
  const [reason, setReason] = useState("");
  const close = () => {
    setReason("");
    onClose();
  };
  return (
    <Dialog open={!!row} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ยกเลิกคำขอลาที่อนุมัติแล้ว</DialogTitle>
          <DialogDescription>
            {row ? `${row.employee.full_name} · ${LEAVE_LABELS_TH[row.leave_code]} · ` : ""}
            จะลบกิจกรรมในปฏิทินที่ sync ไว้ (รวมถึงใน Google Calendar) ด้วย
          </DialogDescription>
        </DialogHeader>
        {row?.exported_at && (
          <div className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span>
              คำขอนี้ถูกส่งออกให้การเงินไปแล้วเมื่อ {formatThaiDate(new Date(row.exported_at))} {format(new Date(row.exported_at), "HH:mm")} —
              การยกเลิกตอนนี้จะไม่แก้ไขข้อมูลที่ส่งไปแล้วโดยอัตโนมัติ ต้องแจ้งฝ่ายการเงินเอง
            </span>
          </div>
        )}
        <Textarea
          placeholder="เหตุผลที่ยกเลิก (จำเป็นต้องระบุ)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <DialogFooter>
          <Button
            type="button"
            variant="destructive"
            disabled={disabled || !reason.trim()}
            onClick={() => {
              if (row) onConfirm(row.id, reason);
              close();
            }}
          >
            ยืนยันยกเลิก
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ApprovalList({
  rows,
  role,
  currentEmployeeId,
  departments = [],
}: {
  rows: ApprovalQueueRow[];
  role: RoleT;
  currentEmployeeId: string;
  departments?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const canApprove = role === "dept_head" || role === "admin";
  const isExec = role === "exec";
  const canCancelApproved = role === "admin" || role === "hr";
  const canEditLeave = role === "admin" || role === "hr"; // the pen icon
  const canExport = role === "hr" || role === "admin";

  /** Awaiting this person's own action: approve (dept_head/admin) or
   * acknowledge (exec). HR only looks, so for them it is "still waiting on a head". */
  const isWaitingForMe = (r: ApprovalQueueRow) =>
    isExec
      ? r.status === "approved" && !r.acknowledgements.some((a) => a.actor_id === currentEmployeeId)
      : r.status === "submitted";
  const pendingForMe = rows.filter(isWaitingForMe).length;
  const waitingLabel = canApprove ? "รอฉันอนุมัติ" : isExec ? "รอฉันรับทราบ" : "รออนุมัติ";
  const waitingChip = canApprove ? "รอฉัน" : isExec ? "รอรับทราบ" : "รออนุมัติ";
  // Open on the work that is waiting; fall back to everything when nothing is.
  const defaultView = pendingForMe > 0 ? "waiting" : "all";

  const [editing, setEditing] = useState<ApprovalQueueRow | null>(null);
  const [detail, setDetail] = useState<ApprovalQueueRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ApprovalQueueRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApprovalQueueRow | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [nameFilter, setNameFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [mineFilter, setMineFilter] = useState(defaultView);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sortBy, setSortBy] = useState<"created" | "mine" | "date">("created");

  function decide(id: string, action: "approve" | "reject" | "return" | "cancel", note?: string) {
    startTransition(async () => {
      await decideLeaveRequest(id, action, note);
      router.refresh();
    });
  }

  function acknowledge(id: string) {
    startTransition(async () => {
      await acknowledgeLeaveRequest(id);
      router.refresh();
    });
  }

  /** Dept heads often come back to a pile of pending requests at once —
   * approve everything currently visible (after name/dept filters) in one
   * click instead of one-by-one. Only touches rows actually awaiting this
   * person's approve action (status === "submitted"). */
  function approveAll(ids: string[]) {
    startTransition(async () => {
      await Promise.all(ids.map((id) => decideLeaveRequest(id, "approve")));
      router.refresh();
    });
  }

  /** Same idea for execs, who see every approved leave org-wide and can
   * rack up 100+ pending acknowledgements. */
  function acknowledgeAll(ids: string[]) {
    startTransition(async () => {
      await Promise.all(ids.map((id) => acknowledgeLeaveRequest(id)));
      router.refresh();
    });
  }

  function cancelApproved(id: string, reason: string) {
    startTransition(async () => {
      await adminCancelApprovedLeave(id, reason);
      router.refresh();
    });
  }

  function hardDelete(id: string) {
    startTransition(async () => {
      await adminDeleteLeaveRequest(id);
      router.refresh();
    });
  }

  const filtered = rows
    .filter((r) => {
      const needle = nameFilter.trim().toLowerCase();
      if (needle && !r.employee.full_name.toLowerCase().includes(needle) && !(r.reason ?? "").toLowerCase().includes(needle)) return false;
      if (deptFilter !== "all" && r.employee.department_id !== deptFilter) return false;
      if (typeFilter !== "all" && r.leave_code !== typeFilter) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (mineFilter === "waiting" && !isWaitingForMe(r)) return false;
      if (mineFilter === "done" && !r.myAction) return false;
      if (mineFilter === "approved" && !(r.myAction && (r.myAction.action === "approve" || r.myAction.action === "acknowledge"))) return false;
      if (mineFilter === "rejected" && !(r.myAction && ["reject", "return", "cancel"].includes(r.myAction.action))) return false;
      // Overlap, not containment: a multi-day leave that merely crosses the range still shows.
      if (from && bkkDateKey(r.end_at) < from) return false;
      if (to && bkkDateKey(r.start_at) > to) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === "mine") return (b.myAction?.created_at ?? "").localeCompare(a.myAction?.created_at ?? "");
      if (sortBy === "date") return b.start_at.localeCompare(a.start_at);
      return 0; // already newest-submitted first from the server
    });

  // Filters tucked inside the collapsible panel (the view chips are separate).
  const panelFiltersActive =
    !!nameFilter || deptFilter !== "all" || typeFilter !== "all" || statusFilter !== "all" || !!from || !!to || sortBy !== "created";
  const filtersActive = panelFiltersActive || mineFilter !== defaultView;
  function clearFilters() {
    setNameFilter("");
    setDeptFilter("all");
    setTypeFilter("all");
    setStatusFilter("all");
    setMineFilter(defaultView);
    setFrom("");
    setTo("");
    setSortBy("created");
  }

  const doneCount = rows.filter((r) => r.myAction).length;
  const chips: { key: string; label: string; count: number }[] = [
    { key: "waiting", label: waitingChip, count: pendingForMe },
    { key: "all", label: "ทั้งหมด", count: rows.length },
    ...(canApprove || isExec || doneCount > 0 ? [{ key: "done", label: "ที่ฉันทำแล้ว", count: doneCount }] : []),
  ];

  if (rows.length === 0) {
    return <EmptyState icon={ClipboardList} title="ไม่มีคำขอในรายการนี้" />;
  }

  const pendingApproveIds = canApprove && mineFilter === "waiting" ? filtered.filter((r) => r.status === "submitted").map((r) => r.id) : [];
  const pendingAcknowledgeIds =
    isExec && mineFilter === "waiting"
      ? filtered.filter((r) => r.status === "approved" && !r.acknowledgements.some((a) => a.actor_id === currentEmployeeId)).map((r) => r.id)
      : [];

  return (
    <div className="flex flex-col gap-3">
      {/* What matters first: the requests waiting on me. */}
      <div className="flex flex-wrap items-center gap-2">
        {chips.map((c) => {
          const on = mineFilter === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setMineFilter(c.key)}
              className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-surface"
              }`}
            >
              {c.label}
              <span
                className={`rounded-full px-1.5 text-xs ${
                  on ? "bg-primary-foreground/20" : c.key === "waiting" && c.count > 0 ? "bg-warning/20 text-warning" : "bg-surface text-muted-foreground"
                }`}
              >
                {c.count}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setPanelOpen((o) => !o)}
          aria-expanded={panelOpen}
          className="ml-auto flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          ตัวกรองและสถิติ
          {panelFiltersActive && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="มีตัวกรองทำงานอยู่" />}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${panelOpen ? "rotate-180" : ""}`} />
        </button>
      </div>

      {panelOpen && (
        <div className="flex flex-col gap-3">
          <ApprovalSummary
            rows={rows.map((r) => ({ requester: r.employee.full_name, my: r.myAction }))}
            pendingLabel={waitingLabel}
            pendingCount={pendingForMe}
          />
          <RequestFilterBar
            search={nameFilter}
            onSearch={setNameFilter}
            searchPlaceholder="ค้นหาชื่อพนักงาน / เหตุผล..."
            selects={[
              ...(departments.length > 0
                ? [{ key: "dept", value: deptFilter, onChange: setDeptFilter, allLabel: "ทุกฝ่าย", options: departments.map((d) => ({ value: d.id, label: d.name })) }]
                : []),
              { key: "type", value: typeFilter, onChange: setTypeFilter, allLabel: "ทุกประเภทลา", options: Object.entries(LEAVE_LABELS_TH).map(([value, label]) => ({ value, label })) },
              { key: "status", value: statusFilter, onChange: setStatusFilter, allLabel: "ทุกสถานะ", options: Object.entries(LEAVE_STATUS_LABELS_TH).map(([value, label]) => ({ value, label })) },
              {
                key: "mine",
                value: mineFilter,
                onChange: setMineFilter,
                allLabel: "ทุกรายการ",
                options: [
                  { value: "waiting", label: waitingLabel },
                  { value: "done", label: "ที่ฉันดำเนินการแล้ว" },
                  { value: "approved", label: "ที่ฉันอนุมัติ/รับทราบแล้ว" },
                  { value: "rejected", label: "ที่ฉันตีกลับ/ปฏิเสธ" },
                ],
              },
            ]}
            from={from}
            to={to}
            onFrom={setFrom}
            onTo={setTo}
            extra={
              <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-sm">
                <span className="text-xs text-muted-foreground">เรียง</span>
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="bg-transparent text-sm text-foreground outline-none">
                  <option value="created">ยื่นล่าสุด</option>
                  <option value="mine">ที่ฉันดำเนินการล่าสุด</option>
                  <option value="date">วันที่ลาล่าสุด</option>
                </select>
              </div>
            }
            shown={filtered.length}
            total={rows.length}
            onClear={clearFilters}
            active={filtersActive}
          />
        </div>
      )}

      {canExport && <LeaveExportPanel rows={filtered} />}

      {(pendingApproveIds.length > 0 || pendingAcknowledgeIds.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {pendingApproveIds.length > 0 && (
            <Button type="button" size="sm" variant="outline" disabled={isPending} onClick={() => approveAll(pendingApproveIds)}>
              <Check className="h-4 w-4" /> อนุมัติทั้งหมด ({pendingApproveIds.length})
            </Button>
          )}
          {pendingAcknowledgeIds.length > 0 && (
            <Button type="button" size="sm" variant="outline" disabled={isPending} onClick={() => acknowledgeAll(pendingAcknowledgeIds)}>
              <Check className="h-4 w-4" /> รับทราบทั้งหมด ({pendingAcknowledgeIds.length})
            </Button>
          )}
        </div>
      )}

      {filtered.length === 0 && (
        <div className="flex flex-col items-center gap-2">
          <EmptyState
            icon={ClipboardList}
            title={mineFilter === "waiting" && !panelFiltersActive ? `ไม่มีคำขอที่${waitingLabel}` : "ไม่พบรายการที่ตรงกับตัวกรอง"}
          />
          {mineFilter !== "all" && (
            <Button type="button" variant="outline" size="sm" onClick={() => setMineFilter("all")}>
              ดูคำขอทั้งหมด
            </Button>
          )}
        </div>
      )}

      <ul className="flex flex-col gap-2">
        {filtered.map((r) => {
          const iAcknowledged = r.acknowledgements.some((a) => a.actor_id === currentEmployeeId);
          const retro = bkkDateKey(r.start_at) < bkkDateKey(r.created_at);
          const balanceAfter = r.balanceHours !== null ? r.balanceHours - r.hours : null;
          return (
            <li key={r.id} className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetail(r)}
                  onKeyDown={(e) => e.key === "Enter" && setDetail(r)}
                  className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-lg text-sm hover:opacity-80"
                  title="กดเพื่อดูรายละเอียด"
                >
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{r.employee.full_name}</span>
                    {retro && (
                      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">ลาย้อนหลัง</span>
                    )}
                  </span>
                  <span className="text-foreground">
                    {LEAVE_LABELS_TH[r.leave_code]} · {whenLabel(r)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatLeaveAmount(r.hours)}
                    {r.balanceHours !== null && balanceAfter !== null && (
                      <>
                        {" · "}คงเหลือ {days(r.balanceHours)} วัน
                        <span className={balanceAfter < 0 ? "font-medium text-danger" : undefined}>
                          {" "}
                          (หลังอนุมัติ {days(balanceAfter)} วัน{balanceAfter < 0 ? " — เกินสิทธิ์" : ""})
                        </span>
                      </>
                    )}
                  </span>
                  {r.reason && <span className="line-clamp-2 text-xs text-muted-foreground">เหตุผล: {r.reason}</span>}
                  <span className="text-xs text-muted-foreground">ยื่นเมื่อ {formatThaiDateTime(r.created_at)}</span>
                  {r.myAction && (
                    <span className="text-xs font-medium text-success">
                      คุณ{MY_ACTION_LABELS_TH[r.myAction.action]}เมื่อ {formatThaiDateTime(r.myAction.created_at)}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Badge variant={STATUS_VARIANT[r.status]}>{LEAVE_STATUS_LABELS_TH[r.status]}</Badge>
                  {canEditLeave && r.status !== "cancelled" && (
                    <button
                      type="button"
                      title="แก้ไขใบลา"
                      aria-label={`แก้ไขใบลาของ ${r.employee.full_name}`}
                      onClick={() => setEditing(r)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-border hover:text-primary"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  )}
                  <Popover open={menuId === r.id} onOpenChange={(open) => setMenuId(open ? r.id : null)}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        aria-label="เมนูเพิ่มเติม"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-border hover:text-foreground"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-60 gap-0.5 p-1.5">
                      <a href={`/print/leave/${r.id}`} target="_blank" rel="noopener noreferrer" className={MENU_ITEM} onClick={() => setMenuId(null)}>
                        <Printer className="h-4 w-4" /> พิมพ์ใบลา
                      </a>
                      {canApprove && r.status === "submitted" && (
                        <button
                          type="button"
                          className={MENU_ITEM}
                          disabled={isPending}
                          onClick={() => {
                            setMenuId(null);
                            decide(r.id, "cancel");
                          }}
                        >
                          <Ban className="h-4 w-4" /> ยกเลิกคำขอนี้
                        </button>
                      )}
                      {canCancelApproved && r.status === "approved" && (
                        <button
                          type="button"
                          className={MENU_ITEM}
                          onClick={() => {
                            setMenuId(null);
                            setCancelTarget(r);
                          }}
                        >
                          <Trash2 className="h-4 w-4" /> ยกเลิกใบที่อนุมัติแล้ว
                        </button>
                      )}
                      {canCancelApproved && (
                        <button
                          type="button"
                          className={`${MENU_ITEM} text-danger hover:text-danger`}
                          onClick={() => {
                            setMenuId(null);
                            setDeleteTarget(r);
                          }}
                        >
                          <Trash className="h-4 w-4" /> ลบรายการนี้ถาวร
                        </button>
                      )}
                    </PopoverContent>
                  </Popover>
                </div>
              </div>

              {r.status === "submitted" && canApprove && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" className="min-w-28 flex-1" disabled={isPending} onClick={() => decide(r.id, "approve")}>
                    <Check className="h-4 w-4" /> อนุมัติ
                  </Button>
                  <NoteDialog
                    label="ตีกลับ"
                    icon={Undo2}
                    disabled={isPending}
                    onConfirm={(note) => decide(r.id, "return", note)}
                  />
                  <NoteDialog
                    label="ปฏิเสธ"
                    icon={X}
                    disabled={isPending}
                    onConfirm={(note) => decide(r.id, "reject", note)}
                  />
                </div>
              )}

              {isExec && r.status === "approved" && (
                <div className="flex flex-col gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={iAcknowledged ? "outline" : "default"}
                    disabled={isPending || iAcknowledged}
                    onClick={() => acknowledge(r.id)}
                  >
                    <ThumbsUp className="h-4 w-4" /> {iAcknowledged ? "รับทราบแล้ว" : "รับทราบ"}
                  </Button>
                  {r.acknowledgements.length > 0 && (
                    <ul className="text-xs text-muted-foreground">
                      {r.acknowledgements.map((a, i) => (
                        <li key={i}>
                          {a.actor_name} รับทราบเมื่อ {formatThaiDate(new Date(a.created_at))} {format(new Date(a.created_at), "HH:mm")}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <CancelApprovedDialog
        row={cancelTarget}
        disabled={isPending}
        onClose={() => setCancelTarget(null)}
        onConfirm={cancelApproved}
      />

      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>ลบคำขอลาถาวร</DialogTitle>
            <DialogDescription>
              {deleteTarget
                ? `ลบคำขอลาของ ${deleteTarget.employee.full_name} (${LEAVE_LABELS_TH[deleteTarget.leave_code]} ${deleteTarget.hours} ชม.) ออกจากระบบถาวร ไม่สามารถกู้คืนได้`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>ยกเลิก</Button>
            <Button
              variant="destructive"
              disabled={isPending}
              onClick={() => {
                if (deleteTarget) hardDelete(deleteTarget.id);
                setDeleteTarget(null);
              }}
            >
              ลบถาวร
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {LEAVE_LABELS_TH[detail.leave_code]} — {detail.employee.full_name}
                </DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-3 py-1 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">สถานะ</span>
                  <Badge variant={STATUS_VARIANT[detail.status]}>{LEAVE_STATUS_LABELS_TH[detail.status]}</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">ฝ่าย</span>
                  <span className="text-foreground">
                    {departments.find((d) => d.id === detail.employee.department_id)?.name ?? "—"}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-4">
                  <span className="shrink-0 text-muted-foreground">ช่วงเวลา</span>
                  <span className="text-right text-foreground">
                    {formatThaiDate(new Date(detail.start_at))} {format(new Date(detail.start_at), "HH:mm")} –{" "}
                    {formatThaiDate(new Date(detail.end_at))} {format(new Date(detail.end_at), "HH:mm")}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">จำนวน</span>
                  <span className="text-foreground">
                    {detail.hours} ชม. ({(detail.hours / 7.5).toFixed(2)} วัน)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">ยื่นเมื่อ</span>
                  <span className="text-foreground">{formatThaiDateTime(detail.created_at)}</span>
                </div>
                {(() => {
                  const { text: reasonText, url: embeddedUrl } = splitAttachment(detail.reason);
                  const attachmentUrl = detail.cert_url || embeddedUrl;
                  return (
                    <>
                      {reasonText && (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-muted-foreground">เหตุผล / เรื่องที่ลา</span>
                          <span className="text-foreground">{reasonText}</span>
                        </div>
                      )}
                      {attachmentUrl && (
                        <div className="flex flex-col gap-2">
                          <span className="text-muted-foreground">ไฟล์แนบ</span>
                          {isImageUrl(attachmentUrl) ? (
                            <a href={attachmentUrl} target="_blank" rel="noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element -- signed URL */}
                              <img src={attachmentUrl} alt="เอกสารแนบ" className="max-h-64 w-full rounded-xl border border-border object-contain" />
                            </a>
                          ) : (
                            <a
                              href={attachmentUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-primary"
                            >
                              <FileText className="h-4 w-4 shrink-0" /> เปิดไฟล์แนบ
                            </a>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
                <ApprovalTrail entries={detail.trail} />
                <div className="flex items-center justify-between border-t border-border pt-3">
                  <span className="text-muted-foreground">ใบลา</span>
                  <span className="flex items-center gap-1">
                    <PrintFormLink href={`/print/leave/${detail.id}`} label="พิมพ์ใบลา" />
                    <GenerateDocButton id={detail.id} generate={generateLeaveDoc} label="ออกใบลา (Google Doc)" />
                  </span>
                </div>
                {canEditLeave && detail.status !== "cancelled" && (
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => {
                      setEditing(detail);
                      setDetail(null);
                    }}
                  >
                    <Pencil className="h-4 w-4" /> แก้ไขใบลา
                  </Button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {editing && (
        <LeaveRequestSheet
          open
          onOpenChange={(open) => !open && setEditing(null)}
          existing={{
            id: editing.id,
            leave_code: editing.leave_code,
            reason: editing.reason,
            startDate: bkkDateKey(editing.start_at),
            endDate: bkkDateKey(editing.end_at),
            startTime: bkkTimeHHMM(editing.start_at),
            endTime: bkkTimeHHMM(editing.end_at),
            status: editing.status === "cancelled" ? "rejected" : editing.status,
            certUrl: editing.cert_url,
          }}
          admin={(() => {
            const approval = [...editing.trail].reverse().find((t) => t.action === "approve");
            return {
              employeeId: editing.employee.id,
              employeeName: editing.employee.full_name,
              hours: editing.hours,
              approvedBy: approval?.actor_name ?? null,
              approvedAt: approval?.created_at ?? null,
              exportedAt: editing.exported_at,
            };
          })()}
        />
      )}
    </div>
  );
}
