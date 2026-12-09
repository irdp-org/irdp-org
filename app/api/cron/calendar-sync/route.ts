import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { listEventsUpdatedSince, listEventsOverlapping, allDayRangeFromGoogle, type CalendarKey } from "@/lib/google-calendar";
import { pushVanToGoogle, pushRoomToGoogle, pushCameraToGoogle } from "@/lib/booking-google";
import { notify } from "@/lib/notify";
import type { calendar_v3 } from "googleapis";
import type { Database } from "@/lib/database.types";

type CalType = Database["public"]["Enums"]["cal_type_t"];

/** What to label an event found on Google with no matching local row — i.e.
 * someone added it directly in that Google calendar instead of through the
 * app. van/room/camera calendars are meant to be app-managed (booking has
 * vehicle/room selection + conflict checks the app enforces), so those show
 * up as plain "booking" placeholders; the holiday calendar is the one meant
 * for direct manual entry, so it keeps the original "meeting" default. */
const ORPHAN_DEFAULTS: Record<CalendarKey, { type: CalType }> = {
  van: { type: "booking" },
  room: { type: "booking" },
  camera: { type: "booking" },
  holiday: { type: "meeting" },
};

// Only the holiday/org calendar is edited directly in Google, so only it is
// pulled. van/room/camera are app-managed (the old booking system that wrote
// straight into them is closed): pulling them used to copy Google-side edits
// onto our calendar rows — so the calendar page and the booking page could
// show different times — and imported stray events as "bookings" that the
// booking page never knew about. Those three are reconciled the other way
// below (app → Google).
const CALENDAR_KEYS: CalendarKey[] = ["holiday"];
const BOOKING_KEYS = ["van", "room", "camera"] as const;
type BookingKey = (typeof BOOKING_KEYS)[number];

// Simple time-window pull (not a stored syncToken — agreed-simple approach,
// see Phase 1 plan). Runs once daily (Vercel Hobby plan only allows daily
// cron); 26h lookback gives a couple hours of buffer around the daily
// cadence. A fully missed run would lose that day's pull-sync window —
// acceptable given the "ง่ายๆ" simple-policy scope, but worth knowing.
const LOOKBACK_MS = 26 * 60 * 60 * 1000;

function isAuthorized(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  return !!cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

function parseGoogleEventTimes(event: calendar_v3.Schema$Event) {
  if (event.start?.date) {
    return { ...allDayRangeFromGoogle(event.start.date, event.end?.date), allDay: true };
  }
  const startAt = event.start?.dateTime ?? new Date().toISOString();
  const endAt = event.end?.dateTime ?? startAt;
  return { startAt, endAt, allDay: false };
}

const LABEL: Record<BookingKey, string> = { van: "รถตู้", room: "ห้องประชุม", camera: "กล้อง" };
const T = (iso: string) =>
  new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });

/**
 * Make each Google booking calendar mirror the booking tables, for every
 * booking that hasn't ended yet:
 *  - booking with no Google event (a push failed, or the event was deleted in
 *    Google) → create it;
 *  - booking whose Google event shows a different time → NOT overwritten
 *    automatically (someone changed it in Google on purpose, or it's a
 *    leftover from the old system); admins are told once so a person decides;
 *  - Google event with no booking behind it → admins are told once (the live
 *    clash check already refuses bookings over it).
 */
