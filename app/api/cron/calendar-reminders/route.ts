import { NextResponse, type NextRequest } from "next/server";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";

export const dynamic = "force-dynamic";

const TZ = "Asia/Bangkok";
const DIGEST_TYPE = "tomorrow_digest";

function isAuthorized(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  return !!cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isWeekend = (key: string) => {
  const dow = new Date(`${key}T12:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
};
const dayLabel = (key: string) =>
  new Date(`${key}T12:00:00+07:00`).toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
const hm = (iso: string) => formatInTimeZone(iso, TZ, "HH:mm");
const dayOf = (iso: string) => formatInTimeZone(iso, TZ, "yyyy-MM-dd");

type Item = { day: string; sort: string; text: string; kind: "booking" | "calendar" };

/**
 * End-of-day digest (vercel.json 08:00 UTC = 15:00 Bangkok, before people
 * leave): everything coming up on the next working day, one notification per
 * person instead of one per event.
 *
 * Window: from tomorrow through the next working day — so Friday covers
 * Sat/Sun/Mon and the day before a holiday also covers the day after it. On a
 * weekend or holiday nothing is sent (the last working day already covered it).
 *
 * Who gets what:
 *  - van booking → requester + every passenger
 *  - room / camera booking → requester
 *  - org calendar (holiday, meeting, merit, activity/outing) → every active employee
 *  - department calendar → that department
 *  - admin + HR → everything above, in one digest
 * Leave (personal calendar) is not included. Safe to re-run: anyone already
 * sent today's digest is skipped. `?dry=1` returns the digests without sending.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const dry = request.nextUrl.searchParams.get("dry") === "1";
  const admin = createAdminClient();

  const today = formatInTimeZone(new Date(), TZ, "yyyy-MM-dd");

  // Holidays (org all-day "holiday" events) in the next 3 weeks, to work out
  // what counts as a working day.
  const { data: holidayRows } = await admin
    .from("calendar_events")
    .select("start_at, end_at")
    .eq("type", "holiday")
    .eq("scope", "org")
    .gte("end_at", fromZonedTime(`${today}T00:00:00`, TZ).toISOString())
    .lte("start_at", fromZonedTime(`${addDays(today, 21)}T23:59:59`, TZ).toISOString());
  const holidays = new Set<string>();
  for (const h of holidayRows ?? []) {
    const last =
      h.end_at && Date.parse(h.end_at) > Date.parse(h.start_at)
        ? dayOf(new Date(Date.parse(h.end_at) - 1).toISOString())
        : dayOf(h.start_at);
    for (let k = dayOf(h.start_at), i = 0; k <= last && i < 31; k = addDays(k, 1), i++) {
      holidays.add(k);
    }
  }
  const isWorkday = (k: string) => !isWeekend(k) && !holidays.has(k);

  if (!isWorkday(today) && !dry) {
    return NextResponse.json({ ok: true, skipped: "today is not a working day", today });
  }

  let lastDay = addDays(today, 1);
  for (let i = 0; i < 14 && !isWorkday(lastDay); i++) lastDay = addDays(lastDay, 1);
  const firstDay = addDays(today, 1);
  const windowStart = fromZonedTime(`${firstDay}T00:00:00`, TZ).toISOString();
  const windowEnd = fromZonedTime(`${addDays(lastDay, 1)}T00:00:00`, TZ).toISOString();
  const multiDay = firstDay !== lastDay;

  const [{ data: people }, { data: rooms }, { data: vans }, { data: roomBookings }, { data: cameras }, { data: events }] = await Promise.all([
    admin.from("employees").select("id, full_name, role, department_id").eq("status", "active"),
    admin.from("rooms").select("id, name"),
    admin.from("van_bookings").select("id, requester_id, destination, purpose, start_at, end_at").eq("status", "booked").gte("start_at", windowStart).lt("start_at", windowEnd),
    admin.from("room_bookings").select("id, requester_id, room_id, title, start_at, end_at").eq("status", "booked").gte("start_at", windowStart).lt("start_at", windowEnd),
    admin.from("camera_bookings").select("id, requester_id, location, purpose, start_at, end_at").eq("status", "booked").gte("start_at", windowStart).lt("start_at", windowEnd),
    admin
      .from("calendar_events")
      .select("id, title, type, scope, department_id, start_at, end_at, all_day, source_module")
      .in("scope", ["org", "dept"])
      .in("type", ["holiday", "meeting", "merit", "activity"])
      .gte("start_at", windowStart)
      .lt("start_at", windowEnd),
  ]);

  const active = people ?? [];
  const nameOf = new Map(active.map((p) => [p.id, p.full_name]));
  const roomName = new Map((rooms ?? []).map((r) => [r.id, r.name]));
  const staffIds = active.filter((p) => p.role === "admin" || p.role === "hr").map((p) => p.id);
  const activeIds = new Set(active.map((p) => p.id));

  const vanIds = (vans ?? []).map((v) => v.id);
  const { data: pax } = vanIds.length
    ? await admin.from("van_passengers").select("booking_id, employee_id").in("booking_id", vanIds)
    : { data: [] };

  const perUser = new Map<string, Item[]>();
  const give = (userId: string, item: Item) => {
    if (!activeIds.has(userId)) return;
    const list = perUser.get(userId) ?? [];
    if (!list.some((x) => x.text === item.text && x.day === item.day)) list.push(item);
    perUser.set(userId, list);
  };
  const toStaff = (item: Item) => staffIds.forEach((id) => give(id, item));

  for (const v of vans ?? []) {
    const day = dayOf(v.start_at);
    const base = `จองรถตู้ ${hm(v.start_at)}–${hm(v.end_at)} ไป ${v.destination ?? "ไม่ระบุปลายทาง"}`;
    const by = nameOf.get(v.requester_id) ?? "—";
    give(v.requester_id, { day, sort: v.start_at, kind: "booking", text: base });
    for (const p of (pax ?? []).filter((x) => x.booking_id === v.id)) {
      if (p.employee_id !== v.requester_id) give(p.employee_id, { day, sort: v.start_at, kind: "booking", text: `${base} (ร่วมเดินทาง · ผู้จอง ${by})` });
    }
    toStaff({ day, sort: v.start_at, kind: "booking", text: `${base} · ${by}` });
  }
  for (const r of roomBookings ?? []) {
    const day = dayOf(r.start_at);
    const base = `จอง${roomName.get(r.room_id) ?? "ห้องประชุม"} ${hm(r.start_at)}–${hm(r.end_at)}${r.title ? `: ${r.title}` : ""}`;
    give(r.requester_id, { day, sort: r.start_at, kind: "booking", text: base });
    toStaff({ day, sort: r.start_at, kind: "booking", text: `${base} · ${nameOf.get(r.requester_id) ?? "—"}` });
  }
  for (const c of cameras ?? []) {
    const day = dayOf(c.start_at);
    const base = `จองกล้อง ${hm(c.start_at)}–${hm(c.end_at)}${c.purpose ? `: ${c.purpose}` : ""}${c.location ? ` @ ${c.location}` : ""}`;
    give(c.requester_id, { day, sort: c.start_at, kind: "booking", text: base });
    toStaff({ day, sort: c.start_at, kind: "booking", text: `${base} · ${nameOf.get(c.requester_id) ?? "—"}` });
  }

  const TYPE_LABEL: Record<string, string> = { holiday: "วันหยุด", meeting: "ประชุม", merit: "ทำบุญ", activity: "กิจกรรม" };
  for (const e of events ?? []) {
    const day = dayOf(e.start_at);
    const when = e.all_day ? "ทั้งวัน" : `${hm(e.start_at)}${e.end_at ? `–${hm(e.end_at)}` : ""}`;
    const item: Item = { day, sort: e.all_day ? `${day}T00` : e.start_at, kind: "calendar", text: `${TYPE_LABEL[e.type] ?? "กิจกรรม"}: ${e.title} (${when})` };
    const audience = e.scope === "dept" && e.department_id ? active.filter((p) => p.department_id === e.department_id) : active;
    audience.forEach((p) => give(p.id, item));
    toStaff(item);
  }

  // Skip anyone already sent today's digest (re-runs / manual trigger).
  const todayStartIso = fromZonedTime(`${today}T00:00:00`, TZ).toISOString();
  const { data: sent } = await admin.from("notifications").select("user_id").eq("type", DIGEST_TYPE).gte("created_at", todayStartIso);
  const alreadySent = new Set((sent ?? []).map((s) => s.user_id));

  const heading = multiDay ? `${dayLabel(firstDay)} – ${dayLabel(lastDay)}` : `พรุ่งนี้ (${dayLabel(firstDay)})`;
  const preview: { name: string; title: string; body: string }[] = [];
  let notified = 0;

  for (const [userId, items] of perUser) {
    if (alreadySent.has(userId) && !dry) continue;
    items.sort((a, b) => a.sort.localeCompare(b.sort));
    const lines = items.map((i) => (multiDay ? `${dayLabel(i.day)} · ${i.text}` : i.text));
    const holidayTomorrow = !multiDay && items.some((i) => i.text.startsWith("วันหยุด:"));
    const title = holidayTomorrow ? `${heading} เป็นวันหยุด` : `${heading} มี ${items.length} รายการ`;
    const body = lines.length > 12 ? [...lines.slice(0, 12), `…และอีก ${lines.length - 12} รายการ`].join("\n") : lines.join("\n");
    const link = items.every((i) => i.kind === "booking") ? "/booking" : "/calendar";
    if (dry) {
      preview.push({ name: nameOf.get(userId) ?? userId, title, body });
      continue;
    }
    await notify({ userId, type: DIGEST_TYPE, title, body, link });
    notified++;
  }

  return NextResponse.json({
    ok: true,
    dry,
    today,
    window: { from: firstDay, to: lastDay },
    counts: { van: vans?.length ?? 0, room: roomBookings?.length ?? 0, camera: cameras?.length ?? 0, calendar: events?.length ?? 0 },
    recipients: perUser.size,
    notified,
    ...(dry ? { preview } : {}),
  });
}
