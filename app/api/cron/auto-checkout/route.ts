import { NextResponse, type NextRequest } from "next/server";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";
import { writeActivityCheckoutRecords } from "@/lib/activity-checkout";

export const dynamic = "force-dynamic";

const TZ = "Asia/Bangkok";
const WORK_END = "17:00";
const LOOKBACK_DAYS = 30;

function isAuthorized(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  return !!cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

const at = (date: string, hhmm: string) => fromZonedTime(`${date}T${hhmm}:00`, TZ);
const thDate = (date: string) =>
  new Date(`${date}T00:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
const hhmm = (d: Date | string) => formatInTimeZone(d, TZ, "HH:mm");

type Action = {
  kind: "field" | "worklog" | "activity" | "ot_left_open";
  id: string;
  employee_id: string;
  work_date: string;
  type?: string;
  check_in: string | null;
  check_out: string | null;
};

/**
 * Nightly auto check-out (vercel.json: 17:05 UTC = 00:05 Bangkok). Closes
 * anything still checked-in from a day that has already ended:
 *   offsite / WFH field records → 17:00 that day (only if checked in before 17:00)
 *   OT field records             → the requested planned_end, if it's after the
 *                                  check-in; otherwise left open and the dept
 *                                  head is told once
 *   quick work check-in (work_logs) → end_time 17:00 (if started before 17:00)
 *   org-activity check-ins       → the activity's end time, with the same
 *                                  work-log/training-history side effects as a
 *                                  manual check-out
 * Every auto value is flagged (is_auto / end_auto / auto_checked_out) so
 * approvers can tell it apart from a real tap. Idempotent: only rows still
 * open are touched. `?dry=1` reports what it would do without writing.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const dry = request.nextUrl.searchParams.get("dry") === "1";

  const admin = createAdminClient();
  const now = new Date();
  const today = formatInTimeZone(now, TZ, "yyyy-MM-dd");
  const todayStart = at(today, "00:00");
  const fromDate = formatInTimeZone(new Date(now.getTime() - LOOKBACK_DAYS * 86400000), TZ, "yyyy-MM-dd");

  const actions: Action[] = [];
  const errors: string[] = [];
  // One summary notification per employee instead of one per record.
  const messages = new Map<string, string[]>();
  const addMessage = (employeeId: string, line: string) => {
    const list = messages.get(employeeId) ?? [];
    list.push(line);
    messages.set(employeeId, list);
  };

  // ── 1) field requests (offsite / wfh / ot) ────────────────────────────────
  const { data: requests } = await admin
    .from("field_requests")
    .select("id, employee_id, type, work_date, planned_end, location_id, status")
    .gte("work_date", fromDate)
    .lt("work_date", today)
    .not("status", "in", "(cancelled,rejected)");

  const requestIds = (requests ?? []).map((r) => r.id);
  const { data: checkins } = requestIds.length
    ? await admin
        .from("attendance_checkins")
        .select("field_request_id, kind, happened_at")
        .in("field_request_id", requestIds)
        .in("kind", ["in", "out"])
    : { data: [] };

  const otLeftOpen: { id: string; employee_id: string; work_date: string }[] = [];

  for (const r of requests ?? []) {
    const mine = (checkins ?? []).filter((c) => c.field_request_id === r.id);
    const ins = mine.filter((c) => c.kind === "in").map((c) => c.happened_at).sort();
    if (ins.length === 0 || mine.some((c) => c.kind === "out")) continue;
    const inAt = new Date(ins[0]);

    let outAt: Date | null = null;
    if (r.type === "ot") {
      if (r.planned_end && new Date(r.planned_end) > inAt) outAt = new Date(r.planned_end);
    } else {
      const end = at(r.work_date, WORK_END);
      if (inAt < end) outAt = end;
    }

    if (!outAt) {
      if (r.type === "ot") {
        otLeftOpen.push({ id: r.id, employee_id: r.employee_id, work_date: r.work_date });
        actions.push({ kind: "ot_left_open", id: r.id, employee_id: r.employee_id, work_date: r.work_date, type: r.type, check_in: hhmm(inAt), check_out: null });
      }
      continue;
    }

    actions.push({ kind: "field", id: r.id, employee_id: r.employee_id, work_date: r.work_date, type: r.type, check_in: hhmm(inAt), check_out: hhmm(outAt) });
    if (dry) continue;

    const { error } = await admin.from("attendance_checkins").insert({
      employee_id: r.employee_id,
      field_request_id: r.id,
      location_id: r.location_id,
      kind: "out",
      happened_at: outAt.toISOString(),
      is_auto: true,
    });
    if (error) {
      errors.push(`field ${r.id}: ${error.message}`);
      continue;
    }
    // Same as a manual check-out (stampPlannedTime): fill planned_end only if
    // empty, which drives the OT computation trigger for offsite records.
    const { error: peError } = await admin
      .from("field_requests")
      .update({ planned_end: outAt.toISOString() })
      .eq("id", r.id)
      .neq("status", "approved") // approved hours were decided at approval — never recompute them
      .is("planned_end", null);
    if (peError) errors.push(`planned_end ${r.id}: ${peError.message}`);

    const label = r.type === "wfh" ? "WFH" : r.type === "ot" ? "นอกเวลา" : "นอกสถานที่";
    addMessage(r.employee_id, `${label} ${thDate(r.work_date)} → เช็คเอ้าท์ ${hhmm(outAt)} น.`);
  }

  // ── 2) quick work check-ins (work_logs) ──────────────────────────────────
  const { data: openLogs } = await admin
    .from("work_logs")
    .select("id, employee_id, work_date, start_time")
    .gte("work_date", fromDate)
    .lt("work_date", today)
    .not("start_time", "is", null)
    .is("end_time", null);

  for (const l of openLogs ?? []) {
    const start = (l.start_time ?? "").slice(0, 5);
    if (!start || start >= WORK_END) continue;
    actions.push({ kind: "worklog", id: l.id, employee_id: l.employee_id, work_date: l.work_date, check_in: start, check_out: WORK_END });
    if (dry) continue;
    const { error } = await admin
      .from("work_logs")
      .update({ end_time: WORK_END, end_auto: true })
      .eq("id", l.id)
      .is("end_time", null);
    if (error) {
      errors.push(`worklog ${l.id}: ${error.message}`);
      continue;
    }
    addMessage(l.employee_id, `เข้างาน ${thDate(l.work_date)} → เช็คเอ้าท์ ${WORK_END} น.`);
  }

  // ── 3) org-activity check-ins ─────────────────────────────────────────────
  const { data: openActivity } = await admin
    .from("activity_checkins")
    .select("id, employee_id, calendar_event_id, checked_in_at, location")
    .is("checked_out_at", null)
    .gte("checked_in_at", at(fromDate, "00:00").toISOString())
    .lt("checked_in_at", todayStart.toISOString());

  const eventIds = [...new Set((openActivity ?? []).map((a) => a.calendar_event_id))];
  const { data: events } = eventIds.length
    ? await admin
        .from("calendar_events")
        .select("id, title, start_at, end_at, is_training, organizer, instructor")
        .in("id", eventIds)
    : { data: [] };
  const eventById = new Map((events ?? []).map((e) => [e.id, e]));

  for (const a of openActivity ?? []) {
    const ev = eventById.get(a.calendar_event_id);
    if (!ev) continue;
    const checkinDate = formatInTimeZone(a.checked_in_at, TZ, "yyyy-MM-dd");
    const outAt = ev.end_at ? new Date(ev.end_at) : at(checkinDate, WORK_END);
    // Only activities that are over, and never "out" before "in".
    if (outAt >= todayStart || outAt <= new Date(a.checked_in_at)) continue;

    actions.push({ kind: "activity", id: a.id, employee_id: a.employee_id, work_date: checkinDate, type: ev.title, check_in: hhmm(a.checked_in_at), check_out: hhmm(outAt) });
    if (dry) continue;

    const { data: claimed, error } = await admin
      .from("activity_checkins")
      .update({ checked_out_at: outAt.toISOString(), auto_checked_out: true })
      .eq("id", a.id)
      .is("checked_out_at", null)
      .select("id")
      .maybeSingle();
    if (error) {
      errors.push(`activity ${a.id}: ${error.message}`);
      continue;
    }
    if (!claimed) continue;
    await writeActivityCheckoutRecords(admin, {
      employeeId: a.employee_id,
      event: ev,
      checkin: { checked_in_at: a.checked_in_at, location: a.location },
      checkedOutAt: outAt.toISOString(),
      auto: true,
    });
    addMessage(a.employee_id, `กิจกรรม "${ev.title}" → เช็คเอ้าท์ ${hhmm(outAt)} น.`);
  }

  if (!dry) {
    for (const [employeeId, lines] of messages) {
      await notify({
        userId: employeeId,
        type: "auto_checkout",
        title: "ระบบเช็คเอ้าท์ให้อัตโนมัติ",
        body: `คุณลืมเช็คเอ้าท์: ${lines.join(" · ")} — ถ้าเวลาไม่ถูกต้อง แก้ไขในบันทึกเวลา/คำขอ หรือแจ้งหัวหน้า`,
        link: "/worklog",
      });
    }

    // OT with no usable end time: tell the dept head(s) once per record.
    if (otLeftOpen.length) {
      const empIds = [...new Set(otLeftOpen.map((o) => o.employee_id))];
      const { data: emps } = await admin.from("employees").select("id, full_name, department_id").in("id", empIds);
      const deptIds = [...new Set((emps ?? []).map((e) => e.department_id).filter(Boolean) as string[])];
      const { data: heads } = deptIds.length
        ? await admin.from("employees").select("id, department_id").eq("role", "dept_head").eq("status", "active").in("department_id", deptIds)
        : { data: [] };
      for (const o of otLeftOpen) {
        const link = `/field?tab=approvals&r=${o.id}`;
        const { count } = await admin.from("notifications").select("id", { count: "exact", head: true }).eq("type", "ot_missing_checkout").eq("link", link);
        if (count) continue;
        const emp = (emps ?? []).find((e) => e.id === o.employee_id);
        for (const h of (heads ?? []).filter((h) => h.department_id === emp?.department_id)) {
          await notify({
            userId: h.id,
            type: "ot_missing_checkout",
            title: "OT ไม่ได้เช็คเอ้าท์",
            body: `${emp?.full_name ?? "พนักงาน"} เช็คอิน OT วันที่ ${thDate(o.work_date)} แต่ไม่ได้เช็คเอ้าท์ และไม่มีเวลาสิ้นสุดที่ขอไว้ — กรุณาตรวจสอบ`,
            link,
          });
        }
      }
    }
  }

  return NextResponse.json({
    ok: errors.length === 0,
    dry,
    today,
    counts: {
      field: actions.filter((a) => a.kind === "field").length,
      worklog: actions.filter((a) => a.kind === "worklog").length,
      activity: actions.filter((a) => a.kind === "activity").length,
      ot_left_open: otLeftOpen.length,
    },
    actions,
    errors,
  });
}
