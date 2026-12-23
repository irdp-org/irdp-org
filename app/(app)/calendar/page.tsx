import { startOfMonth, endOfMonth, subMonths, addMonths, parse, isValid } from "date-fns";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncDriverLeaves } from "@/lib/driver-leave";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { CalendarClient } from "@/components/calendar/CalendarClient";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const employee = await getCurrentEmployee();
  if (!employee) return null;

  const { month: monthParam } = await searchParams;
  const parsedMonth = monthParam ? parse(monthParam, "yyyy-MM", new Date()) : new Date();
  const month = isValid(parsedMonth) ? parsedMonth : new Date();

  const rangeStart = startOfMonth(month).toISOString();
  const rangeEnd = endOfMonth(month).toISOString();

  // Safety net for the van driver's leave rows (normally synced on every leave change).
  after(() => syncDriverLeaves());

  const supabase = await createClient();
  // RLS already scopes visibility correctly per role (org / own dept / own / oversight).
  const { data: events } = await supabase
    .from("calendar_events")
    .select(
      "id, title, description, type, scope, start_at, end_at, all_day, location, is_training, organizer, instructor, source_module, source_id"
    )
    .lte("start_at", rangeEnd)
    .or(`end_at.gte.${rangeStart},end_at.is.null`)
    .order("start_at", { ascending: true });

  // Activity history — not bound to the selected month, so "ประวัติกิจกรรม"
  // shows what's coming up / recently happened regardless of which month the
  // grid above is currently showing. admin/hr get a much wider look-back so
  // they can still find+edit/view-roster for older trainings.
  const lookbackMonths = canEdit(employee.role) ? 24 : 3;
  const activityWindowStart = startOfMonth(subMonths(new Date(), lookbackMonths)).toISOString();
  const activityWindowEnd = endOfMonth(addMonths(new Date(), 6)).toISOString();
  const { data: activities } = await supabase
    .from("calendar_events")
    .select("id, title, description, start_at, end_at, all_day, location, is_training, organizer, instructor")
    .eq("type", "activity")
    .eq("scope", "org")
    .gte("start_at", activityWindowStart)
    .lte("start_at", activityWindowEnd)
    .order("start_at", { ascending: true });

  // Lets the employee subscribe to the org's Google Calendars from their own
  // phone — van/room/camera bookings and holiday/meeting/merit/activity events
  // each live on their own Google Calendar (leave stays in-app on purpose).
  // One link per calendar: browsers only allow one new window per tap, so a
  // single button that opened all four only ever added the first one.
  const googleCalendars = (
    [
      { label: "จองรถตู้", id: process.env.GOOGLE_CALENDAR_ID_VAN },
      { label: "จองห้องประชุม", id: process.env.GOOGLE_CALENDAR_ID_ROOM },
      { label: "จองกล้อง", id: process.env.GOOGLE_CALENDAR_ID_CAMERA },
      { label: "วันหยุด / กิจกรรมองค์กร", id: process.env.GOOGLE_CALENDAR_ID_HOLIDAY },
    ].filter((c): c is { label: string; id: string } => Boolean(c.id))
  )
    .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i)
    .map((c) => ({ label: c.label, url: `https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(c.id)}` }));

  return (
    <div>
      <PageHeader title="ปฏิทิน" description="ปฏิทินองค์กร วันลา และการจอง" />
      <div className="px-4 md:px-6">
        <CalendarClient
          month={month}
          events={events ?? []}
          activities={activities ?? []}
          canManage={canEdit(employee.role)}
          googleCalendars={googleCalendars}
        />
      </div>
    </div>
  );
}
