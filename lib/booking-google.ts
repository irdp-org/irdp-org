import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createEvent, updateEvent, deleteEvent } from "@/lib/google-calendar";

// Push van / room / camera bookings to their Google calendars. The booking
// tables are the source of truth (the old booking system is closed); Google
// is a read-only mirror for people who subscribe on their phones. Used by the
// booking actions right after each save, and by the daily calendar-sync cron
// to repair anything a failed push left behind.

/** After DB trigger creates the calendar_events row, push to Google and save
 * google_event_id. Fetches requester + passengers itself (rather than
 * taking them as params) so both create and edit call sites always show the
 * current full picture — who booked it and who's riding along — not just
 * whatever purpose text was passed in at that call site. */
export async function pushVanToGoogle(bookingId: string) {
  const admin = createAdminClient();
  const [{ data: ce }, { data: booking }] = await Promise.all([
    admin
      .from("calendar_events")
      .select("id, google_event_id")
      .eq("source_module", "van")
      .eq("source_id", bookingId)
      .maybeSingle(),
    admin.from("van_bookings").select("destination, purpose, start_at, end_at, requester_id").eq("id", bookingId).single(),
  ]);
  if (!ce || !booking) return;

  const [{ data: requester }, { data: pax }] = await Promise.all([
    admin.from("employees").select("full_name").eq("id", booking.requester_id).single(),
    admin.from("van_passengers").select("employee_id").eq("booking_id", bookingId),
  ]);
  const paxIds = (pax ?? []).map((p) => p.employee_id);
  const { data: paxEmps } = paxIds.length
    ? await admin.from("employees").select("full_name").in("id", paxIds)
    : { data: [] };
  const paxNames = (paxEmps ?? []).map((p) => p.full_name).join(", ") || "ไม่มี";

  const title = `จองรถ: ${booking.destination ?? "ไม่ระบุปลายทาง"}`;
  const descriptionLines = [
    booking.purpose,
    `ผู้จอง: ${requester?.full_name ?? "ไม่ระบุ"}`,
    `ผู้ร่วมเดินทาง: ${paxNames}`,
  ].filter(Boolean);
  const description = descriptionLines.join("\n");

  if (ce.google_event_id) {
    const r = await updateEvent("van", ce.google_event_id, { title, description, startAt: booking.start_at, endAt: booking.end_at, allDay: false });
    if (r?.etag) await admin.from("calendar_events").update({ google_etag: r.etag, last_synced_at: new Date().toISOString() }).eq("id", ce.id);
  } else {
    const r = await createEvent("van", { title, description, startAt: booking.start_at, endAt: booking.end_at, allDay: false });
    if (r?.id) await admin.from("calendar_events").update({ google_event_id: r.id, google_etag: r.etag, last_synced_at: new Date().toISOString() }).eq("id", ce.id);
  }
}

export async function deleteVanFromGoogle(bookingId: string) {
  const admin = createAdminClient();
  const { data: ce } = await admin
    .from("calendar_events")
    .select("google_event_id")
    .eq("source_module", "van")
    .eq("source_id", bookingId)
    .maybeSingle();
  if (ce?.google_event_id) await deleteEvent("van", ce.google_event_id);
  // The 0007 trigger deletes calendar_events on a status→cancelled UPDATE, but
  // not on a hard DELETE (deleteVanBooking) — the trigger never fires for
  // that, so clean it up explicitly here too (harmless no-op on the cancel path).
  await admin.from("calendar_events").delete().eq("source_module", "van").eq("source_id", bookingId);
}

export async function pushRoomToGoogle(bookingId: string, roomName: string | null, title: string | null, startAt: string, endAt: string) {
  const admin = createAdminClient();
  const { data: ce } = await admin
    .from("calendar_events")
    .select("id, google_event_id")
    .eq("source_module", "room")
    .eq("source_id", bookingId)
    .maybeSingle();
  if (!ce) return;

  const evTitle = `จองห้อง${roomName ? " " + roomName : ""}: ${title ?? "ไม่ระบุหัวข้อ"}`;
  if (ce.google_event_id) {
    const r = await updateEvent("room", ce.google_event_id, { title: evTitle, startAt, endAt, allDay: false });
    if (r?.etag) await admin.from("calendar_events").update({ google_etag: r.etag, last_synced_at: new Date().toISOString() }).eq("id", ce.id);
  } else {
    const r = await createEvent("room", { title: evTitle, startAt, endAt, allDay: false });
    if (r?.id) await admin.from("calendar_events").update({ google_event_id: r.id, google_etag: r.etag, last_synced_at: new Date().toISOString() }).eq("id", ce.id);
  }
}

export async function deleteRoomFromGoogle(bookingId: string) {
  const admin = createAdminClient();
  const { data: ce } = await admin
    .from("calendar_events")
    .select("google_event_id")
    .eq("source_module", "room")
    .eq("source_id", bookingId)
    .maybeSingle();
  if (ce?.google_event_id) await deleteEvent("room", ce.google_event_id);
  // See deleteVanFromGoogle — the 0007 trigger only fires on UPDATE, not DELETE.
  await admin.from("calendar_events").delete().eq("source_module", "room").eq("source_id", bookingId);
}

export async function pushCameraToGoogle(bookingId: string, purpose: string | null, startAt: string, endAt: string) {
  const admin = createAdminClient();
  const { data: ce } = await admin
    .from("calendar_events")
    .select("id, google_event_id")
    .eq("source_module", "camera")
    .eq("source_id", bookingId)
    .maybeSingle();
  if (!ce) return;

  const title = `จองกล้อง: ${purpose ?? "ไม่ระบุงาน"}`;
  if (ce.google_event_id) {
    const r = await updateEvent("camera", ce.google_event_id, { title, startAt, endAt, allDay: false });
    if (r?.etag) await admin.from("calendar_events").update({ google_etag: r.etag, last_synced_at: new Date().toISOString() }).eq("id", ce.id);
  } else {
    const r = await createEvent("camera", { title, startAt, endAt, allDay: false });
    if (r?.id) await admin.from("calendar_events").update({ google_event_id: r.id, google_etag: r.etag, last_synced_at: new Date().toISOString() }).eq("id", ce.id);
  }
}

export async function deleteCameraFromGoogle(bookingId: string) {
  const admin = createAdminClient();
  const { data: ce } = await admin
    .from("calendar_events")
    .select("google_event_id")
    .eq("source_module", "camera")
    .eq("source_id", bookingId)
    .maybeSingle();
  if (ce?.google_event_id) await deleteEvent("camera", ce.google_event_id);
  await admin.from("calendar_events").delete().eq("source_module", "camera").eq("source_id", bookingId);
}
