"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";

/** Heartbeat from PresenceHeartbeat — "last used the system at". No revalidate: nothing on screen depends on it immediately. */
export async function touchPresence(): Promise<void> {
  const employee = await getCurrentEmployee();
  if (!employee) return;
  const now = new Date().toISOString();
  await createAdminClient()
    .from("employee_presence")
    .upsert({ employee_id: employee.id, last_seen_at: now, updated_at: now }, { onConflict: "employee_id" });
}
