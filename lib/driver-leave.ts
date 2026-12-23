import "server-only";
import { fromZonedTime } from "date-fns-tz";
import { createAdminClient } from "@/lib/supabase/admin";
import { createEvent, updateEvent, deleteEvent } from "@/lib/google-calendar";
import { notify } from "@/lib/notify";
import { bkkDateKey, bkkTimeHHMM, formatThaiDate } from "@/lib/format-th";
import { WORK_END, WORK_START } from "@/lib/leave";

/**
 * Van driver's leave → org calendar + no van bookings (decided with the user 2026-12-23).
 *
 * Before this, when น้าสมจิตร (the driver of รถตู้ส่วนกลาง) took leave, admin/HR booked the
 * van themselves ("น้าสมจิตร ลาหยุด 1 วัน") so the day showed on the calendar and nobody
 * else could book it. Now the driver's own leave request does both:
 *   • a calendar_events row (scope org, source_module 'driver_leave', source_id = leave id)
 *     from the moment it is submitted — "(รออนุมัติ)" until approved — pushed to the van's
 *     Google Calendar so phones see it too, and removed when the leave is rejected,
 *     returned, cancelled or deleted;
 *   • createVanBooking / updateVanBooking refuse slots that overlap it (driverLeaveConflict).
 * Only "ลา" is shown — never the leave type or reason (leave stays private otherwise).
 *
 * Who is a driver: vehicles.driver_id of an active vehicle (0080 sets น้าสมจิตร).
 * A full-day leave (starts by 08:30 / ends from 17:00) blocks the whole calendar day,
 * so an early pickup at 06:00 on a leave day is refused too.
 */

const TZ = "Asia/Bangkok";
export const DRIVER_LEAVE_MODULE = "driver_leave";
const LIVE_STATUSES = ["submitted", "approved"] as const;

type Admin = ReturnType<typeof createAdminClient>;

export function driverOffWindow(startAt: string, endAt: string) {
  const fullStart = bkkTimeHHMM(startAt) <= WORK_START;
  const fullEnd = bkkTimeHHMM(endAt) >= WORK_END;
  return {
    start: fullStart ? fromZonedTime(`${bkkDateKey(startAt)}T00:00:00`, TZ).toISOString() : new Date(startAt).toISOString(),
    end: fullEnd ? fromZonedTime(`${bkkDateKey(endAt)}T23:59:59`, TZ).toISOString() : new Date(endAt).toISOString(),
    allDay: fullStart && fullEnd,
  };
}

/** driver employee id → their vehicle(s) */
async function vanDrivers(admin: Admin) {
  const { data } = await admin.from("vehicles").select("id, name, driver_id").eq("active", true).not("driver_id", "is", null);
  const map = new Map<string, { vehicleIds: string[]; vehicleName: string }>();
  for (const v of data ?? []) {
    const cur = map.get(v.driver_id!) ?? { vehicleIds: [], vehicleName: v.name };
    cur.vehicleIds.push(v.id);
    map.set(v.driver_id!, cur);
  }
  return map;
}

export function whenLabel(startAt: string, endAt: string, allDay: boolean): string {
  const s = formatThaiDate(startAt);
  const e = formatThaiDate(endAt);
  if (allDay) return s === e ? s : `${s} – ${e}`;
  const st = bkkTimeHHMM(startAt);
  const et = bkkTimeHHMM(endAt);
  return s === e ? `${s} ${st}–${et} น.` : `${s} ${st} น. – ${e} ${et} น.`;
}

