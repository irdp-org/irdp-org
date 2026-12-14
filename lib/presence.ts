import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { bkkDateKey, timeAgoTh } from "@/lib/format-th";
import type { PresenceStatusT } from "@/lib/database.types";
import { presenceLabel } from "@/lib/presence-options";

export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

export type PresenceView = {
  online: boolean;
  lastSeenAt: string | null;
  /** "ออนไลน์" or "ใช้งาน 3 ชั่วโมงที่แล้ว" — computed on the server so client renders stay pure. */
  lastSeenText: string | null;
  /** What the person is doing today: ลา > status they set > นอกสถานที่ / WFH. */
  label: string | null;
  status: PresenceStatusT | null;
  note: string | null;
};

/**
 * Presence for everyone (or the given ids): heartbeat time, the status they
 * set themselves (until end of day) and what today's approved leave / field
 * requests say. Everyone may see this (user's decision, 2026-12-14).
 */
export async function loadPresenceMap(employeeIds?: string[]): Promise<Map<string, PresenceView>> {
  const admin = createAdminClient();
  const today = bkkDateKey(new Date());
  const now = new Date();
  const nowIso = now.toISOString();

  let presenceQuery = admin.from("employee_presence").select("employee_id, last_seen_at, status, note, status_until");
  let leaveQuery = admin
    .from("leave_requests")
    .select("employee_id")
    .eq("status", "approved")
    .lte("start_at", `${today}T23:59:59+07:00`)
    .gte("end_at", `${today}T00:00:00+07:00`);
  let fieldQuery = admin.from("field_requests").select("employee_id, type").eq("work_date", today).in("status", ["approved", "submitted"]);
  if (employeeIds) {
    presenceQuery = presenceQuery.in("employee_id", employeeIds);
    leaveQuery = leaveQuery.in("employee_id", employeeIds);
    fieldQuery = fieldQuery.in("employee_id", employeeIds);
  }
  const [{ data: rows }, { data: leaves }, { data: fields }] = await Promise.all([presenceQuery, leaveQuery, fieldQuery]);

  const onLeave = new Set((leaves ?? []).map((l) => l.employee_id));
  const fieldByEmp = new Map<string, string>();
  for (const f of fields ?? []) {
    // offsite beats wfh when someone has both today
    if (f.type === "offsite" || !fieldByEmp.has(f.employee_id)) fieldByEmp.set(f.employee_id, f.type);
  }

  const ids = new Set<string>([...(rows ?? []).map((r) => r.employee_id), ...onLeave, ...fieldByEmp.keys()]);
  const map = new Map<string, PresenceView>();
  for (const id of ids) {
    const r = (rows ?? []).find((x) => x.employee_id === id);
    const statusValid = !!r?.status && (!r.status_until || r.status_until > nowIso);
    const status = statusValid ? (r!.status as PresenceStatusT) : null;
    const note = statusValid ? r!.note : null;
    const online = !!r?.last_seen_at && now.getTime() - new Date(r.last_seen_at).getTime() < ONLINE_WINDOW_MS;
    const field = fieldByEmp.get(id);
    const label = onLeave.has(id)
      ? "ลา"
      : status
        ? presenceLabel(status) + (note ? ` · ${note}` : "")
        : field === "offsite"
          ? "นอกสถานที่"
          : field === "wfh"
            ? "WFH"
            : null;
    map.set(id, {
      online,
      lastSeenAt: r?.last_seen_at ?? null,
      lastSeenText: r?.last_seen_at ? (online ? "ออนไลน์" : `ใช้งาน ${timeAgoTh(r.last_seen_at, now)}`) : null,
      label,
      status,
      note,
    });
  }
  return map;
}
