import "server-only";
import { formatInTimeZone } from "date-fns-tz";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TrainingHistoryEntry } from "@/lib/database.types";

const TZ = "Asia/Bangkok";

/**
 * Side effects of finishing an org-activity check-in: one work_logs entry for
 * the time attended and, for trainings, a training_history entry on the
 * employee. Shared by the employee's own "เช็คเอ้าท์" (checkOutActivity) and
 * the nightly auto check-out cron, so both write exactly the same records.
 *
 * Call this only after the activity_checkins row has been claimed
 * (checked_out_at set where it was null) so it runs once per check-in.
 */
export async function writeActivityCheckoutRecords(
  supabase: SupabaseClient<Database>,
  args: {
    employeeId: string;
    event: { title: string; start_at: string; is_training: boolean; organizer: string | null; instructor: string | null };
    checkin: { checked_in_at: string; location: string | null };
    checkedOutAt: string;
    auto?: boolean;
  }
) {
  const { employeeId, event, checkin, checkedOutAt, auto = false } = args;

  // checked_in_at/checkedOutAt are UTC instants — slicing the raw ISO string
  // would store the UTC wall-clock time (a 08:50 Bangkok check-in shows up as
  // 01:50). Convert to Bangkok local time first.
  await supabase.from("work_logs").insert({
    employee_id: employeeId,
    work_date: formatInTimeZone(checkin.checked_in_at, TZ, "yyyy-MM-dd"),
    start_time: formatInTimeZone(checkin.checked_in_at, TZ, "HH:mm"),
    end_time: formatInTimeZone(checkedOutAt, TZ, "HH:mm"),
    end_auto: auto,
    tasks: `เข้าร่วมกิจกรรม: ${event.title}${checkin.location ? ` (${checkin.location})` : ""}`,
  });

  if (event.is_training) {
    const entry: TrainingHistoryEntry = {
      name: event.title,
      organizer: event.organizer ?? "IRDP",
      instructor: event.instructor ?? undefined,
      year: String(new Date(event.start_at).getFullYear() + 543),
      note: checkin.location ? `เช็คอิน-เช็คเอ้าท์ที่ ${checkin.location}` : undefined,
    };
    const { data: emp } = await supabase.from("employees").select("training_history").eq("id", employeeId).single();
    const current = (emp?.training_history ?? []) as TrainingHistoryEntry[];
    const { error } = await supabase
      .from("employees")
      .update({ training_history: [...current, entry] })
      .eq("id", employeeId);
    if (error) console.error("[activity-checkout] training_history update failed", error);
  }
}
