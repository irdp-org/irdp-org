"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, CheckCircle2, Circle, ListTodo, Paperclip, Plus, Search, Users, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shell/EmptyState";
import { MemberListDialog } from "@/components/shared/MemberListDialog";
import { cn } from "@/lib/utils";
import { OPEN_STATUSES, priorityOf, statusBadge, statusLabel, type TaskRow } from "@/lib/tasks";
import { setTaskStatus, addItTeamMember, removeItTeamMember } from "@/app/(app)/tasks/actions";
import { TaskFormSheet } from "./TaskFormSheet";
import { TaskDetailSheet } from "./TaskDetailSheet";

type Tab = "mine" | "assigned" | "it" | "overview";
type StatusFilter = "open" | "done" | "all";

export type TasksMe = { id: string; name: string; departmentId: string | null };
export type EmployeeOpt = { id: string; full_name: string; department_id: string | null };

const isOpen = (t: TaskRow) => OPEN_STATUSES.includes(t.status);

export function fmtDue(due: string) {
  return new Date(`${due}T00:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" });
}

export function TasksClient({
  rows,
  me,
  employees,
  departments,
  isItTeam,
  canOverview,
  isAdmin,
  itTeam,
  today,
  initialTab,
  initialOpenId,
}: {
  rows: TaskRow[];
  me: TasksMe;
  employees: EmployeeOpt[];
  departments: { id: string; name: string }[];
  isItTeam: boolean;
  canOverview: boolean;
  isAdmin: boolean;
  itTeam: { employee_id: string; full_name: string }[];
  today: string;
  initialTab: string | null;
  initialOpenId: string | null;
}) {
  const router = useRouter();
  const openFromUrl = initialOpenId ? rows.find((r) => r.id === initialOpenId) ?? null : null;
  const [tab, setTab] = useState<Tab>(() => {
    if (initialTab === "assigned" || initialTab === "it" || (initialTab === "overview" && canOverview)) return initialTab as Tab;
    if (openFromUrl?.kind === "it_request") return "it";
    if (openFromUrl && openFromUrl.assignee_id !== me.id && openFromUrl.created_by === me.id) return "assigned";
    return "mine";
  });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [query, setQuery] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [itMineOnly, setItMineOnly] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(openFromUrl?.id ?? null);
  const [form, setForm] = useState<{ mode: "task" | "it_request"; existing: TaskRow | null; key: number } | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const tasksOnly = rows.filter((r) => r.kind === "task");
  const itRows = rows.filter((r) => r.kind === "it_request");

  const base = useMemo(() => {
    switch (tab) {
      case "mine":
        return tasksOnly.filter((t) => t.assignee_id === me.id);
      case "assigned":
        return tasksOnly.filter((t) => t.created_by === me.id && t.assignee_id !== me.id);
      case "it":
        return itRows.filter((t) => (isItTeam || canOverview) && !itMineOnly ? true : t.created_by === me.id || t.assignee_id === me.id);
      case "overview":
        return tasksOnly;
    }
  }, [tab, tasksOnly, itRows, me.id, isItTeam, canOverview, itMineOnly]);

  const planNames = useMemo(() => [...new Set(tasksOnly.map((t) => t.plan_name).filter((p): p is string => !!p))].sort(), [tasksOnly]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return base
      .filter((t) => (statusFilter === "open" ? isOpen(t) : statusFilter === "done" ? !isOpen(t) : true))
      .filter((t) => (tab === "overview" && deptFilter ? t.department_id === deptFilter : true))
      .filter((t) => (tab === "overview" && personFilter ? t.assignee_id === personFilter : true))
      .filter((t) => ((tab === "overview" || tab === "mine" || tab === "assigned") && planFilter ? t.plan_name === planFilter : true))
      .filter((t) =>
        !q ? true : [t.title, t.detail, t.plan_name, t.assignee_name, t.creator_name, t.location, t.it_category].filter(Boolean).join(" ").toLowerCase().includes(q)
      )
      .sort((a, b) => {
        // Open first, then by due date (soonest, no-date last), then newest.
        if (isOpen(a) !== isOpen(b)) return isOpen(a) ? -1 : 1;
        const ad = a.due_date ?? "9999-12-31";
        const bd = b.due_date ?? "9999-12-31";
        if (ad !== bd) return ad < bd ? -1 : 1;
        return a.created_at < b.created_at ? 1 : -1;
      });
  }, [base, statusFilter, query, tab, deptFilter, personFilter, planFilter]);

  const counts = {
    mine: tasksOnly.filter((t) => t.assignee_id === me.id && isOpen(t)).length,
    assigned: tasksOnly.filter((t) => t.created_by === me.id && t.assignee_id !== me.id && isOpen(t)).length,
    it: (isItTeam ? itRows : itRows.filter((t) => t.created_by === me.id)).filter(isOpen).length,
  };

  const overdueMine = tasksOnly.filter((t) => t.assignee_id === me.id && isOpen(t) && t.due_date && t.due_date < today).length;

  function toggleDone(t: TaskRow) {
    startTransition(async () => {
      await setTaskStatus(t.id, isOpen(t) ? "done" : "todo");
      router.refresh();
    });
  }

  const tabs: { value: Tab; label: string; icon: typeof ListTodo; count?: number }[] = [
    { value: "mine", label: "งานของฉัน", icon: ListTodo, count: counts.mine },
    { value: "assigned", label: "ที่ฉันมอบหมาย", icon: Users, count: counts.assigned },
    { value: "it", label: "แจ้งซ่อม IT", icon: Wrench, count: counts.it },
    ...(canOverview ? [{ value: "overview" as Tab, label: "ภาพรวม", icon: CalendarClock }] : []),
  ];

  const detail = detailId ? rows.find((r) => r.id === detailId) ?? null : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1 text-sm [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setTab(t.value)}
            className={cn(
              "flex shrink-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 font-medium transition-colors",
              tab === t.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
            {!!t.count && <span className={cn("rounded-full px-1.5 text-xs", tab === t.value ? "bg-white/20" : "bg-primary/10 text-primary")}>{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === "mine" && overdueMine > 0 && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">มีงานเกินกำหนด {overdueMine} รายการ</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-border p-0.5 text-xs">
          {(
            [
              ["open", tab === "it" ? "ยังไม่เสร็จ" : "ค้างอยู่"],
              ["done", "เสร็จ/ยกเลิก"],
              ["all", "ทั้งหมด"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setStatusFilter(v)} className={cn("rounded-md px-2.5 py-1", statusFilter === v ? "bg-foreground text-background" : "text-muted-foreground")}>
              {label}
            </button>
          ))}
        </div>
        {tab === "it" && (isItTeam || canOverview) && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={itMineOnly} onChange={(e) => setItMineOnly(e.target.checked)} /> เฉพาะที่เกี่ยวกับฉัน
          </label>
        )}
        <div className="ml-auto flex gap-2">
          {tab === "it" && isAdmin && (
            <Button size="sm" variant="outline" onClick={() => setTeamOpen(true)}>ทีม IT ({itTeam.length})</Button>
          )}
          {tab === "it" ? (
            <Button size="sm" onClick={() => setForm({ mode: "it_request", existing: null, key: Date.now() })}>
              <Plus className="mr-1 h-4 w-4" /> แจ้งซ่อม
            </Button>
          ) : (
            <Button size="sm" onClick={() => setForm({ mode: "task", existing: null, key: Date.now() })}>
              <Plus className="mr-1 h-4 w-4" /> สร้างงาน
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหางาน" className="pl-9" />
        </div>
        {tab === "overview" && (
          <>
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">ทุกฝ่าย</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">ทุกคน</option>
              {employees.filter((e) => !deptFilter || e.department_id === deptFilter).map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
            </select>
          </>
        )}
        {tab !== "it" && planNames.length > 0 && (
          <select value={planFilter} onChange={(e) => setPlanFilter(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            <option value="">ทุกแผนงาน</option>
            {planNames.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={tab === "it" ? Wrench : ListTodo}
          title={tab === "it" ? "ไม่มีเรื่องแจ้งซ่อม" : "ไม่มีงาน"}
          description={tab === "it" ? "อุปกรณ์มีปัญหา? กด 'แจ้งซ่อม' แล้วทีม IT จะได้รับแจ้งเตือนทันที" : "กด 'สร้างงาน' เพื่อจดงานของตัวเองหรือมอบหมายให้คนอื่น"}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((t) => {
            const overdue = isOpen(t) && !!t.due_date && t.due_date < today;
            const pr = priorityOf(t.priority);
            const canTick = t.kind === "task" && (t.assignee_id === me.id || t.created_by === me.id);
            return (
              <div key={t.id} className="flex items-start gap-3 rounded-xl border border-border bg-white px-3 py-3 shadow-sm">
                {canTick ? (
                  <button type="button" disabled={isPending} onClick={() => toggleDone(t)} aria-label={isOpen(t) ? "ทำเครื่องหมายว่าเสร็จ" : "ยกเลิกเสร็จ"} className="mt-0.5 shrink-0">
                    {isOpen(t) ? <Circle className="h-5 w-5 text-muted-foreground" /> : <CheckCircle2 className="h-5 w-5 text-green-600" />}
                  </button>
                ) : (
                  <span className="mt-0.5 shrink-0">{t.kind === "it_request" ? <Wrench className="h-5 w-5 text-muted-foreground" /> : <ListTodo className="h-5 w-5 text-muted-foreground" />}</span>
                )}
                <button type="button" onClick={() => setDetailId(t.id)} className="flex min-w-0 flex-1 flex-col gap-1 text-left">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cn("font-medium text-foreground", !isOpen(t) && "text-muted-foreground line-through")}>{t.title}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", statusBadge(t.status))}>{statusLabel(t.status, t.kind)}</span>
                    {(t.priority === "high" || t.priority === "urgent") && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", pr.badge)}>{pr.label}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    {t.kind === "task" ? (
                      <>
                        {tab !== "mine" && <span>ผู้รับ: {t.assignee_name ?? "—"}</span>}
                        {t.created_by !== me.id && t.created_by !== t.assignee_id && <span>จาก: {t.creator_name}</span>}
                        {t.plan_name && <span className="rounded bg-indigo-50 px-1.5 text-indigo-700">{t.plan_name}</span>}
                      </>
                    ) : (
                      <>
                        {t.created_by !== me.id && <span>ผู้แจ้ง: {t.creator_name}</span>}
                        {t.it_category && <span>{t.it_category}</span>}
                        {t.location && <span>@ {t.location}</span>}
                        <span>ผู้รับเรื่อง: {t.assignee_name ?? "ยังไม่มี"}</span>
                      </>
                    )}
                    {t.due_date && <span className={cn(overdue && "font-medium text-red-600")}>กำหนด {fmtDue(t.due_date)}{overdue ? " (เกินกำหนด)" : ""}</span>}
                    {t.file_count > 0 && <span className="inline-flex items-center gap-0.5"><Paperclip className="h-3 w-3" />{t.file_count}</span>}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <TaskFormSheet
          key={form.key}
          open
          onOpenChange={(o) => !o && setForm(null)}
          mode={form.mode}
          existing={form.existing}
          me={me}
          employees={employees}
          planNames={planNames}
        />
      )}

      {detail && (
        <TaskDetailSheet
          key={detail.id}
          task={detail}
          open
          onOpenChange={(o) => !o && setDetailId(null)}
          me={me}
          isItTeam={isItTeam}
          isAdmin={isAdmin}
          today={today}
          onEdit={() => {
            setForm({ mode: detail.kind, existing: detail, key: Date.now() });
            setDetailId(null);
          }}
        />
      )}

      {isAdmin && (
        <MemberListDialog
          open={teamOpen}
          onOpenChange={setTeamOpen}
          title="ทีม IT"
          description="รายชื่อนี้เห็นคิวแจ้งซ่อมทั้งหมด รับเรื่อง/ปิดงานได้ และเขียนบทความในคลังความรู้ได้"
          emptyText="ยังไม่มีทีม IT"
          controllers={itTeam}
          employeeOptions={employees}
          onAdd={addItTeamMember}
          onRemove={removeItTeamMember}
        />
      )}
    </div>
  );
}
