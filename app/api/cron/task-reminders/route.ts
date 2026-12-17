import { NextResponse, type NextRequest } from "next/server";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";

export const dynamic = "force-dynamic";

const TZ = "Asia/Bangkok";
const OPEN = ["todo", "in_progress", "waiting"] as const;
const MAX_LISTED = 5;

function isAuthorized(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  return !!cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`;
}

type Bucket = "overdue" | "today" | "urgent" | "soon" | "open";
type Item = { id: string; title: string; bucket: Bucket; rank: number; label: string };

/**
 * Nags assignees about open tasks until the task is closed (done / cancelled).
 * Vercel Cron (vercel.json) calls it twice on weekdays:
 *   - 08:00 Bangkok "morning":   everything still open that was handed to the person
 *   - 15:00 Bangkok "afternoon": only what is overdue / due today / marked urgent
 * Who is nagged about what:
 *   - tasks delegated by someone else → every open one, with or without a due date
 *   - tasks the person made for themselves → only once due today or overdue
 * No reminders on weekends, public holidays, while the person is on approved
 * leave, or for people who are no longer active. Each slot sends at most one
 * notification per person per day (safe to call again). `?dry=1` reports the
 * plan without sending anything.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const dry = request.nextUrl.searchParams.get("dry") === "1";

  const now = new Date();
  const today = formatInTimeZone(now, TZ, "yyyy-MM-dd");
  const hour = Number(formatInTimeZone(now, TZ, "H"));
  const slot: "morning" | "afternoon" = request.nextUrl.searchParams.get("slot") === "afternoon" || (!request.nextUrl.searchParams.get("slot") && hour >= 12) ? "afternoon" : "morning";
  const notifyType = slot === "morning" ? "task_open" : "task_due";

  const todayStart = fromZonedTime(`${today}T00:00:00`, TZ);
  const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);

  // Weekend → nothing. (Date at noon Bangkok = 05:00 UTC, same calendar day.)
  const dow = new Date(`${today}T12:00:00+07:00`).getUTCDay();
  if (dow === 0 || dow === 6) return NextResponse.json({ ok: true, slot, skipped: "weekend" });

  const admin = createAdminClient();

  const [{ data: holiday }, { data: tasks }, { data: sentToday }, { data: onLeave }] = await Promise.all([
    admin
      .from("calendar_events")
      .select("id")
      .eq("type", "holiday")
      .gte("start_at", todayStart.toISOString())
      .lt("start_at", tomorrowStart.toISOString())
      .limit(1),
    admin
      .from("tasks")
      .select("id, title, assignee_id, created_by, due_date, priority")
      .eq("kind", "task")
      .in("status", [...OPEN])
      .not("assignee_id", "is", null),
    admin.from("notifications").select("user_id").eq("type", notifyType).gte("created_at", todayStart.toISOString()),
    admin
      .from("leave_requests")
      .select("employee_id")
      .eq("status", "approved")
      .lte("start_at", now.toISOString())
      .gte("end_at", now.toISOString()),
  ]);
  if (holiday?.length) return NextResponse.json({ ok: true, slot, skipped: "holiday" });

  const already = new Set((sentToday ?? []).map((n) => n.user_id));
  const away = new Set((onLeave ?? []).map((l) => l.employee_id));

  const assigneeIds = [...new Set((tasks ?? []).map((t) => t.assignee_id!).filter((id) => !already.has(id) && !away.has(id)))];
  const { data: activePeople } = assigneeIds.length
    ? await admin.from("employee_directory").select("id").eq("status", "active").in("id", assigneeIds)
    : { data: [] };
  const active = new Set((activePeople ?? []).map((p) => p.id));

  const daysBetween = (from: string, to: string) =>
    Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);

  const byPerson = new Map<string, Item[]>();
  for (const t of tasks ?? []) {
    const who = t.assignee_id!;
    if (!active.has(who)) continue;
    const delegated = t.created_by !== who;
    const overdue = !!t.due_date && t.due_date < today;
    const dueToday = t.due_date === today;
    // Own tasks only nag once they're due; delegated ones nag until closed.
    if (!delegated && !overdue && !dueToday) continue;

    const urgent = t.priority === "urgent";
    const daysLeft = t.due_date ? daysBetween(today, t.due_date) : null;
    let bucket: Bucket;
    let label: string;
    let rank: number;
    if (overdue) {
      bucket = "overdue";
      label = `เกินกำหนด ${daysBetween(t.due_date!, today)} วัน`;
      rank = 0;
    } else if (dueToday) {
      bucket = "today";
      label = "ครบกำหนดวันนี้";
      rank = 1;
    } else if (urgent) {
      bucket = "urgent";
      label = "ด่วน";
      rank = 2;
    } else if (daysLeft !== null && daysLeft <= 3) {
      bucket = "soon";
      label = `อีก ${daysLeft} วัน`;
      rank = 3;
    } else {
      bucket = "open";
      label = daysLeft === null ? "ยังไม่ปิดงาน" : `กำหนด ${daysLeft} วัน`;
      rank = 4;
    }
    // The afternoon nudge is only for what can't wait.
    if (slot === "afternoon" && !(bucket === "overdue" || bucket === "today" || bucket === "urgent")) continue;

    const list = byPerson.get(who) ?? [];
    list.push({ id: t.id, title: t.title, bucket, rank, label });
    byPerson.set(who, list);
  }

  const plan: { userId: string; count: number; titles: string[] }[] = [];
  for (const [userId, items] of byPerson) {
    items.sort((a, b) => a.rank - b.rank);
    const count = (b: Bucket) => items.filter((i) => i.bucket === b).length;
    const parts = [
      count("overdue") ? `เกินกำหนด ${count("overdue")}` : "",
      count("today") ? `ครบวันนี้ ${count("today")}` : "",
      count("urgent") ? `ด่วน ${count("urgent")}` : "",
    ].filter(Boolean);
    const title =
      slot === "morning"
        ? `งานที่ยังไม่ปิด ${items.length} งาน${parts.length ? ` · ${parts.join(" · ")}` : ""}`
        : `วันนี้ยังไม่ได้ปิดงาน ${items.length} งาน${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
    const shown = items.slice(0, MAX_LISTED).map((i) => `${i.title} (${i.label})`);
    const more = items.length > MAX_LISTED ? ` และอีก ${items.length - MAX_LISTED} งาน` : "";
    plan.push({ userId, count: items.length, titles: shown });
    if (dry) continue;
    await notify({
      userId,
      type: notifyType,
      title,
      body: `${shown.join("\n")}${more}\nปิดงานเมื่อเสร็จเพื่อหยุดการเตือน`,
      link: items.length === 1 ? `/tasks?open=${items[0].id}` : "/tasks",
    });
  }

  return NextResponse.json({ ok: true, slot, dry, reminded: plan.length, plan: dry ? plan : undefined });
}
