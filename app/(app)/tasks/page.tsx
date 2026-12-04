import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdmin, isOversight } from "@/lib/rbac";
import { bkkDateKey } from "@/lib/format-th";
import { PageHeader } from "@/components/shell/PageHeader";
import { TasksClient } from "@/components/tasks/TasksClient";
import type { TaskRow } from "@/lib/tasks";

export const dynamic = "force-dynamic";

const DONE_WINDOW_DAYS = 120; // finished/cancelled items older than this drop off the lists

function daysAgoIso(days: number) {
  return new Date(Date.now() - days * 86400000).toISOString();
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string; open?: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) return null;
  const { tab, open } = await searchParams;

  const supabase = await createClient();
  const since = daysAgoIso(DONE_WINDOW_DAYS);

  // RLS (0066) already limits rows to what this person may see.
  const [{ data: tasks }, { data: people }, { data: depts }, { data: team }] = await Promise.all([
    supabase
      .from("tasks")
      .select("id, kind, title, detail, plan_name, department_id, created_by, assignee_id, due_date, priority, status, it_category, location, result_note, completed_at, drive_folder_id, created_at, updated_at")
      .or(`status.in.(todo,in_progress,waiting),updated_at.gte.${since}`)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("employee_directory").select("id, full_name, department_id").eq("status", "active").order("full_name"),
    supabase.from("departments").select("id, name").order("name"),
    supabase.from("it_team").select("employee_id"),
  ]);

  const taskIds = (tasks ?? []).map((t) => t.id);
  const { data: fileRows } = taskIds.length
    ? await supabase.from("task_files").select("task_id").in("task_id", taskIds)
    : { data: [] };
  const fileCount = new Map<string, number>();
  for (const f of fileRows ?? []) fileCount.set(f.task_id, (fileCount.get(f.task_id) ?? 0) + 1);

  // Names for people who may no longer be active (creator/assignee of older tasks).
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const missing = [...new Set((tasks ?? []).flatMap((t) => [t.created_by, t.assignee_id]).filter((x): x is string => !!x && !nameById.has(x)))];
  if (missing.length) {
    const { data: extra } = await supabase.from("employee_directory").select("id, full_name").in("id", missing);
    for (const p of extra ?? []) nameById.set(p.id, p.full_name);
  }
  const deptName = new Map((depts ?? []).map((d) => [d.id, d.name]));

  const rows: TaskRow[] = (tasks ?? []).map((t) => ({
    ...t,
    creator_name: nameById.get(t.created_by) ?? "—",
    assignee_name: t.assignee_id ? nameById.get(t.assignee_id) ?? "—" : null,
    department_name: t.department_id ? deptName.get(t.department_id) ?? null : null,
    file_count: fileCount.get(t.id) ?? 0,
  }));

  const itTeamIds = new Set((team ?? []).map((m) => m.employee_id));
  const isItTeam = itTeamIds.has(me.id);

  return (
    <div>
      <PageHeader title="งาน" description="มอบหมาย/ติดตามงาน และแจ้งซ่อม IT" />
      <div className="px-4 md:px-6">
        <TasksClient
          rows={rows}
          me={{ id: me.id, name: me.full_name, departmentId: me.department_id }}
          employees={(people ?? []).map((p) => ({ id: p.id, full_name: p.full_name, department_id: p.department_id }))}
          departments={depts ?? []}
          isItTeam={isItTeam}
          canOverview={isOversight(me.role) || me.role === "dept_head"}
          isAdmin={isAdmin(me.role)}
          itTeam={(team ?? []).map((m) => ({ employee_id: m.employee_id, full_name: nameById.get(m.employee_id) ?? "—" }))}
          today={bkkDateKey(new Date())}
          initialTab={tab ?? null}
          initialOpenId={open ?? null}
        />
      </div>
    </div>
  );
}
