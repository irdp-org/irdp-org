import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { bkkDateKey, timeAgoTh } from "@/lib/format-th";

export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

export type AwayKind = "leave" | "offsite" | "wfh";
const AWAY_LABEL: Record<AwayKind, string> = { leave: "ลา", offsite: "นอกสถานที่", wfh: "WFH" };

export type PresenceView = {
  online: boolean;
  lastSeenAt: string | null;
  /** "ออนไลน์" or "ใช้งาน 3 ชั่วโมงที่แล้ว" — computed on the server so client renders stay pure. */
  lastSeenText: string | null;
  /** From today's approved leave / field requests; nobody sets a status by hand. */
  kind: AwayKind | null;
  label: string | null;
};

/**
 * Presence for everyone (or the given ids): heartbeat time plus what today's
 * approved leave / field requests say. Everyone may see this (user's decision, 2026-12-14).
 */
export async function loadPresenceMap(employeeIds?: string[]): Promise<Map<string, PresenceView>> {
  const admin = createAdminClient();
  const today = bkkDateKey(new Date());
  const now = new Date();

  let presenceQuery = admin.from("employee_presence").select("employee_id, last_seen_at");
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
    const online = !!r?.last_seen_at && now.getTime() - new Date(r.last_seen_at).getTime() < ONLINE_WINDOW_MS;
    const field = fieldByEmp.get(id);
    const kind: AwayKind | null = onLeave.has(id) ? "leave" : field === "offsite" ? "offsite" : field === "wfh" ? "wfh" : null;
    map.set(id, {
      online,
      lastSeenAt: r?.last_seen_at ?? null,
      lastSeenText: r?.last_seen_at ? (online ? "ออนไลน์" : `ใช้งาน ${timeAgoTh(r.last_seen_at, now)}`) : null,
      kind,
      label: kind ? AWAY_LABEL[kind] : null,
    });
  }
  return map;
}
