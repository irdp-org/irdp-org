import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { AnnouncementsAdminClient } from "@/components/admin/AnnouncementsAdminClient";
import { listAttachments } from "@/lib/attachments";
import type { AttachmentDto } from "@/lib/attachments-shared";

export const revalidate = 60; // server actions call revalidatePath on mutation

export type AdminAnnouncement = {
  id: string;
  title: string;
  body: string;
  category: string;
  is_published: boolean;
  notify_push: boolean;
  event_start_at: string | null;
  event_end_at: string | null;
  event_all_day: boolean;
  created_at: string;
  attachments: AttachmentDto[];
};

export default async function AdminAnnouncementsPage() {
  const employee = await getCurrentEmployee();
  if (!employee || !canEdit(employee.role)) redirect("/");

  const supabase = await createClient();
  const { data: announcements } = await supabase
    .from("announcements")
    .select("id, title, body, category, is_published, notify_push, event_start_at, event_end_at, event_all_day, created_at")
    .order("created_at", { ascending: false });
  const files = await listAttachments(["announcement"], (announcements ?? []).map((a) => a.id));
  const rows: AdminAnnouncement[] = (announcements ?? []).map((a) => ({ ...a, attachments: files.get(a.id) ?? [] }));

  return (
    <div>
      <PageHeader title="จัดการประกาศ" description="สร้างและเผยแพร่ข่าวสาร ประกาศ กิจกรรม" />
      <div className="px-4 md:px-6">
        <AnnouncementsAdminClient announcements={rows} />
      </div>
    </div>
  );
}