/** Refuse a van slot while the vehicle's driver is on (submitted or approved) leave. */
export async function driverLeaveConflict(vehicleId: string, startAt: string, endAt: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: v } = await admin.from("vehicles").select("driver_id").eq("id", vehicleId).maybeSingle();
  if (!v?.driver_id) return null;
  // Widen the query by a day on each side: full-day leave blocks the whole calendar day.
  const pad = 24 * 60 * 60 * 1000;
  const { data: leaves } = await admin
    .from("leave_requests")
    .select("start_at, end_at, status")
    .eq("employee_id", v.driver_id)
    .in("status", [...LIVE_STATUSES])
    .lt("start_at", new Date(Date.parse(endAt) + pad).toISOString())
    .gt("end_at", new Date(Date.parse(startAt) - pad).toISOString());
  const s = Date.parse(startAt);
  const e = Date.parse(endAt);
  const hit = (leaves ?? []).find((l) => {
    const w = driverOffWindow(l.start_at, l.end_at);
    return Date.parse(w.start) < e && Date.parse(w.end) > s;
  });
  if (!hit) return null;
  const { data: d } = await admin.from("employee_directory").select("full_name").eq("id", v.driver_id).maybeSingle();
  const w = driverOffWindow(hit.start_at, hit.end_at);
  return `จองไม่ได้: คนขับรถ (${d?.full_name ?? "คนขับรถ"}) ลา${hit.status === "submitted" ? " (ใบลารออนุมัติ)" : ""} ${whenLabel(w.start, w.end, w.allDay)} — งดใช้รถตู้ในช่วงนี้ หากจำเป็นกรุณาติดต่อธุรการ`;
}

type LeaveRow = { id: string; employee_id: string; start_at: string; end_at: string; status: string };
type CalRow = { id: string; source_id: string | null; title: string; start_at: string; end_at: string | null; all_day: boolean; google_event_id: string | null };

/**
 * Bring the driver-leave calendar rows in line with the leave requests. With `leaveIds`
 * it touches just those (called after every leave mutation); without, it reconciles the
 * upcoming window (called from the calendar and booking pages, so anything missed — or
 * leave filed before this existed — catches up on the next visit). Never throws.
 */
export async function syncDriverLeaves(opts: { leaveIds?: string[] } = {}): Promise<void> {
  try {
    await syncImpl(opts.leaveIds);
  } catch (err) {
    console.error("[driver-leave] sync failed", err);
  }
}

