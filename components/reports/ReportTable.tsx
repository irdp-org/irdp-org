"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil, Search } from "lucide-react";
import { formatThaiDate, formatThaiDateTime } from "@/lib/format-th";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LeaveRequestSheet } from "@/components/leave/LeaveRequestSheet";
import { ReportSummary, type DeptStat } from "@/components/reports/ReportClient";
import { FULL_DAY_HOURS, LEAVE_LABELS_TH } from "@/lib/leave";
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
  employeeId: string;
  employeeName: string;
  deptName: string;
  /** Hours this row adds to the summary tiles: the leave hours, or the length of the planned time for field work. */
  hours: number;
  /** When the request was filed in the system (ISO timestamp). */
  createdAt: string;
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

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "draft", label: "ฉบับร่าง" },
  { value: "submitted", label: "รออนุมัติ" },
  { value: "approved", label: "อนุมัติแล้ว" },
  { value: "rejected", label: "ไม่อนุมัติ" },
  { value: "returned", label: "ตีกลับ" },
  { value: "cancelled", label: "ยกเลิก" },
];

/** "all" | "group:leave" | "group:field" | a specific typeKey (vacation, personal, sick, offsite, wfh, ot) */
function matchesType(r: ReportRow, typeFilter: string): boolean {
  if (typeFilter === "all") return true;
  if (typeFilter === "group:leave") return r.category === "ลา";
  if (typeFilter === "group:field") return r.category !== "ลา";
  return r.typeKey === typeFilter;
}

function matchesText(r: ReportRow, needle: string): boolean {
  if (!needle) return true;
  return (
    r.employeeName.toLowerCase().includes(needle) ||
    r.typeLabel.toLowerCase().includes(needle) ||
    r.deptName.toLowerCase().includes(needle) ||
    (r.detail ?? "").toLowerCase().includes(needle)
  );
}

type SortKey = "date" | "time" | "type" | "name" | "dept" | "detail" | "status" | "created";
type SortState = { key: SortKey; dir: "asc" | "desc" };

/** What each column sorts by. Dates, times and timestamps are already in an order-preserving text form. */
const SORT_VALUE: Record<SortKey, (r: ReportRow) => string> = {
  date: (r) => `${r.date} ${r.startTime ?? ""}`,
  time: (r) => (r.startTime ? `${r.startTime}-${r.endTime ?? ""}` : ""),
  type: (r) => r.typeLabel,
  name: (r) => r.employeeName,
  dept: (r) => r.deptName,
  detail: (r) => r.detail ?? "",
  status: (r) => r.statusLabel,
  created: (r) => r.createdAt,
};
/** Columns holding Thai text, which need Thai alphabetical order rather than code-point order. */
const TEXT_SORT_KEYS: ReadonlySet<SortKey> = new Set(["type", "name", "dept", "detail", "status"]);
const THAI_COLLATOR = new Intl.Collator("th");

