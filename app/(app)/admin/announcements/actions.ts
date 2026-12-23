"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { notify } from "@/lib/notify";
import { fromZonedTime } from "date-fns-tz";
import { syncAnnouncementCalendar } from "@/lib/announcement-calendar";
import { attachmentIdsFrom, linkAttachments, trashAttachmentsOf } from "@/lib/attachments";

/** Optional calendar date(s) of an announcement — all-day by default, or a time range. */
function parseEventFields(formData: FormData):
  | { error: string }
  | { event_start_at: string | null; event_end_at: string | null; event_all_day: boolean } {
  if (formData.get("event_on") !== "1") return { event_start_at: null, event_end_at: null, event_all_day: true };
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
  const startDate = String(formData.get("event_start_date") ?? "");
  const endDate = String(formData.get("event_end_date") || startDate);
  const allDay = formData.get("event_all_day") === "1";
  const startTime = String(formData.get("event_start_time") ?? "");
  const endTime = String(formData.get("event_end_time") ?? "");
  if (!DATE.test(startDate) || !DATE.test(endDate)) return { error: "กรุณาเลือกวันที่ที่จะขึ้นปฏิทิน" };
  if (!allDay && (!TIME.test(startTime) || !TIME.test(endTime))) return { error: "กรุณาระบุเวลาเริ่ม–สิ้นสุด (หรือเลือก \"ทั้งวัน\")" };
  const start = fromZonedTime(`${startDate}T${allDay ? "00:00" : startTime}:00`, "Asia/Bangkok");
  const end = fromZonedTime(`${endDate}T${allDay ? "23:59:59" : `${endTime}:00`}`, "Asia/Bangkok");
  if (end <= start) return { error: "วัน/เวลาสิ้นสุดต้องหลังวัน/เวลาเริ่ม" };
  return { event_start_at: start.toISOString(), event_end_at: end.toISOString(), event_all_day: allDay };
}

async function assertEditor() {
  const employee = await getCurrentEmployee();
  if (!employee || !canEdit(employee.role)) throw new Error("ไม่มีสิทธิ์");
  return employee;
}

const CATEGORY_LABELS: Record<string, string> = {
  news: "ข่าวสาร",
  event: "กิจกรรม",
  announcement: "ประกาศ",
  activity: "ประชาสัมพันธ์",
};

export async function createAnnouncement(formData: FormData) {
  try {
    const employee = await assertEditor();
    const title = String(formData.get("title") ?? "").trim();
    const body = String(formData.get("body") ?? "").trim();
    const category = String(formData.get("category") ?? "news");
    const is_published = formData.get("is_published") === "1";
    const notify_push = formData.get("notify_push") === "1";

    if (!title) return { error: "กรุณากรอกหัวข้อ" };
    if (!body) return { error: "กรุณากรอกเนื้อหา" };
    const ev = parseEventFields(formData);
    if ("error" in ev) return { error: ev.error };

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("announcements")
      .insert({ title, body, category, is_published, notify_push, ...ev, created_by: employee.id })
      .select("id")
      .single();
    if (error) return { error: error.message };

    let warning: string | undefined;
    if (data) {
      const ids = attachmentIdsFrom(formData);
      if (ids.length) {
        const res = await linkAttachments("announcement", data.id, ids, employee);
        if (res.error) warning = `บันทึกประกาศแล้ว แต่แนบไฟล์ไม่สำเร็จ: ${res.error}`;
      }
      await syncAnnouncementCalendar(data.id);
    }

    if (is_published && notify_push && data) {
      await broadcastAnnouncement(data.id, title, body);
    }

    revalidatePath("/announcements");
    revalidatePath("/admin/announcements");
    revalidatePath("/calendar");
    return { id: data?.id, warning };
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

export async function updateAnnouncement(id: string, formData: FormData) {
  try {
    const employee = await assertEditor();
    const title = String(formData.get("title") ?? "").trim();
    const body = String(formData.get("body") ?? "").trim();
    const category = String(formData.get("category") ?? "news");
    const is_published = formData.get("is_published") === "1";
    const notify_push = formData.get("notify_push") === "1";

    if (!title) return { error: "กรุณากรอกหัวข้อ" };
    if (!body) return { error: "กรุณากรอกเนื้อหา" };
    const ev = parseEventFields(formData);
    if ("error" in ev) return { error: ev.error };

    const admin = createAdminClient();

    // Fetch previous published state to detect newly published
    const { data: prev } = await admin
      .from("announcements")
      .select("is_published")
      .eq("id", id)
      .single();

    const { error } = await admin
      .from("announcements")
      .update({ title, body, category, is_published, notify_push, ...ev, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) return { error: error.message };

    // Files picked in the edit form are attached straight away (recordId); link any staged ones too.
    const ids = attachmentIdsFrom(formData);
    if (ids.length) await linkAttachments("announcement", id, ids, employee);
    await syncAnnouncementCalendar(id);

    // Broadcast only when newly published and notify_push is on
    if (is_published && !prev?.is_published && notify_push) {
      await broadcastAnnouncement(id, title, body);
    }

    revalidatePath("/announcements");
    revalidatePath(`/announcements/${id}`);
    revalidatePath("/admin/announcements");
    revalidatePath("/calendar");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

export async function deleteAnnouncement(id: string) {
  try {
    await assertEditor();
    const admin = createAdminClient();
    const { error } = await admin.from("announcements").delete().eq("id", id);
    if (error) return { error: error.message };
    await syncAnnouncementCalendar(id); // announcement gone → its calendar entry goes too
    await trashAttachmentsOf(["announcement"], id);
    revalidatePath("/announcements");
    revalidatePath("/admin/announcements");
    revalidatePath("/calendar");
    return {};
  } catch {
    return { error: "ไม่มีสิทธิ์" };
  }
}

/** Fan-out push + in-app notification to every employee */
async function broadcastAnnouncement(announcementId: string, title: string, body: string) {
  const admin = createAdminClient();
  const { data: employees } = await admin
    .from("employees")
    .select("id")
    .eq("status", "active");
  if (!employees?.length) return;

  await Promise.allSettled(
    employees.map((e) =>
      notify({
        userId: e.id,
        type: "announcement",
        title,
        body: body.slice(0, 120),
        link: `/announcements/${announcementId}`,
      })
    )
  );
}
