import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { AnnouncementDetailClient } from "@/components/announcements/AnnouncementDetailClient";
import { listAttachments } from "@/lib/attachments";
import { eventDateLabel } from "@/lib/announcement-shared";

const CATEGORY_LABELS: Record<string, string> = {
  news: "ข่าวสาร",
  event: "กิจกรรม",
  announcement: "ประกาศ",
  activity: "ประชาสัมพันธ์",
};

export default async function AnnouncementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const employee = await getCurrentEmployee();
  if (!employee) redirect("/");

  const supabase = await createClient();
  const [{ data: ann }, { data: comments }] = await Promise.all([
    supabase
      .from("announcements")
      .select("id, title, body, category, created_at, updated_at, event_start_at, event_end_at, event_all_day")
      .eq("id", id)
      .single(),
    supabase
      .from("announcement_comments")
      .select("id, body, created_at, employee_id, employees(full_name, avatar_url)")
      .eq("announcement_id", id)
      .order("created_at", { ascending: true }),
  ]);

  if (!ann) notFound();
  // ann was read with the viewer's own session (published, or admin/HR) — so are its files.
  const files = (await listAttachments(["announcement"], [ann.id])).get(ann.id) ?? [];

  return (
    <div className="flex flex-col gap-4 pb-6">
      <PageHeader
        title={CATEGORY_LABELS[ann.category] ?? "ประกาศ"}
        description={new Date(ann.created_at).toLocaleDateString("th-TH", {
          day: "numeric", month: "long", year: "numeric",
        })}
      />
      <AnnouncementDetailClient
        announcement={ann}
        eventLabel={ann.event_start_at ? eventDateLabel(ann.event_start_at, ann.event_end_at, ann.event_all_day) : null}
        attachments={files}
        comments={(comments ?? []).map((c) => ({
          id: c.id,
          body: c.body,
          created_at: c.created_at,
          employee_id: c.employee_id,
          employee_name: (c.employees as { full_name?: string } | null)?.full_name ?? "ไม่ทราบชื่อ",
        }))}
        currentEmployeeId={employee.id}
        isEditor={employee.role === "admin" || employee.role === "hr"}
      />
    </div>
  );
}