function SortableTh({
  col,
  label,
  sort,
  onSort,
}: {
  col: SortKey;
  label: string;
  sort: SortState;
  onSort: (col: SortKey) => void;
}) {
  const active = sort.key === col;
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      className="px-3 py-2 font-medium"
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(col)}
        title={`เรียงตาม${label}`}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded hover:text-foreground ${active ? "text-foreground" : ""}`}
      >
        {label}
        <Icon className={`h-3 w-3 ${active ? "text-primary" : "opacity-40"}`} />
      </button>
    </th>
  );
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function ReportTable({
  rows,
  canEdit = false,
  scopeLabel = "ทั้งองค์กร",
}: {
  rows: ReportRow[];
  canEdit?: boolean;
  scopeLabel?: string;
}) {
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  // Newest work date first until a header is clicked.
  const [sort, setSort] = useState<SortState>({ key: "date", dir: "desc" });
  const [selected, setSelected] = useState<ReportRow | null>(null);
  const [editing, setEditing] = useState<ReportRow | null>(null);

  const needle = q.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      rows.filter(
        (r) => matchesType(r, typeFilter) && (status === "all" || r.status === status) && matchesText(r, needle)
      ),
    [rows, typeFilter, status, needle]
  );

  const sorted = useMemo(() => {
    const value = SORT_VALUE[sort.key];
    const isText = TEXT_SORT_KEYS.has(sort.key);
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      // Blank cells go to the bottom whichever way the column is sorted.
      if (!av && !bv) return 0;
      if (!av) return 1;
      if (!bv) return -1;
      const c = isText ? THAI_COLLATOR.compare(av, bv) : av < bv ? -1 : av > bv ? 1 : 0;
      return c * sign;
    });
  }, [filtered, sort]);

  const onSort = (key: SortKey) =>
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  // Headline numbers follow the same type + search filters as the table. They count
  // approved requests unless a specific status is picked, so "ทุกสถานะ" doesn't
  // inflate the hours with drafts and rejected requests.
  const summary = useMemo(() => {
    const basisStatus = status === "all" ? "approved" : status;
    const counted = rows.filter(
      (r) => r.status === basisStatus && matchesType(r, typeFilter) && matchesText(r, needle)
    );

    const leave = counted.filter((r) => r.category === "ลา");
    const leaveHours = leave.reduce((s, r) => s + r.hours, 0);
    const byType = new Map<string, number>();
    for (const r of leave) byType.set(r.typeLabel, (byType.get(r.typeLabel) ?? 0) + r.hours);
    const chartItems: DeptStat[] = [...byType.entries()]
      .map(([name, value]) => ({ name, value: round1(value) }))
      .sort((a, b) => b.value - a.value);

    // The second tile is นอกสถานที่ unless the type filter is one of the other kinds of field work.
    const fieldKind = typeFilter === "ot" || typeFilter === "wfh" ? typeFilter : "offsite";
    const field = counted.filter((r) => r.category !== "ลา" && r.typeKey === fieldKind);
    const fieldHours = field.reduce((s, r) => s + r.hours, 0);
    // One person working off-site on one date counts as one day, however many requests cover it.
    const fieldDays = new Set(field.map((r) => `${r.employeeId}|${r.date}`)).size;

    const leaveName = LEAVE_LABELS_TH[typeFilter as LeaveCodeT] as string | undefined;
    return {
      tiles: [
        {
          label: leaveName ?? "ชั่วโมงลา",
          hours: round1(leaveHours),
          days: Number((leaveHours / FULL_DAY_HOURS).toFixed(2)),
        },
        {
          label: fieldKind === "ot" ? "นอกเวลา" : fieldKind === "wfh" ? "WFH" : "นอกสถานที่",
          hours: round1(fieldHours),
          days: fieldDays,
        },
      ],
      chartItems,
      basisLabel:
        status === "all"
          ? "นับเฉพาะที่อนุมัติแล้ว"
          : `นับเฉพาะสถานะ "${STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status}"`,
    };
  }, [rows, typeFilter, status, needle]);

  return (
    <div className="mt-5 flex flex-col gap-5">
      <ReportSummary
        tiles={summary.tiles}
        basisLabel={summary.basisLabel}
        chartTitle={`ชั่วโมงลาแยกตามประเภท — ${scopeLabel}`}
        chartItems={summary.chartItems}
      />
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
                <option value="unpaid">{LEAVE_LABELS_TH.unpaid}</option>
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
              aria-label="สถานะ"
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="all">ทุกสถานะ</option>
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          {/* Table — "จำนวน" column dropped from the grid itself (still shown
           * in the detail popup below) so the table stays readable without a
           * horizontal scrollbar on most screens. Headers sort: first click
           * ascending, second click descending. */}
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className={`w-full text-sm ${canEdit ? "min-w-[900px]" : "min-w-[850px]"}`}>
              <thead>
                <tr className="border-b border-border bg-surface text-left text-xs text-muted-foreground">
                  <SortableTh col="date" label="วันที่" sort={sort} onSort={onSort} />
                  <SortableTh col="time" label="เวลา" sort={sort} onSort={onSort} />
                  <SortableTh col="type" label="ประเภท" sort={sort} onSort={onSort} />
                  <SortableTh col="name" label="ชื่อ" sort={sort} onSort={onSort} />
                  <SortableTh col="dept" label="ฝ่าย" sort={sort} onSort={onSort} />
                  <SortableTh col="detail" label="รายละเอียด" sort={sort} onSort={onSort} />
                  <SortableTh col="status" label="สถานะ" sort={sort} onSort={onSort} />
                  <SortableTh col="created" label="ลงระบบเมื่อ" sort={sort} onSort={onSort} />
                  {canEdit && <th className="w-10 px-1 py-2" aria-label="แก้ไข" />}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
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
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                      {formatThaiDateTime(r.createdAt)}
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
                {sorted.length === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 9 : 8} className="px-3 py-6 text-center text-sm text-muted-foreground">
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
                <DetailRow label="ลงระบบเมื่อ" value={formatThaiDateTime(selected.createdAt)} />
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
    </div>
  );
}
