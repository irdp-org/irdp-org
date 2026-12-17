"use client";

import { useMemo, useState } from "react";
import { Pencil, Search } from "lucide-react";
import { formatThaiDate } from "@/lib/format-th";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LeaveRequestSheet } from "@/components/leave/LeaveRequestSheet";
import { LEAVE_LABELS_TH } from "@/lib/leave";
import { FIELD_TYPE_LABELS_TH } from "@/lib/ot";
import type { LeaveCodeT } from "@/lib/database.types";

/** Raw leave data behind a "ลา" row — what the admin/HR edit sheet needs. */
export type ReportLeaveInfo = {
  leaveCode: LeaveCodeT;
  status: "draft" | "submitted" | "returned" | "approved" | "rejected" | "cancelled";
  hours: number;
  employeeId: string;
  certUrl: string | null;
  exportedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
};

export type ReportRow = {
  id: string;
  category: "ลา" | "นอกสถานที่/OT/WFH";
  /** Stable type code: sick | personal | vacation for leave, offsite | wfh | ot for field requests. */
  typeKey: string;
  typeLabel: string;
  employeeName: string;
  deptName: string;
  date: string; // yyyy-MM-dd
  /** Last day of a multi-day leave (yyyy-MM-dd); null for single-day rows. */
  endDate: string | null;
  startTime: string | null; // HH:mm
  endTime: string | null;
  amountLabel: string;
  status: string;
  statusLabel: string;
  detail: string | null;
  locationLabel: string | null;
  radiusLabel: string | null;
  photos: { url: string; label: string }[];
  /** Present on leave rows only. */
  leave?: ReportLeaveInfo;
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  draft: "outline",
  submitted: "secondary",
  approved: "default",
  rejected: "destructive",
  returned: "destructive",
  cancelled: "outline",
};

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm text-foreground">{value}</span>
    </div>
  );
}

const isRange = (r: ReportRow) => !!r.endDate && r.endDate !== r.date;

const toDate = (ymd: string) => new Date(`${ymd}T00:00:00`);

/** "24 ธ.ค. – 29 ธ.ค. 2569" (compact, same year) or the single date.
 * `long` spells months out and always repeats the year, for the popup. */
function dateLabel(r: ReportRow, long = false): string {
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: long ? "long" : "short", year: "numeric" };
  const start = toDate(r.date);
  if (!isRange(r)) return formatThaiDate(start, opts);
  const end = toDate(r.endDate!);
  const sameYear = r.date.slice(0, 4) === r.endDate!.slice(0, 4);
  const startOpts = !long && sameYear ? { day: "numeric", month: "short" } as const : opts;
  return `${formatThaiDate(start, startOpts)} – ${formatThaiDate(end, opts)}`;
}

/** A leave row admin/HR may correct (anything but a cancelled request). */
const isEditable = (r: ReportRow) => !!r.leave && r.leave.status !== "cancelled";

