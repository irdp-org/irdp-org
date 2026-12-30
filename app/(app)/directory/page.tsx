import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/shell/PageHeader";
import { getAvatarUrl } from "@/lib/storage";
import { DirectoryClient, type DirectoryEmployee } from "@/components/directory/DirectoryClient";
import type { EducationEntry } from "@/lib/database.types";
import { getCurrentEmployee } from "@/lib/auth";
import { loadPresenceMap } from "@/lib/presence";
import { lineHref } from "@/lib/line";

// Presence (online / last used / today's status) has to be fresh.
export const dynamic = "force-dynamic";

export default async function DirectoryPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { person } = await searchParams;
  const admin = createAdminClient();
  const viewer = await getCurrentEmployee();

  const [{ data: employees }, { data: depts }, presence, { data: lines }] = await Promise.all([
    admin
      .from("employees")
      .select(
        "id, full_name, nickname, department_id, position, avatar_url, role, phone, desk_phone, email, birthdate, employee_code, hire_date, education"
      )
      .eq("status", "active")
      .order("employee_code", { nullsFirst: false }),
    admin.from("departments").select("id, name").order("name"),
    loadPresenceMap(),
    // Asked separately so the directory still loads if the column isn't there yet (SQL 0084).
    admin.from("employees").select("id, line_contact").not("line_contact", "is", null),
  ]);
  const lineById = new Map((lines ?? []).map((l) => [l.id, l.line_contact]));

  // Who may open someone's employee dashboard (see /admin/employees/[id]).
  const canOpenDashboard = (deptId: string | null) =>
    !!viewer &&
    (viewer.role === "admin" || viewer.role === "hr" || viewer.role === "exec" ||
      (viewer.role === "dept_head" && !!viewer.department_id && viewer.department_id === deptId));

  const deptMap = new Map((depts ?? []).map((d) => [d.id, d.name]));

  const rows: DirectoryEmployee[] = (employees ?? []).map((e) => ({
    id: e.id,
    full_name: e.full_name,
    nickname: e.nickname,
    department_id: e.department_id,
    department_name: deptMap.get(e.department_id ?? "") ?? "",
    position: e.position,
    avatar_url: e.avatar_url,
    role: e.role,
    phone: e.phone,
    email: e.email,
    birthdate: e.birthdate,
    employee_code: e.employee_code,
    desk_phone: e.desk_phone,
    hire_date: e.hire_date,
    education: e.education as EducationEntry[],
    avatarSrc: getAvatarUrl(e.avatar_url),
    presence: (() => {
      const p = presence.get(e.id);
      return { online: p?.online ?? false, lastSeenText: p?.lastSeenText ?? null, kind: p?.kind ?? null, label: p?.label ?? null };
    })(),
    lineHref: lineHref(lineById.get(e.id)),
    dashboardHref: canOpenDashboard(e.department_id) ? `/admin/employees/${e.id}` : null,
  }));

  return (
    <div>
      <PageHeader title="สมุดรายชื่อ" description={`พนักงาน ${rows.length} คน`} />
      <DirectoryClient key={person ?? ""} employees={rows} meId={viewer?.id ?? null} initialId={person ?? null} />
    </div>
  );
}
