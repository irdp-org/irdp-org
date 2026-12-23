import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { isOversight, isDeptHead } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { FIELD_TYPE_LABELS_TH } from "@/lib/ot";
import { LEAVE_LABELS_TH, leaveDayShares, formatLeaveAmount } from "@/lib/leave";
import { WorkDiaryClient, type DiaryDay, type DiaryEntry } from "@/components/worklog/WorkDiaryClient";
import { bkkDateKey, bkkTimeHHMM, formatThaiDate } from "@/lib/format-th";
import { listAttachments } from "@/lib/attachments";

function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const from = new Date(y, m - 1, 1);
  const to = new Date(y, m, 0);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), year: y, monthNum: m };
}

function enumerateDays(from: string, to: string): string[] {
  const days: string[] = [];
  const cur = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  while (cur <= end) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setDate(cur.getDate() + 1);
  }
  return days;
}

export default async function WorkLogPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; emp?: string }>;
}) {
  const employee = await getCurrentEmployee();
  if (!employee) return null;

  const { month: monthParam, emp: empParam } = await searchParams;
  const now = new Date();
  const month = monthParam ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const { from, to } = monthBounds(month);
  const fromTs = `${from}T00:00:00+07:00`;
  const toTs = `${to}T23:59:59+07:00`;

  const supabase = await createClient();

  // ── Who can this viewer look at? ────────────────────────────────────────────
  const oversight = isOversight(employee.role);
  const deptHead = isDeptHead(employee.role);
  let pickerEmployees: { id: string; full_name: string }[] = [];
  if (oversight || deptHead) {
    let q = supabase.from("employee_directory").select("id, full_name, department_id").eq("status", "active").order("full_name");
    if (deptHead && !oversight) q = q.eq("department_id", employee.department_id ?? "");
    const { data } = await q;
    pickerEmployees = (data ?? []).map((e) => ({ id: e.id, full_name: e.full_name }));
  }
  const allowedIds = new Set([employee.id, ...pickerEmployees.map((e) => e.id)]);
  const viewingId = empParam && allowedIds.has(empParam) ? empParam : employee.id;
  const viewingSelf = viewingId === employee.id;

  // ── Fetch everything for the month ──────────────────────────────────────────
  // The diary is the person's whole day-by-day record: office hours, leave,
  // offsite/WFH (+ the check-in evidence), tasks and IT requests, trainings
  // and activities, and bookings. Each source is read with the viewer's own
  // session, so RLS decides what a head / HR sees of someone else.
  const holidayFrom = new Date(new Date(fromTs).getTime() - 40 * 86_400_000).toISOString();
  const holidayTo = new Date(new Date(toTs).getTime() + 40 * 86_400_000).toISOString();
  const [
    { data: workLogs },
    { data: fieldRows },
    { data: checkinRows },
    { data: leaveRows },
    { data: holidayRows },
    { data: ackRows },
    { data: tasksDone },
    { data: tasksGot },
    { data: itReported },
    { data: activityRows },
    { data: vanOwn },
    { data: vanPassengerRows },
    { data: roomRows },
    { data: cameraRows },
    { data: looseCheckins },
  ] = await Promise.all([
    supabase
      .from("work_logs")
      .select("id, work_date, start_time, end_time, end_auto, tasks, project_id, attachment_url")
      .eq("employee_id", viewingId)
      .gte("work_date", from)
      .lte("work_date", to),
    supabase
      .from("field_requests")
      .select("id, type, work_date, planned_start, planned_end, status, reason, ot_hours, created_at")
      .eq("employee_id", viewingId)
      .neq("status", "cancelled")
      .gte("work_date", from)
      .lte("work_date", to),
    supabase
      .from("attendance_checkins")
      .select("field_request_id, kind, happened_at, is_auto")
      .eq("employee_id", viewingId)
      .not("field_request_id", "is", null)
      .gte("happened_at", fromTs)
      .lte("happened_at", toTs),
    // Overlapping, not contained: a leave that starts last month or ends next month still has days here.
    supabase
      .from("leave_requests")
      .select("id, leave_code, start_at, end_at, hours, status, reason")
      .eq("employee_id", viewingId)
      .neq("status", "cancelled")
      .lte("start_at", toTs)
      .gte("end_at", fromTs),
    supabase.from("calendar_events").select("start_at, title").eq("type", "holiday").gte("start_at", holidayFrom).lte("start_at", holidayTo),
    supabase
      .from("day_acknowledgements")
      .select("log_date, comment, acknowledged_by, acknowledged_at")
      .eq("employee_id", viewingId)
      .gte("log_date", from)
      .lte("log_date", to),
    supabase
      .from("tasks")
      .select("id, kind, title, plan_name, it_category, completed_at")
      .eq("assignee_id", viewingId)
      .gte("completed_at", fromTs)
      .lte("completed_at", toTs),
    supabase
      .from("tasks")
      .select("id, title, due_date, created_at")
      .eq("assignee_id", viewingId)
      .eq("kind", "task")
      .neq("created_by", viewingId)
      .gte("created_at", fromTs)
      .lte("created_at", toTs),
    supabase
      .from("tasks")
      .select("id, title, it_category, status, created_at")
      .eq("created_by", viewingId)
      .eq("kind", "it_request")
      .gte("created_at", fromTs)
      .lte("created_at", toTs),
    supabase
      .from("activity_checkins")
      .select("calendar_event_id, checked_in_at, checked_out_at, auto_checked_out")
      .eq("employee_id", viewingId)
      .gte("checked_in_at", fromTs)
      .lte("checked_in_at", toTs),
    supabase
      .from("van_bookings")
      .select("id, destination, purpose, start_at, end_at")
      .eq("requester_id", viewingId)
      .eq("status", "booked")
      .gte("start_at", fromTs)
      .lte("start_at", toTs),
    supabase.from("van_passengers").select("booking_id").eq("employee_id", viewingId),
    supabase
      .from("room_bookings")
      .select("id, title, start_at, end_at")
      .eq("requester_id", viewingId)
      .eq("status", "booked")
      .gte("start_at", fromTs)
      .lte("start_at", toTs),
    supabase
      .from("camera_bookings")
      .select("id, purpose, location, start_at, end_at")
      .eq("requester_id", viewingId)
      .eq("status", "booked")
      .gte("start_at", fromTs)
      .lte("start_at", toTs),
    // Quick check-ins ("check in now, label later") that haven't been given a type yet.
    supabase
      .from("attendance_checkins")
      .select("id, happened_at, within_radius")
      .eq("employee_id", viewingId)
      .eq("kind", "in")
      .is("field_request_id", null)
      .gte("happened_at", fromTs)
      .lte("happened_at", toTs),
  ]);

  // Second round: things referenced by id from the first.
  const passengerBookingIds = (vanPassengerRows ?? []).map((p) => p.booking_id);
  const eventIds = [...new Set((activityRows ?? []).map((a) => a.calendar_event_id))];
  const [{ data: vanAsPassenger }, { data: activityEvents }] = await Promise.all([
    passengerBookingIds.length
      ? supabase
          .from("van_bookings")
          .select("id, destination, purpose, start_at, end_at")
          .in("id", passengerBookingIds)
          .eq("status", "booked")
          .gte("start_at", fromTs)
          .lte("start_at", toTs)
      : Promise.resolve({ data: [] as { id: string; destination: string | null; purpose: string | null; start_at: string; end_at: string }[] }),
    eventIds.length
      ? supabase.from("calendar_events").select("id, title, is_training").in("id", eventIds)
      : Promise.resolve({ data: [] as { id: string; title: string; is_training: boolean }[] }),
  ]);
  const eventById = new Map((activityEvents ?? []).map((e) => [e.id, e]));

  // Files attached to these diary entries (rows above were read with the viewer's own session).
  const filesByLog = await listAttachments(["worklog"], (workLogs ?? []).map((w) => w.id));

  const projectIds = [...new Set((workLogs ?? []).map((w) => w.project_id).filter(Boolean))] as string[];
  const { data: projectRows } = projectIds.length
    ? await supabase.from("projects").select("id, name").in("id", projectIds)
    : { data: [] };
  const projectNameById = new Map((projectRows ?? []).map((p) => [p.id, p.name]));

  const ackByIds = [...new Set((ackRows ?? []).map((a) => a.acknowledged_by))];
  const { data: ackByPeople } = ackByIds.length
    ? await supabase.from("employee_directory").select("id, full_name").in("id", ackByIds)
    : { data: [] };
  const ackNameById = new Map((ackByPeople ?? []).map((p) => [p.id, p.full_name]));

  // calendar_events.start_at is stored as a UTC instant (Bangkok midnight is
  // 17:00 the previous day in UTC) — slicing the raw string would key every
  // holiday to the wrong (previous) calendar day. Convert to the Bangkok
  // local date instead.
  const holidayAll = new Map((holidayRows ?? []).map((h) => [bkkDateKey(h.start_at), h.title]));
  const holidayKeys = new Set(holidayAll.keys());
  const holidayByDate = new Map([...holidayAll].filter(([k]) => k >= from && k <= to));
  const ackByDate = new Map(
    (ackRows ?? []).map((a) => [
      a.log_date,
      { comment: a.comment, acknowledgedByName: ackNameById.get(a.acknowledged_by) ?? "—", acknowledgedAt: a.acknowledged_at },
    ])
  );

  const entriesByDate = new Map<string, DiaryEntry[]>();
  function push(date: string, entry: DiaryEntry) {
    if (date < from || date > to) return;
    const list = entriesByDate.get(date) ?? [];
    list.push(entry);
    entriesByDate.set(date, list);
  }
  const hhmm = (iso: string) => bkkTimeHHMM(iso);
  const none = { projectName: null, attachmentUrl: null, status: null, editable: false } as const;

  let totalWorkedHours = 0;
  let totalOtHours = 0;
  const stats = { officeDays: new Set<string>(), leaveHours: 0, offsite: 0, wfh: 0, activities: 0, tasksDone: 0 };

  for (const w of workLogs ?? []) {
    let hours: number | null = null;
    if (w.start_time && w.end_time) {
      const [sh, sm] = w.start_time.slice(0, 5).split(":").map(Number);
      const [eh, em] = w.end_time.slice(0, 5).split(":").map(Number);
      hours = eh + em / 60 - (sh + sm / 60);
      if (hours > 0) totalWorkedHours += hours;
    }
    stats.officeDays.add(w.work_date);
    push(w.work_date, {
      id: w.id,
      kind: "worklog",
      typeLabel: "ปกติ",
      timeLabel: w.start_time && w.end_time
        ? `${w.start_time.slice(0, 5)}–${w.end_time.slice(0, 5)} น.`
        : w.start_time
          ? `${w.start_time.slice(0, 5)} น. – (ยังไม่เช็คเอ้าท์)`
          : null,
      sortKey: w.start_time?.slice(0, 5) ?? null,
      startTime: w.start_time?.slice(0, 5) ?? null,
      endTime: w.end_time?.slice(0, 5) ?? null,
      endAuto: w.end_auto,
      detail: w.tasks,
      projectName: w.project_id ? projectNameById.get(w.project_id) ?? null : null,
      attachmentUrl: w.attachment_url,
      attachments: filesByLog.get(w.id) ?? [],
      status: null,
      editable: viewingSelf,
    });
  }

  // Check-in evidence per offsite/WFH/OT record: when the person actually
  // checked in/out — separate from the time they declared (planned_start/end),
  // so a late check-in is simply shown, never treated as "late".
  const proof = new Map<string, { in: string | null; out: string | null; autoOut: boolean }>();
  for (const c of checkinRows ?? []) {
    if (!c.field_request_id) continue;
    const cur = proof.get(c.field_request_id) ?? { in: null, out: null, autoOut: false };
    if (c.kind === "in" || c.kind === "wfh_morning") cur.in = !cur.in || c.happened_at < cur.in ? c.happened_at : cur.in;
    if (c.kind === "out" || c.kind === "wfh_evening") {
      if (!cur.out || c.happened_at > cur.out) cur.out = c.happened_at;
      cur.autoOut = cur.autoOut || c.is_auto;
    }
    proof.set(c.field_request_id, cur);
  }

  for (const f of fieldRows ?? []) {
    // "OT" is only a request type the head may or may not approve — the diary says "นอกเวลา".
    const typeLabel = f.type === "ot" ? "นอกเวลา" : FIELD_TYPE_LABELS_TH[f.type as "offsite" | "wfh" | "ot"] ?? f.type;
    // Only count hours toward the monthly total once actually approved —
    // a still-pending/returned/rejected record shouldn't inflate it.
    if (f.type === "ot" && f.ot_hours && f.status === "approved") totalOtHours += f.ot_hours;
    if (f.status === "approved" || f.status === "submitted") {
      if (f.type === "offsite") stats.offsite += 1;
      if (f.type === "wfh") stats.wfh += 1;
    }
    const pr = proof.get(f.id);
    const backdated = bkkDateKey(f.created_at) > f.work_date;
    const evidence = pr?.in
      ? `เช็คอิน ${hhmm(pr.in)} น.${pr.out ? ` · เช็คเอ้าท์ ${hhmm(pr.out)} น.${pr.autoOut ? " (ระบบเช็คเอ้าท์ให้)" : ""}` : " · ยังไม่เช็คเอ้าท์"}`
      : backdated
        ? "บันทึกย้อนหลัง · ไม่มีหลักฐานเช็คอิน"
        : "ยังไม่มีหลักฐานเช็คอิน";
    push(f.work_date, {
      id: f.id,
      kind: "field",
      typeLabel,
      timeLabel: f.planned_start && f.planned_end ? `${hhmm(f.planned_start)}–${hhmm(f.planned_end)} น.` : null,
      sortKey: f.planned_start ? hhmm(f.planned_start) : pr?.in ? hhmm(pr.in) : null,
      detail: f.reason,
      evidence,
      ...none,
      status: f.status === "approved" ? null : f.status,
    });
  }

  for (const l of leaveRows ?? []) {
    const shares = leaveDayShares(l.start_at, l.end_at, holidayKeys, bkkDateKey(l.start_at) === bkkDateKey(l.end_at) ? l.hours : undefined);
    const multi = shares.length > 1 || bkkDateKey(l.start_at) !== bkkDateKey(l.end_at);
    const range = `${formatThaiDate(l.start_at, { day: "numeric", month: "short" })} – ${formatThaiDate(l.end_at, { day: "numeric", month: "short" })}`;
    for (const sh of shares) {
      if (l.status === "approved" && sh.date >= from && sh.date <= to) stats.leaveHours += sh.hours;
      push(sh.date, {
        id: `${l.id}:${sh.date}`,
        kind: "leave",
        typeLabel: LEAVE_LABELS_TH[l.leave_code],
        timeLabel: `${sh.label} · ${sh.hours} ชม.`,
        sortKey: "00:00",
        detail: [l.reason, multi ? `ช่วงลา ${range} รวม ${formatLeaveAmount(l.hours)}` : null].filter(Boolean).join(" — ") || null,
        ...none,
        status: l.status === "approved" ? null : l.status,
      });
    }
  }

  for (const c of looseCheckins ?? []) {
    push(bkkDateKey(c.happened_at), {
      id: `quick:${c.id}`,
      kind: "field",
      typeLabel: "เช็คอิน (ยังไม่ระบุประเภท)",
      timeLabel: `${hhmm(c.happened_at)} น.`,
      sortKey: hhmm(c.happened_at),
      detail: null,
      evidence: "มีเวลา ตำแหน่ง และรูปแล้ว · ยังไม่ระบุประเภทงาน (ระบุได้ที่หน้าเช็คอิน)",
      ...none,
    });
  }

  // ── งาน / แจ้งซ่อม IT ──────────────────────────────────────────────────────
  for (const t of tasksDone ?? []) {
    if (!t.completed_at) continue;
    const isIt = t.kind === "it_request";
    if (!isIt) stats.tasksDone += 1;
    push(bkkDateKey(t.completed_at), {
      id: `done:${t.id}`,
      kind: isIt ? "it" : "task",
      typeLabel: isIt ? "ปิดงานซ่อม IT" : "งานที่เสร็จ",
      timeLabel: `เสร็จ ${hhmm(t.completed_at)} น.`,
      sortKey: hhmm(t.completed_at),
      detail: t.title,
      ...none,
      projectName: isIt ? t.it_category : t.plan_name,
    });
  }
  for (const t of tasksGot ?? []) {
    push(bkkDateKey(t.created_at), {
      id: `got:${t.id}`,
      kind: "task",
      typeLabel: "ได้รับงาน",
      timeLabel: hhmm(t.created_at) + " น.",
      sortKey: hhmm(t.created_at),
      detail: `${t.title}${t.due_date ? ` (กำหนดส่ง ${formatThaiDate(`${t.due_date}T12:00:00+07:00`, { day: "numeric", month: "short" })})` : ""}`,
      ...none,
    });
  }
  for (const t of itReported ?? []) {
    push(bkkDateKey(t.created_at), {
      id: `it:${t.id}`,
      kind: "it",
      typeLabel: "แจ้งซ่อม IT",
      timeLabel: hhmm(t.created_at) + " น.",
      sortKey: hhmm(t.created_at),
      detail: t.title,
      ...none,
      projectName: t.it_category,
    });
  }

  // ── อบรม / กิจกรรมองค์กร ───────────────────────────────────────────────────
  for (const a of activityRows ?? []) {
    const ev = eventById.get(a.calendar_event_id);
    stats.activities += 1;
    push(bkkDateKey(a.checked_in_at), {
      id: `act:${a.calendar_event_id}`,
      kind: "activity",
      typeLabel: ev?.is_training ? "อบรม" : "กิจกรรม",
      timeLabel: `${hhmm(a.checked_in_at)}${a.checked_out_at ? `–${hhmm(a.checked_out_at)}` : ""} น.${a.auto_checked_out ? " (ระบบเช็คเอ้าท์ให้)" : ""}`,
      sortKey: hhmm(a.checked_in_at),
      detail: ev?.title ?? null,
      ...none,
    });
  }

  // ── การจอง ─────────────────────────────────────────────────────────────────
  const timeRange = (start: string, end: string) =>
    bkkDateKey(start) === bkkDateKey(end) ? `${hhmm(start)}–${hhmm(end)} น.` : `${hhmm(start)} น. (ถึง ${formatThaiDate(end, { day: "numeric", month: "short" })})`;
  for (const v of vanOwn ?? []) {
    push(bkkDateKey(v.start_at), { id: `van:${v.id}`, kind: "booking", typeLabel: "จองรถตู้", timeLabel: timeRange(v.start_at, v.end_at), sortKey: hhmm(v.start_at), detail: [v.destination, v.purpose].filter(Boolean).join(" — ") || null, ...none });
  }
  for (const v of vanAsPassenger ?? []) {
    if ((vanOwn ?? []).some((o) => o.id === v.id)) continue;
    push(bkkDateKey(v.start_at), { id: `vanp:${v.id}`, kind: "booking", typeLabel: "ร่วมเดินทางรถตู้", timeLabel: timeRange(v.start_at, v.end_at), sortKey: hhmm(v.start_at), detail: [v.destination, v.purpose].filter(Boolean).join(" — ") || null, ...none });
  }
  for (const r of roomRows ?? []) {
    push(bkkDateKey(r.start_at), { id: `room:${r.id}`, kind: "booking", typeLabel: "จองห้องประชุม", timeLabel: timeRange(r.start_at, r.end_at), sortKey: hhmm(r.start_at), detail: r.title, ...none });
  }
  for (const c of cameraRows ?? []) {
    push(bkkDateKey(c.start_at), { id: `cam:${c.id}`, kind: "booking", typeLabel: "จองกล้อง", timeLabel: timeRange(c.start_at, c.end_at), sortKey: hhmm(c.start_at), detail: [c.purpose, c.location].filter(Boolean).join(" — ") || null, ...none });
  }

  const days: DiaryDay[] = enumerateDays(from, to)
    .map((date) => {
      const d = new Date(`${date}T00:00:00`);
      const dow = d.getDay();
      return {
        date,
        isWeekend: dow === 0 || dow === 6,
        holidayName: holidayByDate.get(date) ?? null,
        entries: (entriesByDate.get(date) ?? []).sort((x, y) => (x.sortKey ?? "99:99").localeCompare(y.sortKey ?? "99:99")),
        ack: ackByDate.get(date) ?? null,
      };
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  const canAcknowledge = !viewingSelf && (oversight || deptHead);
  const viewingName = viewingSelf ? employee.full_name : pickerEmployees.find((e) => e.id === viewingId)?.full_name ?? "";

  return (
    <div>
      <PageHeader
        title="บันทึกเวลาทำงาน"
        description="สมุดบันทึกประจำวันของพนักงาน — เวลาทำงาน การลา นอกสถานที่/WFH งานที่ทำ แจ้งซ่อม IT อบรม/กิจกรรม และการจอง รวมไว้ในที่เดียว"
      />
      <div className="px-4 md:px-6">
        <WorkDiaryClient
          month={month}
          viewingId={viewingId}
          viewingName={viewingName}
          viewingSelf={viewingSelf}
          employees={pickerEmployees}
          days={days}
          totalWorkedHours={Math.round(totalWorkedHours * 100) / 100}
          // The employee's own diary doesn't headline นอกเวลา/OT — it depends on the head's approval.
          totalOtHours={viewingSelf ? 0 : Math.round(totalOtHours * 100) / 100}
          summary={{
            officeDays: stats.officeDays.size,
            leaveDays: Math.round((stats.leaveHours / 7.5) * 100) / 100,
            offsite: stats.offsite,
            wfh: stats.wfh,
            activities: stats.activities,
            tasksDone: stats.tasksDone,
          }}
          canAcknowledge={canAcknowledge}
        />
      </div>
    </div>
  );
}
