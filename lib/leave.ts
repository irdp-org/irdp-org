import { eachDayOfInterval, format, isWeekend, parseISO } from "date-fns";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { bkkDateKey, bkkTimeHHMM } from "@/lib/format-th";
import type { Database } from "@/lib/database.types";

const TZ = "Asia/Bangkok";
export const WORK_START = "08:30";
export const WORK_END = "17:00";
const LUNCH_START = "12:00";
const LUNCH_END = "13:00";
export const FULL_DAY_HOURS = 7.5;

/** Every leave type a request can carry. `unpaid` (ลาไม่รับเงินเดือน, 0079/0080) has no
 * entitlement and is never deducted from a balance — fn_recompute_leave_balance only
 * counts sick/personal/vacation — but HR still needs its days for payroll. */
export const LEAVE_CODES = ["sick", "personal", "vacation", "unpaid"] as const;
/** Types with a yearly entitlement (leave_balances rows). */
export const BALANCE_LEAVE_CODES = ["sick", "personal", "vacation"] as const;
export function deductsBalance(code: string): boolean {
  return (BALANCE_LEAVE_CODES as readonly string[]).includes(code);
}

export const leaveRequestSchema = z
  .object({
    leaveCode: z.enum(LEAVE_CODES),
    startDate: z.string().min(1, "กรุณาเลือกวันที่เริ่ม"),
    endDate: z.string().min(1, "กรุณาเลือกวันที่สิ้นสุด"),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, "รูปแบบเวลาไม่ถูกต้อง"),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, "รูปแบบเวลาไม่ถูกต้อง"),
    reason: z.string().max(500).optional(),
  })
  .refine((v) => v.leaveCode !== "unpaid" || (v.reason ?? "").trim().length >= 3, {
    message: "ลาไม่รับเงินเดือน กรุณาระบุเหตุผลการลา",
    path: ["reason"],
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "วันสิ้นสุดต้องไม่ก่อนวันเริ่ม",
    path: ["endDate"],
  })
  .refine((v) => v.startTime >= WORK_START && v.startTime <= WORK_END, {
    message: `เวลาเริ่มต้องอยู่ระหว่าง ${WORK_START}-${WORK_END}`,
    path: ["startTime"],
  })
  .refine((v) => v.endTime >= WORK_START && v.endTime <= WORK_END, {
    message: `เวลาสิ้นสุดต้องอยู่ระหว่าง ${WORK_START}-${WORK_END}`,
    path: ["endTime"],
  })
  .refine((v) => v.startDate !== v.endDate || v.endTime > v.startTime, {
    message: "เวลาสิ้นสุดต้องหลังเวลาเริ่ม",
    path: ["endTime"],
  });

export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;

function toUtcIso(dateStr: string, timeStr: string): string {
  return fromZonedTime(`${dateStr}T${timeStr}:00`, TZ).toISOString();
}

/** Picked date(s) + time(s) map straight onto start_at/end_at — no more
 * day-part branching, the literal picked times are the timestamps. */
export function leaveDateRangeToTimestamps(
  startDate: string,
  endDate: string,
  startTime: string,
  endTime: string
): { startAt: string; endAt: string } {
  return { startAt: toUtcIso(startDate, startTime), endAt: toUtcIso(endDate, endTime) };
}

