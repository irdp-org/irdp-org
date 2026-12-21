"use client";

import { useMemo, useState } from "react";
import { Bus, ExternalLink, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shell/EmptyState";
import { GenerateDocButton } from "./GenerateDocButton";
import { PrintFormLink } from "@/components/print/PrintFormLink";
import { BookingApprovalBadge } from "./BookingApprovalBadge";
import { generateVanDoc } from "@/app/(app)/booking/actions";
import { bkkDateKey } from "@/lib/format-th";
import { cn } from "@/lib/utils";
import type { VanBookingRow } from "./VanBookingClient";

const PAGE_SIZE = 20;

function fmtRange(startAt: string, endAt: string) {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const date = (d: Date) =>
    d.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" });
  const time = (d: Date) =>
    d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
  if (bkkDateKey(start) === bkkDateKey(end)) return `${date(start)} · ${time(start)}–${time(end)}`;
  return `${date(start)} ${time(start)} – ${date(end)} ${time(end)}`;
}

/** Past + future van bookings: search, "mine / everyone", per-year filter, and a
 * running count for the signed-in user. Documents can be (re)issued from here
 * for reimbursement. */
export function VanBookingHistory({
  rows,
  currentEmployeeId,
}: {
  rows: VanBookingRow[];
  currentEmployeeId: string;
}) {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [year, setYear] = useState("all");
  const [query, setQuery] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const thisYear = bkkDateKey(new Date()).slice(0, 4);
  const mineBooked = useMemo(
    () => rows.filter((r) => r.requester_id === currentEmployeeId && r.status === "booked"),
    [rows, currentEmployeeId]
  );
  const mineThisYear = mineBooked.filter((r) => bkkDateKey(r.start_at).slice(0, 4) === thisYear).length;

  const years = useMemo(
    () => [...new Set(rows.map((r) => bkkDateKey(r.start_at).slice(0, 4)))].sort().reverse(),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (scope === "mine" ? r.requester_id === currentEmployeeId : true))
      .filter((r) => (showCancelled ? true : r.status === "booked"))
      .filter((r) => (year === "all" ? true : bkkDateKey(r.start_at).slice(0, 4) === year))
      .filter((r) => {
        if (!q) return true;
        const hay = [r.destination, r.purpose, r.requester_name, r.other_expense, ...r.passengers.map((p) => p.full_name)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (a.start_at < b.start_at ? 1 : -1));
  }, [rows, scope, year, query, showCancelled, currentEmployeeId]);

  const reset = () => setLimit(PAGE_SIZE);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-border bg-surface px-4 py-3">
          <p className="text-xs text-muted-foreground">ฉันจองแล้วทั้งหมด</p>
          <p className="text-2xl font-semibold text-foreground">
            {mineBooked.length} <span className="text-sm font-normal text-muted-foreground">ครั้ง</span>
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-surface px-4 py-3">
          <p className="text-xs text-muted-foreground">ปีนี้</p>
          <p className="text-2xl font-semibold text-foreground">
            {mineThisYear} <span className="text-sm font-normal text-muted-foreground">ครั้ง</span>
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex rounded-xl border border-border bg-surface p-1 text-sm">
          {(
            [
              ["mine", "การจองของฉัน"],
              ["all", "ทั้งหมด"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setScope(v);
                reset();
              }}
              className={cn(
                "flex-1 rounded-lg px-3 py-1.5 font-medium transition-colors",
                scope === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
            placeholder="ค้นหา ปลายทาง / วัตถุประสงค์ / ชื่อผู้จอง / ผู้ร่วมเดินทาง"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              reset();
            }}
            className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            aria-label="ปี"
          >
            <option value="all">ทุกปี</option>
            {years.map((y) => (
              <option key={y} value={y}>
                พ.ศ. {Number(y) + 543}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={(e) => {
                setShowCancelled(e.target.checked);
                reset();
              }}
            />
            แสดงที่ยกเลิก
          </label>
          <span className="ml-auto text-xs text-muted-foreground">พบ {filtered.length} รายการ</span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={Bus} title="ไม่พบการจอง" description="ลองเปลี่ยนคำค้นหาหรือตัวกรอง" />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.slice(0, limit).map((b) => {
            const expenses = [b.has_tollway ? "ค่าทางด่วน" : "", b.has_fuel ? "ค่าน้ำมัน" : "", b.other_expense ?? ""].filter(Boolean);
            const mine = b.requester_id === currentEmployeeId;
            return (
              <div
                key={b.id}
                className={cn("rounded-xl border border-border bg-surface px-4 py-3", b.status === "cancelled" && "opacity-60")}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{fmtRange(b.start_at, b.end_at)}</p>
                    <p className="truncate text-sm text-foreground">{b.destination || b.purpose || "-"}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {b.status === "cancelled" && <Badge variant="outline" className="text-xs">ยกเลิก</Badge>}
                    {b.status === "booked" && <BookingApprovalBadge status={b.approval_status} />}
                    {mine && <Badge variant="secondary" className="text-xs">ฉัน</Badge>}
                  </div>
                </div>
                <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {!mine && <p>ผู้จอง: {b.requester_name}</p>}
                  {b.destination && b.purpose && <p>วัตถุประสงค์: {b.purpose}</p>}
                  {b.passengers.length > 0 && <p>ผู้ร่วมเดินทาง: {b.passengers.map((p) => p.full_name).join(", ")}</p>}
                </div>
                {expenses.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {expenses.map((e) => (
                      <Badge key={e} variant="outline" className="text-[10px]">{e}</Badge>
                    ))}
                  </div>
                )}
                {b.status === "booked" && (
                  <div className="mt-2 flex items-center gap-1">
                    <PrintFormLink href={`/print/van/${b.id}`} label="พิมพ์ใบจองรถ" />
                    <GenerateDocButton id={b.id} generate={generateVanDoc} label="ออกใบจองรถ" />
                    {b.generated_doc_url && (
                      <a
                        href={b.generated_doc_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-primary hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> เปิดเอกสารที่ออกไว้
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {filtered.length > limit && (
            <Button variant="outline" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
              แสดงเพิ่ม ({filtered.length - limit})
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