async function reconcileBookingCalendars(supabase: ReturnType<typeof createAdminClient>) {
  const nowIso = new Date().toISOString();
  const untilIso = new Date(Date.now() + 400 * 86400000).toISOString();
  const { data: rooms } = await supabase.from("rooms").select("id, name");
  const roomName = new Map((rooms ?? []).map((r) => [r.id, r.name]));
  const { data: admins } = await supabase.from("employees").select("id").eq("role", "admin").eq("status", "active");

  const result: Record<string, { created: number; mismatched: number; orphans: number; googleUnavailable?: boolean }> = {};
  const reports: { link: string; title: string; body: string }[] = [];

  for (const key of BOOKING_KEYS) {
    result[key] = { created: 0, mismatched: 0, orphans: 0 };
    const events = await listEventsOverlapping(key, nowIso, untilIso, 2500);
    if (events === null) {
      result[key].googleUnavailable = true;
      continue;
    }
    const gById = new Map(events.filter((e) => e.id).map((e) => [e.id!, e]));

    type Row = { id: string; start_at: string; end_at: string; room_id?: string; title?: string | null; purpose?: string | null; destination?: string | null };
    let rows: Row[] = [];
    if (key === "van") {
      const { data } = await supabase.from("van_bookings").select("id, start_at, end_at, destination").eq("status", "booked").gte("end_at", nowIso);
      rows = data ?? [];
    } else if (key === "room") {
      const { data } = await supabase.from("room_bookings").select("id, start_at, end_at, room_id, title").eq("status", "booked").gte("end_at", nowIso);
      rows = data ?? [];
    } else {
      const { data } = await supabase.from("camera_bookings").select("id, start_at, end_at, purpose").eq("status", "booked").gte("end_at", nowIso);
      rows = data ?? [];
    }

    const { data: ces } = await supabase
      .from("calendar_events")
      .select("id, source_id, google_event_id")
      .eq("source_module", key)
      .not("google_event_id", "is", null);
    const ceBySource = new Map((ces ?? []).map((c) => [c.source_id, c]));
    const appOwned = new Set((ces ?? []).map((c) => c.google_event_id));

    for (const r of rows) {
      const ce = ceBySource.get(r.id);
      const g = ce?.google_event_id ? gById.get(ce.google_event_id) : undefined;
      if (!g) {
        // Never pushed, or the Google event was deleted → (re)create it.
        if (ce) await supabase.from("calendar_events").update({ google_event_id: null }).eq("id", ce.id);
        if (key === "van") await pushVanToGoogle(r.id);
        else if (key === "room") await pushRoomToGoogle(r.id, roomName.get(r.room_id ?? "") ?? null, r.title ?? null, r.start_at, r.end_at);
        else await pushCameraToGoogle(r.id, r.purpose ?? null, r.start_at, r.end_at);
        result[key].created++;
        continue;
      }
      const gStart = Date.parse(g.start?.dateTime ?? `${g.start?.date}T00:00:00+07:00`);
      const gEnd = Date.parse(g.end?.dateTime ?? `${g.end?.date}T00:00:00+07:00`);
      if (gStart !== Date.parse(r.start_at) || gEnd !== Date.parse(r.end_at)) {
        result[key].mismatched++;
        reports.push({
          link: `/booking?tab=${key}&check=${r.id}`,
          title: `${LABEL[key]}: เวลาในระบบกับปฏิทิน Google ไม่ตรงกัน`,
          body: `${r.destination ?? r.title ?? r.purpose ?? "การจอง"} — ในระบบ ${T(r.start_at)}–${T(r.end_at)} แต่ใน Google ${T(new Date(gStart).toISOString())}–${T(new Date(gEnd).toISOString())}. ถ้าเวลาในระบบถูก ให้กดแก้ไขแล้วบันทึกเพื่อส่งขึ้น Google ใหม่`,
        });
      }
    }

    for (const e of events) {
      if (!e.id || appOwned.has(e.id)) continue;
      result[key].orphans++;
      const start = e.start?.dateTime ?? `${e.start?.date}T00:00:00+07:00`;
      reports.push({
        link: `/booking?tab=${key}&google=${e.id}`,
        title: `ปฏิทิน Google ${LABEL[key]} มีรายการที่ไม่มีในระบบ`,
        body: `"${e.summary ?? "(ไม่มีชื่อ)"}" ${T(start)} — ระบบจะไม่ให้จองทับช่วงนี้ ถ้าไม่ใช้แล้วให้ลบในปฏิทิน Google หรือจองในระบบแทน`,
      });
    }
  }

  // Tell admins once per item (same link = already told).
  for (const rep of reports) {
    const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).eq("type", "calendar_mismatch").eq("link", rep.link);
    if (count) continue;
    for (const a of admins ?? []) await notify({ userId: a.id, type: "calendar_mismatch", title: rep.title, body: rep.body, link: rep.link });
  }
  return result;
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createAdminClient();
  const since = new Date(Date.now() - LOOKBACK_MS).toISOString();

  let checked = 0;
  let updated = 0;
  let inserted = 0;
  let deleted = 0;
  const perCalendar: Record<string, { checked: number; inserted: number; updated: number; deleted: number }> = {};

  for (const key of CALENDAR_KEYS) {
    const events = await listEventsUpdatedSince(key, since);
    perCalendar[key] = { checked: events.length, inserted: 0, updated: 0, deleted: 0 };
    checked += events.length;

    for (const event of events) {
      if (!event.id) continue;

      const { data: existing } = await supabase
        .from("calendar_events")
        .select("id, updated_at")
        .eq("google_event_id", event.id)
        .maybeSingle();

      if (event.status === "cancelled") {
        if (existing) {
          await supabase.from("calendar_events").delete().eq("id", existing.id);
          deleted++;
          perCalendar[key].deleted++;
        }
        continue;
      }

      const { startAt, endAt, allDay } = parseGoogleEventTimes(event);

      if (existing) {
        // Last-write-wins: only overwrite our copy if Google's edit is newer
        // than ours, so a local edit made after the last sync isn't clobbered.
        const googleUpdated = event.updated ? new Date(event.updated).getTime() : 0;
        const localUpdated = new Date(existing.updated_at).getTime();
        if (googleUpdated > localUpdated) {
          await supabase
            .from("calendar_events")
            .update({
              title: event.summary || "(ไม่มีชื่อ)",
              description: event.description ?? null,
              start_at: startAt,
              end_at: endAt,
              all_day: allDay,
              google_etag: event.etag ?? null,
              last_synced_at: new Date().toISOString(),
            })
            .eq("id", existing.id);
          updated++;
          perCalendar[key].updated++;
        }
      } else {
        // No local row has this google_event_id — created directly in that
        // Google calendar instead of through the app.
        await supabase.from("calendar_events").insert({
          title: event.summary || "(ไม่มีชื่อ)",
          description: event.description ?? null,
          type: ORPHAN_DEFAULTS[key].type,
          scope: "org",
          start_at: startAt,
          end_at: endAt,
          all_day: allDay,
          source_module: "google",
          google_event_id: event.id,
          google_etag: event.etag ?? null,
          last_synced_at: new Date().toISOString(),
        });
        inserted++;
        perCalendar[key].inserted++;
      }
    }
  }

  const bookings = await reconcileBookingCalendars(supabase);

  return NextResponse.json({ ok: true, checked, inserted, updated, deleted, perCalendar, bookings });
}