function minutesOfDay(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

const WORK_START_MIN = minutesOfDay(WORK_START);
const WORK_END_MIN = minutesOfDay(WORK_END);
const LUNCH_START_MIN = minutesOfDay(LUNCH_START);
const LUNCH_END_MIN = minutesOfDay(LUNCH_END);

/** Hours within a single day's [startTime, endTime) window, clamped to
 * 08:30-17:00 and with any 12:00-13:00 lunch overlap subtracted — same
 * lunch-deduction shape as fn_compute_ot in 0003_business_logic.sql,
 * reimplemented separately here since OT and leave are different concerns. */
function singleDayHours(startTime: string, endTime: string): number {
  const s = Math.max(minutesOfDay(startTime), WORK_START_MIN);
  const e = Math.min(minutesOfDay(endTime), WORK_END_MIN);
  const gross = Math.max(0, e - s);
  const lunchOverlap = Math.max(0, Math.min(e, LUNCH_END_MIN) - Math.max(s, LUNCH_START_MIN));
  return Math.max(0, gross - lunchOverlap) / 60;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Single source of truth for "how many hours does this request cost" — the
 * DB only auto-computes balances/quotas (leave_balance_view,
 * fn_recompute_leave_balance), never the hours of one new request, so this
 * stays app-side per the schema's own design (see leave_requests.hours
 * comment in 0001_init.sql).
 *
 * Per IRDP_System_Architecture.md §6.1, leave is free-form hours within
 * 08:30-17:00, not restricted to fixed full/half-day shapes. For a
 * multi-day range, the first and last day use the picked start/end time
 * (always counted, even if that day happens to land on a weekend — the
 * user deliberately picked a time on it); any days in between are
 * automatically full days (7.5h), excluding weekends and
 * calendar_events(type='holiday') — confirmed with the user rather than
 * counting every calendar day.
 */
export async function computeLeaveHours(
  supabase: SupabaseClient<Database>,
  { startDate, endDate, startTime, endTime }: { startDate: string; endDate: string; startTime: string; endTime: string }
): Promise<number> {
  if (startDate === endDate) {
    return round2(singleDayHours(startTime, endTime));
  }

  const firstDayHours = singleDayHours(startTime, WORK_END);
  const lastDayHours = singleDayHours(WORK_START, endTime);

  const allDays = eachDayOfInterval({ start: parseISO(startDate), end: parseISO(endDate) });
  const middleDays = allDays.slice(1, -1).filter((d) => !isWeekend(d));

  let middleHours = 0;
  if (middleDays.length > 0) {
    const { data: holidays } = await supabase
      .from("calendar_events")
      .select("start_at")
      .eq("type", "holiday")
      .gte("start_at", toUtcIso(startDate, "00:00"))
      .lte("start_at", toUtcIso(endDate, "23:59"));

    const holidayDates = new Set(
      (holidays ?? []).map((h) => formatInTimeZone(new Date(h.start_at), TZ, "yyyy-MM-dd"))
    );
    const workingMiddleDays = middleDays.filter((d) => !holidayDates.has(format(d, "yyyy-MM-dd")));
    middleHours = workingMiddleDays.length * FULL_DAY_HOURS;
  }

  return round2(firstDayHours + middleHours + lastDayHours);
}

/** How many days back a leave may start (retroactive leave). HR/admin can go further. */
export const LEAVE_BACKDATE_DAYS = 30;

/** Earliest allowed start date (Bangkok yyyy-MM-dd) for someone filing leave today. */
export function earliestLeaveDate(todayKey: string): string {
  const d = new Date(`${todayKey}T12:00:00+07:00`);
  d.setUTCDate(d.getUTCDate() - LEAVE_BACKDATE_DAYS);
  return bkkDateKey(d);
}

export type LeaveDayShare = {
  /** Bangkok calendar day, yyyy-MM-dd. */
  date: string;
  hours: number;
  /** "เต็มวัน" or "13:00–17:00" — what to print for that day. */
  label: string;
};

const isWeekendKey = (key: string) => {
  const dow = new Date(`${key}T12:00:00+07:00`).getUTCDay();
  // 12:00 Bangkok = 05:00 UTC, same calendar day → getUTCDay is the Bangkok weekday.
  return dow === 0 || dow === 6;
};

/**
 * Splits one leave request over the days it covers, with the same rule as
 * computeLeaveHours: the first and last day are always counted (partial hours
 * from the picked times); days between them count as full days (7.5h) unless
 * they're a weekend or a holiday. `holidayKeys` = Bangkok yyyy-MM-dd of holidays.
 * Used by the work diary so a 24–29 Dec leave shows on every leave day, not
 * just the first.
 */
export function leaveDayShares(startAt: string, endAt: string, holidayKeys: Set<string>, totalHours?: number): LeaveDayShare[] {
  const startKey = bkkDateKey(startAt);
  const endKey = bkkDateKey(endAt);
  const startTime = bkkTimeHHMM(startAt);
  const endTime = bkkTimeHHMM(endAt);

  if (startKey === endKey) {
    const h = totalHours ?? round2(singleDayHours(startTime, endTime));
    const whole = Math.abs(h - FULL_DAY_HOURS) < 0.01;
    return [{ date: startKey, hours: h, label: whole ? "เต็มวัน" : `${startTime}–${endTime} น.` }];
  }

  const out: LeaveDayShare[] = [];
  const firstHours = round2(singleDayHours(startTime, WORK_END));
  out.push({ date: startKey, hours: firstHours, label: Math.abs(firstHours - FULL_DAY_HOURS) < 0.01 ? "เต็มวัน" : `${startTime}–${WORK_END} น.` });

  const cur = new Date(`${startKey}T12:00:00+07:00`);
  const last = new Date(`${endKey}T12:00:00+07:00`);
  for (cur.setUTCDate(cur.getUTCDate() + 1); cur < last; cur.setUTCDate(cur.getUTCDate() + 1)) {
    const key = bkkDateKey(cur);
    if (isWeekendKey(key) || holidayKeys.has(key)) continue;
    out.push({ date: key, hours: FULL_DAY_HOURS, label: "เต็มวัน" });
  }

  const lastHours = round2(singleDayHours(WORK_START, endTime));
  out.push({ date: endKey, hours: lastHours, label: Math.abs(lastHours - FULL_DAY_HOURS) < 0.01 ? "เต็มวัน" : `${WORK_START}–${endTime} น.` });
  return out;
}

/** "30 ชม. (4 วัน)" — hours plus the same amount in 7.5-hour working days,
 * so readers don't have to divide. Whole days print without decimals
 * ("2 วัน"), part days up to 2 decimals ("1.5 วัน", "0.47 วัน"). */
export function formatLeaveAmount(hours: number): string {
  const days = Number((hours / FULL_DAY_HOURS).toFixed(2));
  return `${hours} ชม. (${days} วัน)`;
}

export const LEAVE_LABELS_TH: Record<Database["public"]["Enums"]["leave_code_t"], string> = {
  sick: "ลาป่วย",
  personal: "ลากิจ",
  vacation: "ลาพักร้อน",
  unpaid: "ลาไม่รับเงินเดือน",
};

export const LEAVE_STATUS_LABELS_TH: Record<
  Database["public"]["Enums"]["request_status_t"],
  string
> = {
  draft: "ฉบับร่าง",
  submitted: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
  rejected: "ปฏิเสธ",
  returned: "ตีกลับให้แก้ไข",
  cancelled: "ยกเลิกแล้ว",
};
