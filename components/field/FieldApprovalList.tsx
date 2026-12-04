"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { formatThaiDate, formatThaiDateTime } from "@/lib/format-th";
import {
  Check,
  Undo2,
  X,
  Ban,
  Pencil,
  ThumbsUp,
  AlertTriangle,
  Trash2,
  ClipboardList,
  MapPin,
  CheckCircle2,
  Paperclip,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/shell/EmptyState";
import { FieldRequestSheet } from "./FieldRequestSheet";
import { RequestFilterBar } from "@/components/shared/RequestFilterBar";
import { ApprovalSummary } from "@/components/shared/ApprovalSummary";
import { MY_ACTION_LABELS_TH, type MyApprovalAction, type TrailEntry } from "@/lib/my-approval-actions";
import { ApprovalTrail } from "@/components/shared/ApprovalTrail";
import { AttachmentList } from "@/components/shared/AttachmentList";
import { FIELD_TYPE_LABELS_TH, FIELD_STATUS_LABELS_TH } from "@/lib/ot";
import {
  decideFieldRequest,
  acknowledgeFieldRequest,
  adminCancelApprovedField,
} from "@/app/(app)/field/approval-actions";
import type { RoleT, RequestStatusT, AttendanceTypeT, CheckinKindT } from "@/lib/database.types";

export type FieldCheckinInfo = {
  kind: CheckinKindT;
  happened_at: string;
  is_auto?: boolean;
  distance_m: number | null;
  within_radius: boolean | null;
  selfie_url: string | null;
  photo_url: string | null;
};

export type FieldApprovalQueueRow = {
  id: string;
  type: AttendanceTypeT;
  location_id: string | null;
  location_text?: string | null;
  location_name: string | null;
  work_date: string;
  planned_start: string | null;
  planned_end: string | null;
  ot_hours: number | null;
  pay_x1_hours: number;
  pay_x15_hours: number;
  pay_x3_hours: number;
  status: RequestStatusT;
  reason: string | null;
  exported_at: string | null;
  created_at: string;
  /** Everyone's actions on this request, oldest first. */
  trail: TrailEntry[];
  /** Latest thing the signed-in user did on this request (from approvals). */
  myAction: MyApprovalAction | null;
  employee: { id: string; full_name: string; department_id: string | null };
  acknowledgements: { actor_id: string; actor_name: string; created_at: string }[];
  checkins: FieldCheckinInfo[];
  attachments?: { url: string; name: string; mimeType: string }[];
};

const STATUS_VARIANT: Record<RequestStatusT, "default" | "secondary" | "destructive" | "outline"> = {
  draft: "outline",
  submitted: "secondary",
  approved: "default",
  rejected: "destructive",
  returned: "destructive",
  cancelled: "outline",
};

const CHECKIN_KIND_LABELS_TH: Record<CheckinKindT, string> = {
  in: "เช็คอิน",
  out: "เช็คเอาท์",
  wfh_morning: "เช็คอินเช้า",
  wfh_evening: "เช็คอินเย็น",
};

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

function CancelApprovedDialog({
  exportedAt,
  onConfirm,
  disabled,
}: {
  exportedAt: string | null;
  onConfirm: (reason: string) => void;
  disabled?: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="destructive" size="sm" disabled={disabled}>
          <Trash2 className="h-4 w-4" /> ยกเลิก (เฉพาะ admin/hr)
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ยกเลิกคำขอที่อนุมัติแล้ว</DialogTitle>
        </DialogHeader>
        {exportedAt && (
          <div className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span>
              คำขอนี้ถูกส่งออกให้การเงินไปแล้วเมื่อ {formatThaiDate(new Date(exportedAt))} {format(new Date(exportedAt), "HH:mm")} —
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
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason)}
          >
            ยืนยันยกเลิก
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CheckinSummary({ checkins, onEnlarge }: { checkins: FieldCheckinInfo[]; onEnlarge: (url: string) => void }) {
  if (checkins.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-background px-3 py-2">
      {checkins.map((c, i) => (
        <div key={i} className="flex flex-col gap-1 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{CHECKIN_KIND_LABELS_TH[c.kind]}</span>
            <span className="text-muted-foreground">{formatThaiDate(new Date(c.happened_at), { day: "numeric", month: "short" })} {format(new Date(c.happened_at), "HH:mm")}</span>
            {c.is_auto && <Badge variant="outline" className="border-warning/40 text-warning">อัตโนมัติ</Badge>}
            {c.within_radius != null &&
              (c.within_radius ? (
                <Badge className="gap-1 bg-success/10 text-success hover:bg-success/10">
                  <CheckCircle2 className="h-3 w-3" /> ในรัศมี{c.distance_m != null ? ` (${c.distance_m} ม.)` : ""}
                </Badge>
              ) : (
                <Badge variant="destructive" className="gap-1">
                  <MapPin className="h-3 w-3" /> นอกรัศมี{c.distance_m != null ? ` (${c.distance_m} ม.)` : ""}
                </Badge>
              ))}
          </div>
          {(c.selfie_url || c.photo_url) && (
            <div className="flex gap-2">
              {c.selfie_url && (
                /* eslint-disable-next-line @next/next/no-img-element -- signed URL, short-lived, not worth next/image's static optimization */
                <img
                  src={c.selfie_url}
                  alt="เซลฟี่"
                  onClick={() => onEnlarge(c.selfie_url!)}
                  className="h-16 w-16 cursor-pointer rounded-lg object-cover"
                />
              )}
              {c.photo_url && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={c.photo_url}
                  alt="รูปหน้างาน"
                  onClick={() => onEnlarge(c.photo_url!)}
                  className="h-16 w-16 cursor-pointer rounded-lg object-cover"
                />
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function FieldApprovalList({
  rows,
  role,
  currentEmployeeId,
  locations,
  departments = [],
}: {
  rows: FieldApprovalQueueRow[];
  role: RoleT;
  currentEmployeeId: string;
  locations: { id: string; name: string }[];
  departments?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [editing, setEditing] = useState<FieldApprovalQueueRow | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [detail, setDetail] = useState<FieldApprovalQueueRow | null>(null);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [mineFilter, setMineFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sortBy, setSortBy] = useState<"created" | "mine" | "date">("created");

  function decide(id: string, action: "approve" | "reject" | "return" | "cancel", note?: string) {
    startTransition(async () => {
      await decideFieldRequest(id, action, note);
      router.refresh();
    });
  }

  function acknowledge(id: string) {
    startTransition(async () => {
      await acknowledgeFieldRequest(id);
      router.refresh();
    });
  }

  function cancelApproved(id: string, reason: string) {
    startTransition(async () => {
      await adminCancelApprovedField(id, reason);
      router.refresh();
    });
  }

  const canApprove = role === "dept_head" || role === "admin";
  const isHr = role === "hr";
  const isExec = role === "exec";
  const canCancelApproved = role === "admin" || role === "hr";

  /** Awaiting this person's own action: approve (dept_head/admin) or
   * acknowledge (exec). Other roles only look, so nothing is theirs. */
  const isWaitingForMe = (r: FieldApprovalQueueRow) =>
    canApprove
      ? r.status === "submitted"
      : isExec
        ? r.status === "approved" && !r.acknowledgements.some((a) => a.actor_id === currentEmployeeId)
        : false;

  const filtered = rows
    .filter((r) => {
      const needle = search.trim().toLowerCase();
      if (
        needle &&
        !r.employee.full_name.toLowerCase().includes(needle) &&
        !(r.reason ?? "").toLowerCase().includes(needle) &&
        !(r.location_name ?? r.location_text ?? "").toLowerCase().includes(needle)
      )
        return false;
      if (deptFilter !== "all" && r.employee.department_id !== deptFilter) return false;
      if (typeFilter !== "all" && r.type !== typeFilter) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (mineFilter === "waiting" && !isWaitingForMe(r)) return false;
      if (mineFilter === "done" && !r.myAction) return false;
      if (mineFilter === "approved" && !(r.myAction && (r.myAction.action === "approve" || r.myAction.action === "acknowledge"))) return false;
      if (mineFilter === "rejected" && !(r.myAction && ["reject", "return", "cancel"].includes(r.myAction.action))) return false;
      if (from && r.work_date < from) return false;
      if (to && r.work_date > to) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === "mine") return (b.myAction?.created_at ?? "").localeCompare(a.myAction?.created_at ?? "");
      if (sortBy === "date") return b.work_date.localeCompare(a.work_date);
      return 0; // already newest-submitted first from the server
    });

  const filtersActive =
    !!search || deptFilter !== "all" || typeFilter !== "all" || statusFilter !== "all" || mineFilter !== "all" || !!from || !!to || sortBy !== "created";
  function clearFilters() {
    setSearch("");
    setDeptFilter("all");
    setTypeFilter("all");
    setStatusFilter("all");
    setMineFilter("all");
    setFrom("");
    setTo("");
    setSortBy("created");
  }
  const pendingForMe = rows.filter(isWaitingForMe).length;
  const pendingLabel = canApprove ? "รอฉันอนุมัติ" : isExec ? "รอฉันรับทราบ" : "รออนุมัติ (ทั้งหมด)";
  const pendingCount = canApprove || isExec ? pendingForMe : rows.filter((r) => r.status === "submitted").length;

  if (rows.length === 0) {
    return <EmptyState icon={ClipboardList} title="ไม่มีคำขอในรายการนี้" />;
  }

  return (
    <div className="flex flex-col gap-3">
    <ApprovalSummary
      rows={rows.map((r) => ({ requester: r.employee.full_name, my: r.myAction }))}
      pendingLabel={pendingLabel}
      pendingCount={pendingCount}
    />

    <RequestFilterBar
      search={search}
      onSearch={setSearch}
      searchPlaceholder="ค้นหาชื่อพนักงาน / สถานที่ / เหตุผล..."
      selects={[
        ...(departments.length > 0
          ? [{ key: "dept", value: deptFilter, onChange: setDeptFilter, allLabel: "ทุกฝ่าย", options: departments.map((d) => ({ value: d.id, label: d.name })) }]
          : []),
        { key: "type", value: typeFilter, onChange: setTypeFilter, allLabel: "ทุกประเภท", options: Object.entries(FIELD_TYPE_LABELS_TH).map(([value, label]) => ({ value, label })) },
        { key: "status", value: statusFilter, onChange: setStatusFilter, allLabel: "ทุกสถานะ", options: Object.entries(FIELD_STATUS_LABELS_TH).map(([value, label]) => ({ value, label })) },
        {
          key: "mine",
          value: mineFilter,
          onChange: setMineFilter,
          allLabel: "ทุกรายการ",
          options: [
            ...(canApprove || isExec ? [{ value: "waiting", label: "รอฉันดำเนินการ" }] : []),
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
            <option value="date">วันที่ปฏิบัติงานล่าสุด</option>
          </select>
        </div>
      }
      shown={filtered.length}
      total={rows.length}
      onClear={clearFilters}
      active={filtersActive}
    />

    {filtered.length === 0 && <EmptyState icon={ClipboardList} title="ไม่พบรายการที่ตรงกับตัวกรอง" />}
    <ul className="flex flex-col gap-2">
      {filtered.map((r) => {
        const iAcknowledged = r.acknowledgements.some((a) => a.actor_id === currentEmployeeId);
        return (
          <li key={r.id} className="flex flex-col gap-2 rounded-xl border border-border bg-surface px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setDetail(r)}
                onKeyDown={(e) => e.key === "Enter" && setDetail(r)}
                className="flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg text-sm hover:opacity-80"
                title="กดเพื่อดูรายละเอียด"
              >
                <span className="font-medium text-foreground">{r.employee.full_name}</span>
                <span className="text-muted-foreground">
                  {FIELD_TYPE_LABELS_TH[r.type as "offsite" | "wfh" | "ot"] ?? r.type}
                  {r.location_name ? ` · ${r.location_name}` : ""} ·{" "}
                  {formatThaiDate(new Date(r.work_date))}
                  {r.planned_start && r.planned_end && (
                    <>
                      {" "}
                      {format(new Date(r.planned_start), "HH:mm")}–{format(new Date(r.planned_end), "HH:mm")}
                    </>
                  )}
                </span>
                {r.ot_hours ? (
                  <span className="text-muted-foreground">
                    OT {r.ot_hours} ชม. (×1: {r.pay_x1_hours} · ×1.5: {r.pay_x15_hours} · ×3: {r.pay_x3_hours})
                  </span>
                ) : null}
                {r.reason && <span className="text-muted-foreground">เหตุผล: {r.reason}</span>}
                <span className="text-xs text-muted-foreground">ยื่นเมื่อ {formatThaiDateTime(r.created_at)}</span>
                {r.myAction && (
                  <span className="text-xs font-medium text-success">
                    คุณ{MY_ACTION_LABELS_TH[r.myAction.action]}เมื่อ {formatThaiDateTime(r.myAction.created_at)}
                  </span>
                )}
                {r.attachments && r.attachments.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {r.attachments.map((a, i) => (
                      <a
                        key={i}
                        href={a.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Paperclip className="h-3.5 w-3.5 shrink-0" /> {a.name}
                      </a>
                    ))}
                  </div>
                )}
              </div>
              <Badge variant={STATUS_VARIANT[r.status]}>{FIELD_STATUS_LABELS_TH[r.status]}</Badge>
            </div>

            <CheckinSummary checkins={r.checkins} onEnlarge={setLightbox} />

            {r.status === "submitted" && canApprove && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={isPending} onClick={() => decide(r.id, "approve")}>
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
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isPending}
                  onClick={() => decide(r.id, "cancel")}
                >
                  <Ban className="h-4 w-4" /> ยกเลิก
                </Button>
              </div>
            )}

            {isHr && r.status !== "cancelled" && r.type !== "ot" && (
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(r)}>
                <Pencil className="h-4 w-4" /> แก้ไขวัน-เวลา
              </Button>
            )}

            {canCancelApproved && r.status === "approved" && (
              <CancelApprovedDialog
                exportedAt={r.exported_at}
                disabled={isPending}
                onConfirm={(reason) => cancelApproved(r.id, reason)}
              />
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

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {FIELD_TYPE_LABELS_TH[detail.type as "offsite" | "wfh" | "ot"] ?? detail.type} — {detail.employee.full_name}
                </DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-3 py-1 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">สถานะ</span>
                  <Badge variant={STATUS_VARIANT[detail.status]}>{FIELD_STATUS_LABELS_TH[detail.status]}</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">ฝ่าย</span>
                  <span className="text-foreground">
                    {departments.find((d) => d.id === detail.employee.department_id)?.name ?? "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">วันที่</span>
                  <span className="text-foreground">{formatThaiDate(new Date(detail.work_date))}</span>
                </div>
                {detail.planned_start && detail.planned_end && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">เวลา</span>
                    <span className="text-foreground">
                      {format(new Date(detail.planned_start), "HH:mm")} – {format(new Date(detail.planned_end), "HH:mm")} น.
                    </span>
                  </div>
                )}
                {(detail.location_name || detail.location_text) && (
                  <div className="flex items-center justify-between gap-4">
                    <span className="shrink-0 text-muted-foreground">สถานที่</span>
                    <span className="text-right text-foreground">{detail.location_name ?? detail.location_text}</span>
                  </div>
                )}
                {detail.ot_hours ? (
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">ชั่วโมง OT</span>
                      <span className="font-medium text-foreground">{detail.ot_hours} ชม.</span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      ×1: {detail.pay_x1_hours} · ×1.5: {detail.pay_x15_hours} · ×3: {detail.pay_x3_hours}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">ยื่นเมื่อ</span>
                  <span className="text-foreground">{formatThaiDateTime(detail.created_at)}</span>
                </div>
                {detail.reason && (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-muted-foreground">เหตุผล / รายละเอียด</span>
                    <span className="text-foreground">{detail.reason}</span>
                  </div>
                )}
                <AttachmentList files={detail.attachments ?? []} />
                {detail.checkins.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground">บันทึกเช็คอิน</span>
                    <CheckinSummary checkins={detail.checkins} onEnlarge={setLightbox} />
                  </div>
                )}
                <ApprovalTrail entries={detail.trail} />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {editing && (
        <FieldRequestSheet
          open={!!editing}
          onOpenChange={(open) => !open && setEditing(null)}
          locations={locations}
          existing={{
            id: editing.id,
            type: editing.type as "offsite" | "wfh" | "ot",
            location_id: editing.location_id,
            location_text: editing.location_text,
            work_date: editing.work_date,
            planned_start: editing.planned_start,
            planned_end: editing.planned_end,
            reason: editing.reason,
            attachments: editing.attachments ?? [],
          }}
        />
      )}

      <Dialog open={!!lightbox} onOpenChange={(open) => !open && setLightbox(null)}>
        <DialogContent className="max-w-2xl p-2">
          {lightbox && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={lightbox} alt="รูปขยาย" className="max-h-[80vh] w-full rounded-lg object-contain" />
          )}
        </DialogContent>
      </Dialog>
    </ul>
    </div>
  );
}
