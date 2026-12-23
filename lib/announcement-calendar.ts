import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createEvent, updateEvent, deleteEvent } from "@/lib/google-calendar";

/**
 * An announcement with a date shows on the org calendar (0080, asked for 2026-12-23):
 * one calendar_events row (scope org, source_module 'announcement', source_id = announcement)
 * while it is published and has event_start_at; pushed to the "วันหยุด / กิจกรรมองค์กร"
 * Google Calendar like any manual org event. Unpublishing, clearing the date or deleting
 * the announcement removes it. The calendar shows it read-only with a link back here.
 *
 * Type: กิจกรรม (activity) for category "event", otherwise ประกาศ (announcement).
 */

export const ANNOUNCEMENT_MODULE = "announcement";

export async function syncAnnouncementCalendar(id: string): Promise<void> {
  try {
    await syncImpl(id);
  } catch (err) {
    console.error("[announcement-calendar] sync failed", id, err);
  }
}

async function syncImpl(id: string) {
  const admin = createAdminClient();
  const [{ data: a }, { data: rows }] = await Promise.all([
    admin
      .from("announcements")
      .select("id, title, body, category, is_published, event_start_at, event_end_at, event_all_day, created_by")
      .eq("id", id)
      .maybeSingle(),
    admin.from("calendar_events").select("id, google_event_id").eq("source_module", ANNOUNCEMENT_MODULE).eq("source_id", id),
  ]);
  const [row, ...dupes] = rows ?? [];
  for (const d of dupes) await remove(admin, d);

  if (!a || !a.is_published || !a.event_start_at) {
    if (row) await remove(admin, row);
    return;
  }

  const startAt = a.event_start_at;
  const endAt = a.event_end_at && a.event_end_at >= startAt ? a.event_end_at : startAt;
  const excerpt = a.body.length > 300 ? `${a.body.slice(0, 300).trimEnd()}…` : a.body;
  const description = `${excerpt}\n\n(ข่าวสาร/ประกาศในระบบ IRDP)`;
  const fields = {
    title: a.title,
    description,
    type: (a.category === "event" ? "activity" : "announcement") as "activity" | "announcement",
    start_at: startAt,
    end_at: endAt,
    all_day: a.event_all_day,
  };
  const google = { title: a.title, description, startAt, endAt, allDay: a.event_all_day };

  if (!row) {
    const { data: inserted, error } = await admin
      .from("calendar_events")
      .insert({ ...fields, scope: "org", owner_id: a.created_by, source_module: ANNOUNCEMENT_MODULE, source_id: a.id })
      .select("id")
      .single();
    if (error || !inserted) return; // 23505: created by a parallel save
    const g = await createEvent("holiday", google);
    if (g) {
      await admin
        .from("calendar_events")
        .update({ google_event_id: g.id, google_etag: g.etag, last_synced_at: new Date().toISOString() })
        .eq("id", inserted.id);
    }
    return;
  }

  await admin.from("calendar_events").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", row.id);
  if (row.google_event_id) {
    const g = await updateEvent("holiday", row.google_event_id, google);
    if (g) await admin.from("calendar_events").update({ google_etag: g.etag, last_synced_at: new Date().toISOString() }).eq("id", row.id);
  } else {
    const g = await createEvent("holiday", google);
    if (g) {
      await admin
        .from("calendar_events")
        .update({ google_event_id: g.id, google_etag: g.etag, last_synced_at: new Date().toISOString() })
        .eq("id", row.id);
    }
  }
}

async function remove(admin: ReturnType<typeof createAdminClient>, row: { id: string; google_event_id: string | null }) {
  if (row.google_event_id) await deleteEvent("holiday", row.google_event_id);
  await admin.from("calendar_events").delete().eq("id", row.id);
}
