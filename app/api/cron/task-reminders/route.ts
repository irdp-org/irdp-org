import { NextResponse, type NextRequest } from "next/server";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";

export const dynamic = "force-dynamic";

const TZ = "Asia/Bangkok";

function isAuthorized(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  return !!cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

/**
 * Daily 08:00 Bangkok (GitHub Actions: .github/workflows/task-reminders.yml).
 * One summary notification per assignee for open tasks due today or overdue.
 * Safe to call more than once a day — skips people already reminded today.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const today = formatInTimeZone(new Date(), TZ, "yyyy-MM-dd");
  const todayStartIso = fromZonedTime(`${today}T00:00:00`, TZ).toISOString();

  const [{ data: due }, { data: sentToday }] = await Promise.all([
    admin
      .from("tasks")
      .select("id, title, assignee_id, due_date")
      .eq("kind", "task")
      .in("status", ["todo", "in_progress", "waiting"])
      .not("assignee_id", "is", null)
      .lte("due_date", today),
    admin.from("notifications").select("user_id").eq("type", "task_due").gte("created_at", todayStartIso),
  ]);

  const already = new Set((sentToday ?? []).map((n) => n.user_id));
  const byPerson = new Map<string, { today: string[]; overdue: string[] }>();
  for (const t of due ?? []) {
    if (!t.assignee_id || already.has(t.assignee_id)) continue;
    const entry = byPerson.get(t.assignee_id) ?? { today: [], overdue: [] };
    (t.due_date === today ? entry.today : entry.overdue).push(t.title);
    byPerson.set(t.assignee_id, entry);
  }

  for (const [userId, { today: dueToday, overdue }] of byPerson) {
    const parts = [
      dueToday.length ? `ครบกำหนดวันนี้ ${dueToday.length} งาน` : "",
      overdue.length ? `เกินกำหนด ${overdue.length} งาน` : "",
    ].filter(Boolean);
    await notify({
      userId,
      type: "task_due",
      title: parts.join(" · "),
      body: [...dueToday, ...overdue].slice(0, 5).join(", "),
      link: "/tasks",
    });
  }

  return NextResponse.json({ ok: true, reminded: byPerson.size });
}