export function ReportTable({ rows, canEdit = false }: { rows: ReportRow[]; canEdit?: boolean }) {
  const [q, setQ] = useState("");
  // "all" | "group:leave" | "group:field" | a specific typeKey (vacation, personal, sick, offsite, wfh, ot)
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [selected, setSelected] = useState<ReportRow | null>(null);
  const [editing, setEditing] = useState<ReportRow | null>(null);

  const depts = useMemo(
    () => [...new Set(rows.map((r) => r.deptName))].sort((a, b) => a.localeCompare(b, "th")),
    [rows]
  );
  const [dept, setDept] = useState<string>("all");

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeFilter === "group:leave") {
        if (r.category !== "ลา") return false;
      } else if (typeFilter === "group:field") {
        if (r.category === "ลา") return false;
      } else if (typeFilter !== "all" && r.typeKey !== typeFilter) {
        return false;
      }
      if (status !== "all" && r.status !== status) return false;
      if (dept !== "all" && r.deptName !== dept) return false;
      if (!needle) return true;
      return (
        r.employeeName.toLowerCase().includes(needle) ||
        r.typeLabel.toLowerCase().includes(needle) ||
        r.deptName.toLowerCase().includes(needle) ||
        (r.detail ?? "").toLowerCase().includes(needle)
      );
    });
  }, [rows, q, typeFilter, status, dept]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">รายการทั้งหมด ({filtered.length} จาก {rows.length})</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {/* Search + filters */}
        <div className="flex flex-wrap gap-2">
          <div className="flex min-w-[180px] max-w-md flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-3 py-2 text-sm">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหาชื่อ / ฝ่าย / รายละเอียด..."
              className="w-full bg-transparent outline-none"
            />
          </div>
          {/* Type: any one kind of leave / field work, or a whole group. */}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="ประเภท"
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="all">ทุกประเภท</option>
            <optgroup label="ลา">
              <option value="group:leave">ลาทั้งหมด</option>
              <option value="vacation">{LEAVE_LABELS_TH.vacation}</option>
              <option value="personal">{LEAVE_LABELS_TH.personal}</option>
              <option value="sick">{LEAVE_LABELS_TH.sick}</option>
            </optgroup>
            <optgroup label="นอกสถานที่ / นอกเวลา">
              <option value="group:field">นอกสถานที่/เวลา ทั้งหมด</option>
              <option value="offsite">{FIELD_TYPE_LABELS_TH.offsite}</option>
              <option value="ot">{FIELD_TYPE_LABELS_TH.ot}</option>
              <option value="wfh">{FIELD_TYPE_LABELS_TH.wfh}</option>
            </optgroup>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="all">ทุกสถานะ</option>
            <option value="draft">ฉบับร่าง</option>
            <option value="submitted">รออนุมัติ</option>
            <option value="approved">อนุมัติแล้ว</option>
            <option value="rejected">ไม่อนุมัติ</option>
            <option value="returned">ตีกลับ</option>
            <option value="cancelled">ยกเลิก</option>
          </select>
          {depts.length > 0 && (
            <select
              value={dept}
              onChange={(e) => setDept(e.target.value)}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="all">ทุกฝ่าย</option>
              {depts.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          )}
        </div>

        {/* Table — "จำนวน" column dropped from the grid itself (still shown
         * in the detail popup below) so the table stays readable without a
         * horizontal scrollbar on most screens. */}
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className={`w-full text-sm ${canEdit ? "min-w-[690px]" : "min-w-[640px]"}`}>
            <thead>
              <tr className="border-b border-border bg-surface text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">วันที่</th>
                <th className="px-3 py-2 font-medium">เวลา</th>
                <th className="px-3 py-2 font-medium">ประเภท</th>
                <th className="px-3 py-2 font-medium">ชื่อ</th>
                <th className="px-3 py-2 font-medium">ฝ่าย</th>
                <th className="px-3 py-2 font-medium">รายละเอียด</th>
                <th className="px-3 py-2 font-medium">สถานะ</th>
                {canEdit && <th className="w-10 px-1 py-2" aria-label="แก้ไข" />}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSelected(r)}
                  className="cursor-pointer border-b border-border last:border-0 hover:bg-surface"
                >
                  <td className="whitespace-nowrap px-3 py-2 text-foreground">
                    {dateLabel(r)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-foreground">
                    {r.startTime && r.endTime ? `${r.startTime}–${r.endTime}` : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-foreground">{r.typeLabel}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-foreground">{r.employeeName}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{r.deptName}</td>
                  <td className="max-w-[240px] truncate px-3 py-2 text-muted-foreground">{r.detail || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <Badge variant={STATUS_VARIANT[r.status] ?? "outline"}>{r.statusLabel}</Badge>
                  </td>
                  {canEdit && (
                    <td className="px-1 py-1 text-center">
                      {isEditable(r) && (
                        <button
                          type="button"
                          title="แก้ไขใบลา"
                          aria-label={`แก้ไขใบลาของ ${r.employeeName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditing(r);
                          }}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-border hover:text-primary"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={canEdit ? 8 : 7} className="px-3 py-6 text-center text-sm text-muted-foreground">
                    ไม่พบรายการที่ตรงกับตัวกรอง
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>

      {/* Row detail — everything about the request in one place: time,
       * date, location/radius (offsite), photos, quantity, status. */}
      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{selected?.typeLabel}</DialogTitle>
          </DialogHeader>
          {selected && (
            <div className="flex flex-col gap-3">
              <DetailRow label="ชื่อ" value={selected.employeeName} />
              <DetailRow label="ฝ่าย" value={selected.deptName} />
              <DetailRow label={isRange(selected) ? "ช่วงวันที่ลา" : "วันที่"} value={dateLabel(selected, true)} />
              <DetailRow
                label="เวลา"
                value={
                  selected.startTime && selected.endTime
                    ? isRange(selected)
                      ? `วันแรกเริ่ม ${selected.startTime} น. · วันสุดท้ายถึง ${selected.endTime} น.`
                      : `${selected.startTime}–${selected.endTime} น.`
                    : null
                }
              />
              <DetailRow label="สถานที่" value={selected.locationLabel} />
              <DetailRow label="รัศมีที่บันทึก" value={selected.radiusLabel} />
              <DetailRow label="จำนวน" value={selected.amountLabel} />
              <DetailRow label="รายละเอียด" value={selected.detail} />
              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">สถานะ</span>
                <Badge variant={STATUS_VARIANT[selected.status] ?? "outline"} className="w-fit">
                  {selected.statusLabel}
                </Badge>
              </div>
              {selected.photos.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted-foreground">รูปภาพ/เอกสารแนบ</span>
                  <div className="flex flex-wrap gap-2">
                    {selected.photos.map((p, i) => (
                      <a key={i} href={p.url} target="_blank" rel="noopener noreferrer" title={p.label}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed/short-lived URL */}
                        <img src={p.url} alt={p.label} className="h-20 w-20 rounded-lg object-cover" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
              {canEdit && isEditable(selected) && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full gap-1.5"
                  onClick={() => {
                    setEditing(selected);
                    setSelected(null);
                  }}
                >
                  <Pencil className="h-4 w-4" /> แก้ไขใบลา
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {editing?.leave && (
        <LeaveRequestSheet
          open
          onOpenChange={(open) => !open && setEditing(null)}
          existing={{
            id: editing.id,
            leave_code: editing.leave.leaveCode,
            reason: editing.detail,
            startDate: editing.date,
            endDate: editing.endDate ?? editing.date,
            startTime: editing.startTime ?? "08:30",
            endTime: editing.endTime ?? "17:00",
            status: editing.leave.status === "cancelled" ? "rejected" : editing.leave.status,
            certUrl: editing.leave.certUrl,
          }}
          admin={{
            employeeId: editing.leave.employeeId,
            employeeName: editing.employeeName,
            hours: editing.leave.hours,
            approvedBy: editing.leave.approvedBy,
            approvedAt: editing.leave.approvedAt,
            exportedAt: editing.leave.exportedAt,
          }}
        />
      )}
    </Card>
  );
}