async function syncImpl(leaveIds?: string[]) {
  const admin = createAdminClient();
  const drivers = await vanDrivers(admin);
  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  let leaves: LeaveRow[] = [];
  let existing: CalRow[] = [];
  const calCols = "id, source_id, title, start_at, end_at, all_day, google_event_id";
  if (leaveIds) {
    const ids = leaveIds.filter(Boolean);
    if (!ids.length) return;
    const [{ data: l }, { data: c }] = await Promise.all([
      admin.from("leave_requests").select("id, employee_id, start_at, end_at, status").in("id", ids),
      admin.from("calendar_events").select(calCols).eq("source_module", DRIVER_LEAVE_MODULE).in("source_id", ids),
    ]);
    leaves = l ?? [];
    existing = c ?? [];
  } else {
    const driverIds = [...drivers.keys()];
    const [{ data: l }, { data: c }] = await Promise.all([
      driverIds.length
        ? admin
            .from("leave_requests")
            .select("id, employee_id, start_at, end_at, status")
            .in("employee_id", driverIds)
            .in("status", [...LIVE_STATUSES])
            .gte("end_at", sinceIso)
        : Promise.resolve({ data: [] as LeaveRow[] }),
      admin.from("calendar_events").select(calCols).eq("source_module", DRIVER_LEAVE_MODULE).gte("end_at", sinceIso),
    ]);
    leaves = l ?? [];
    existing = c ?? [];
    // rows whose leave fell out of the query above (rejected, cancelled, deleted…) need their leave status
    const known = new Set(leaves.map((x) => x.id));
    const orphanIds = existing.map((r) => r.source_id).filter((id): id is string => !!id && !known.has(id));
    if (orphanIds.length) {
      const { data: more } = await admin.from("leave_requests").select("id, employee_id, start_at, end_at, status").in("id", orphanIds);
      leaves.push(...(more ?? []));
    }
  }

  const personIds = [...new Set(leaves.map((l) => l.employee_id))];
  const { data: people } = personIds.length
    ? await admin.from("employees").select("id, full_name, department_id").in("id", personIds)
    : { data: [] };
  const personById = new Map((people ?? []).map((p) => [p.id, p]));
  const rowByLeave = new Map(existing.map((r) => [r.source_id, r]));
  const leaveById = new Map(leaves.map((l) => [l.id, l]));

  for (const leave of leaves) {
    const driver = drivers.get(leave.employee_id);
    const live = !!driver && (LIVE_STATUSES as readonly string[]).includes(leave.status);
    const row = rowByLeave.get(leave.id);
    if (!live) {
      if (row) await removeRow(admin, row);
      continue;
    }
    const person = personById.get(leave.employee_id);
    const name = person?.full_name ?? "คนขับรถ";
    const pending = leave.status === "submitted";
    const w = driverOffWindow(leave.start_at, leave.end_at);
    const title = `🚐 คนขับรถลา${pending ? " (รออนุมัติ)" : ""} — งดใช้${driver!.vehicleName}`;
    const description = `${name} ลา ${whenLabel(w.start, w.end, w.allDay)} — ระบบปิดการจองรถตู้ในช่วงนี้อัตโนมัติ (จากใบลาในระบบ IRDP)`;

    if (!row) {
      const { data: inserted, error } = await admin
        .from("calendar_events")
        .insert({
          title,
          description,
          type: "leave",
          scope: "org",
          owner_id: leave.employee_id,
          department_id: person?.department_id ?? null,
          start_at: w.start,
          end_at: w.end,
          all_day: w.allDay,
          source_module: DRIVER_LEAVE_MODULE,
          source_id: leave.id,
        })
        .select("id")
        .single();
      if (error || !inserted) continue; // 23505 = another request created it first
      const g = await createEvent("van", { title, description, startAt: w.start, endAt: w.end, allDay: w.allDay });
      if (g) {
        await admin
          .from("calendar_events")
          .update({ google_event_id: g.id, google_etag: g.etag, last_synced_at: new Date().toISOString() })
          .eq("id", inserted.id);
      }
      if (!pending) await warnBookers(admin, driver!.vehicleIds, name, w);
      continue;
    }

    const changed = row.title !== title || Date.parse(row.start_at) !== Date.parse(w.start) || Date.parse(row.end_at ?? "") !== Date.parse(w.end) || row.all_day !== w.allDay;
    if (!changed) continue;
    const becameApproved = row.title.includes("(รออนุมัติ)") && !pending;
    await admin
      .from("calendar_events")
      .update({ title, description, start_at: w.start, end_at: w.end, all_day: w.allDay, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    const input = { title, description, startAt: w.start, endAt: w.end, allDay: w.allDay };
    if (row.google_event_id) {
      const g = await updateEvent("van", row.google_event_id, input);
      if (g) await admin.from("calendar_events").update({ google_etag: g.etag, last_synced_at: new Date().toISOString() }).eq("id", row.id);
    } else {
      const g = await createEvent("van", input);
      if (g) {
        await admin
          .from("calendar_events")
          .update({ google_event_id: g.id, google_etag: g.etag, last_synced_at: new Date().toISOString() })
          .eq("id", row.id);
      }
    }
    if (becameApproved) await warnBookers(admin, driver!.vehicleIds, name, w);
  }

  // calendar rows whose leave no longer exists at all (deleted drafts / admin delete)
  for (const row of existing) {
    if (row.source_id && !leaveById.has(row.source_id)) await removeRow(admin, row);
  }
}

async function removeRow(admin: Admin, row: CalRow) {
  if (row.google_event_id) await deleteEvent("van", row.google_event_id);
  await admin.from("calendar_events").delete().eq("id", row.id);
}

/** Once the driver's leave is approved, tell whoever already booked the van in that window. */
async function warnBookers(admin: Admin, vehicleIds: string[], driverName: string, w: { start: string; end: string; allDay: boolean }) {
  if (Date.parse(w.end) < Date.now()) return; // already over — nothing anyone can change
  const { data: bookings } = await admin
    .from("van_bookings")
    .select("requester_id, destination, start_at")
    .in("vehicle_id", vehicleIds)
    .eq("status", "booked")
    .lt("start_at", w.end)
    .gt("end_at", w.start);
  const seen = new Set<string>();
  for (const b of bookings ?? []) {
    if (seen.has(b.requester_id)) continue;
    seen.add(b.requester_id);
    await notify({
      userId: b.requester_id,
      type: "van_driver_leave",
      title: "คนขับรถลาในวันที่คุณจองรถตู้",
      body: `${driverName} ลา ${whenLabel(w.start, w.end, w.allDay)} — การจองรถตู้ของคุณ${b.destination ? ` (ไป${b.destination})` : ""} ไม่มีคนขับ กรุณาติดต่อธุรการ`,
      link: "/booking",
    }).catch(() => {});
  }
}
