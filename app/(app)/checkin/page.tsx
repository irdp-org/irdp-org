import { redirect } from "next/navigation";
import { Clock, ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { CheckinPageClient, type UnlabeledCheckin } from "@/components/field/CheckinPageClient";
import { ActivityCheckinList, type UpcomingActivity } from "@/components/field/ActivityCheckinList";
import { QuickWorkCheckin } from "@/components/field/QuickWorkCheckin";
import Link from "next/link";

export const dynamic = "force-dynamic";

const TZ = "Asia/Bangkok";

function todayBangkok(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
}

function nowBangkokTime(): string {
  return new Date().toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: TZ,
  });
}

function thaiDateDisplay(dateStr: string): string {
  return new Date(dateStr + "T00:00:00+07:00").toLocaleDateString("th-TH", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: TZ,
  });
}

export default async function CheckinPage() {
  const employee = await getCurrentEmployee();
  if (!employee) redirect("/");

  const supabase = await createClient();
  const today = todayBangkok();

  // Today's own records (self-service): any type, not cancelled/rejected.
  const { data: requests } = await supabase
    .from("field_requests")
    .select("id, type, location_id, work_date, planned_start, planned_end, status, reason")
    .eq("employee_id", employee.id)
    .eq("work_date", today)
    .in("status", ["draft", "submitted", "returned", "approved"])
    .order("created_at");

  // All active locations (for the picker + offsite/ot check-in details)
  const { data: locations } = await supabase
    .from("work_locations")
    .select("id, name, lat, lng, radius_m, required_photos")
    .eq("active", true)
    .order("name");
  const locationById = new Map((locations ?? []).map((l) => [l.id, l]));
  const locationOptions = (locations ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    lat: l.lat,
    lng: l.lng,
    radius_m: l.radius_m,
  }));

  // Fetch existing check-ins
  const requestIds = (requests ?? []).map((r) => r.id);
  const { data: checkins } = requestIds.length
    ? await supabase
        .from("attendance_checkins")
        .select("field_request_id, kind, happened_at")
        .in("field_request_id", requestIds)
    : { data: [] };

  // Quick check-ins ("check in now, label later") from the last 8 days that
  // still have no request. Candidates = requests the person filed for the same
  // day that have no check-in yet, so the check-in can be attached to one.
  const { data: looseRows } = await supabase
    .from("attendance_checkins")
    .select("id, happened_at, gps_lat, gps_lng")
    .eq("employee_id", employee.id)
    .eq("kind", "in")
    .is("field_request_id", null)
    .gte("happened_at", new Date(new Date().getTime() - 8 * 86_400_000).toISOString())
    .order("happened_at", { ascending: false });
  const looseDates = [...new Set((looseRows ?? []).map((c) => c.happened_at).map((t) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ })))];
  const { data: sameDayRequests } = looseDates.length
    ? await supabase
        .from("field_requests")
        .select("id, type, work_date, status, location_id")
        .eq("employee_id", employee.id)
        .in("work_date", looseDates)
        .in("status", ["draft", "submitted", "returned", "approved"])
    : { data: [] };
  const sameDayIds = (sameDayRequests ?? []).map((r) => r.id);
  const { data: sameDayIns } = sameDayIds.length
    ? await supabase.from("attendance_checkins").select("field_request_id").eq("kind", "in").in("field_request_id", sameDayIds)
    : { data: [] };
  const hasIn = new Set((sameDayIns ?? []).map((c) => c.field_request_id));
  const unlabeled: UnlabeledCheckin[] = (looseRows ?? []).map((c) => {
    const day = new Date(c.happened_at).toLocaleDateString("en-CA", { timeZone: TZ });
    return {
      id: c.id,
      happened_at: c.happened_at,
      gps_lat: c.gps_lat,
      gps_lng: c.gps_lng,
      candidates: (sameDayRequests ?? [])
        .filter((r) => r.work_date === day && !hasIn.has(r.id))
        .map((r) => ({
          id: r.id,
          type: r.type as "offsite" | "wfh" | "ot",
          location_name: r.location_id ? locationById.get(r.location_id)?.name ?? null : null,
          status: r.status,
        })),
    };
  });

  const enriched = (requests ?? []).map((r) => {
    const loc = r.location_id ? locationById.get(r.location_id) : null;
    return {
      id: r.id,
      type: r.type as "offsite" | "wfh" | "ot",
      work_date: r.work_date,
      planned_start: r.planned_start,
      planned_end: r.planned_end,
      reason: r.reason,
      location_id: r.location_id ?? null,
      location_name: loc?.name ?? null,
      location_lat: loc?.lat ?? null,
      location_lng: loc?.lng ?? null,
      location_radius_m: loc?.radius_m ?? null,
      location_required_photos: loc?.required_photos ?? null,
      status: r.status,
      checkins: (checkins ?? [])
        .filter((c) => c.field_request_id === r.id)
        .map((c) => ({ kind: c.kind as string, happened_at: c.happened_at })),
    };
  });

  // Org "activity" calendar events happening in the next 14 days (or still
  // ongoing from yesterday) that the employee can check in to — e.g. an
  // upcoming internal training session HR/admin scheduled.
  const now = new Date();
  const windowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const { data: upcomingEvents } = await supabase
    .from("calendar_events")
    .select("id, title, start_at, end_at, location, is_training, organizer, instructor")
    .eq("type", "activity")
    .eq("scope", "org")
    .gte("start_at", windowStart)
    .lte("start_at", windowEnd)
    .order("start_at", { ascending: true });

  const eventIds = (upcomingEvents ?? []).map((e) => e.id);
  const { data: myActivityCheckins } = eventIds.length
    ? await supabase
        .from("activity_checkins")
        .select("calendar_event_id, checked_in_at, checked_out_at")
        .eq("employee_id", employee.id)
        .in("calendar_event_id", eventIds)
    : { data: [] };
  const checkinByEventId = new Map((myActivityCheckins ?? []).map((c) => [c.calendar_event_id, c]));

  const upcomingActivities: UpcomingActivity[] = (upcomingEvents ?? []).map((e) => ({
    id: e.id,
    title: e.title,
    start_at: e.start_at,
    end_at: e.end_at,
    location: e.location,
    is_training: e.is_training,
    organizer: e.organizer,
    instructor: e.instructor,
    checkedInAt: checkinByEventId.get(e.id)?.checked_in_at ?? null,
    checkedOutAt: checkinByEventId.get(e.id)?.checked_out_at ?? null,
  }));

  const { data: todayLogs } = await supabase
    .from("work_logs")
    .select("id, start_time, end_time, created_at")
    .eq("employee_id", employee.id)
    .eq("work_date", today)
    .order("created_at", { ascending: false });
  const todayWorkLogCount = todayLogs?.length ?? 0;
  // Most recent of today's entries that was started but not finished — that's
  // the one the "เช็คเอ้าท์" button closes.
  const openLog = (todayLogs ?? []).find((l) => l.start_time && !l.end_time) ?? null;

  const dateDisplay = thaiDateDisplay(today);
  const timeDisplay = nowBangkokTime();

  return (
    <div className="flex flex-col gap-4 pb-6">
      <PageHeader title="เช็คอิน / เช็คเอ้าท์" description={dateDisplay} />

      <div className="px-4 md:px-6 flex flex-col gap-4">
        {/* Clock hero */}
        <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-gradient-to-br from-primary/5 to-primary/10 py-6">
          <Clock className="mb-2 h-8 w-8 text-primary/60" />
          <p className="text-4xl font-bold tabular-nums text-primary">{timeDisplay}</p>
          <p className="mt-1 text-sm text-muted-foreground">{dateDisplay}</p>
        </div>

        <QuickWorkCheckin
          todayEntryCount={todayWorkLogCount}
          openLog={openLog ? { id: openLog.id, startTime: openLog.start_time!.slice(0, 5) } : null}
        />

        <ActivityCheckinList activities={upcomingActivities} canViewRoster={canEdit(employee.role)} />

        <CheckinPageClient requests={enriched} locations={locationOptions} unlabeled={unlabeled} />

        {/* Link to full field page */}
        <div className="text-center">
          <Link href="/field" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
            ดูคำขอทั้งหมด / ยื่นคำขอใหม่ <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>
    </div>
  );
}
