"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { bkkDateKey } from "@/lib/format-th";
import type { PresenceStatusT } from "@/lib/database.types";

const STATUSES: PresenceStatusT[] = ["available", "busy", "meeting", "away"];

/** Heartbeat from PresenceHeartbeat — "last used the system at". No revalidate: nothing on screen depends on it immediately. */
export async function touchPresence(): Promise<void> {
  const employee = await getCurrentEmployee();
  if (!employee) return;
  const now = new Date().toISOString();
  await createAdminClient()
    .from("employee_presence")
    .upsert({ employee_id: employee.id, last_seen_at: now, updated_at: now }, { onConflict: "employee_id" });
}

/** Status the person sets from the avatar menu; clears itself at the end of the day. `null` = clear. */
export async function setPresenceStatus(status: PresenceStatusT | null, note: string): Promise<{ error?: string }> {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  if (status !== null && !STATUSES.includes(status)) return { error: "สถานะไม่ถูกต้อง" };
  const now = new Date();
  const { error } = await createAdminClient()
    .from("employee_presence")
    .upsert(
      {
        employee_id: employee.id,
        status,
        note: status ? note.trim().slice(0, 80) || null : null,
        status_until: status ? `${bkkDateKey(now)}T23:59:59+07:00` : null,
        last_seen_at: now.toISOString(),
        updated_at: now.toISOString(),
      },
      { onConflict: "employee_id" }
    );
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return {};
}
