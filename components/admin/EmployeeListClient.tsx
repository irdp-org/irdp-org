"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { Plus, Users, Search, Pencil, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shell/EmptyState";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { EmployeeSheet } from "./EmployeeSheet";
import { EmployeeDetailDialog } from "./EmployeeDetailDialog";
import { roleLabelTh } from "@/lib/rbac";
import type { RoleT, EmployeeStatusT, EducationEntry, WorkHistoryEntry, TrainingHistoryEntry } from "@/lib/database.types";

function initialsOf(fullName: string) {
  return fullName.trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}

const STATUS_TABS: { key: "all" | EmployeeStatusT; label: string }[] = [
  { key: "all", label: "ทั้งหมด" },
  { key: "active", label: "ทำงานอยู่" },
  { key: "inactive", label: "ลาออก/ปิด" },
  { key: "pending", label: "รอเชื่อมบัญชี" },
];

export type EmployeeRow = {
  id: string;
  email: string;
  full_name: string;
  nickname?: string | null;
  employee_code?: string | null;
  department_id: string | null;
  role: RoleT;
  position: string | null;
  status: EmployeeStatusT;
  hire_date?: string | null;
  phone?: string | null;
  birthdate?: string | null;
  avatar_url?: string | null;
  avatarUrl?: string | null;
  address?: string | null;
  desk_phone?: string | null;
  line_contact?: string | null;
  printer_code?: string | null;
  contract_sick_days?: number | null;
  contract_personal_days?: number | null;
  contract_vacation_days?: number | null;
  /** Locker number (asset tag LK-<n> without the prefix) this person holds. */
  locker_no?: string | null;
  education?: EducationEntry[] | null;
  work_history?: WorkHistoryEntry[] | null;
  training_history?: TrainingHistoryEntry[] | null;
};

export function EmployeeListClient({
  employees,
  departments,
  initialEditId,
}: {
  employees: EmployeeRow[];
  departments: { id: string; name: string }[];
  /** ?edit=<id> — the employee dashboard's "แก้ไข" button lands here with the sheet open. */
  initialEditId?: string | null;
}) {
  const [editing, setEditing] = useState<EmployeeRow | null>(() => employees.find((e) => e.id === initialEditId) ?? null);
  const [sheetOpen, setSheetOpen] = useState(() => !!initialEditId && employees.some((e) => e.id === initialEditId));
  const [detailEmployee, setDetailEmployee] = useState<EmployeeRow | null>(null);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | EmployeeStatusT>("all");
  const departmentNameById = new Map(departments.map((d) => [d.id, d.name]));

  const filtered = useMemo(() => {
    let list = employees;
    if (deptFilter !== "all") list = list.filter((e) => e.department_id === deptFilter);
    if (statusFilter !== "all") list = list.filter((e) => e.status === statusFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.full_name.toLowerCase().includes(q) ||
          e.email.toLowerCase().includes(q) ||
          (e.nickname?.toLowerCase().includes(q)) ||
          (e.position?.toLowerCase().includes(q))
      );
    }
    return list;
  }, [employees, deptFilter, statusFilter, search]);

  return (
    <div className="flex flex-col gap-4">
      <Button
        type="button"
        className="self-start"
        onClick={() => {
          setEditing(null);
          setSheetOpen(true);
        }}
      >
        <Plus className="h-4 w-4" /> เพิ่มพนักงาน
      </Button>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="ค้นหาชื่อ อีเมล ตำแหน่ง..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      {/* Status filter pills */}
      <div className="flex gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
        {STATUS_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setStatusFilter(t.key)}
            className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              statusFilter === t.key
                ? "bg-primary text-primary-foreground"
                : "bg-surface border border-border text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Department filter */}
      <select
        value={deptFilter}
        onChange={(e) => setDeptFilter(e.target.value)}
        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="all">ทุกฝ่าย</option>
        {departments.map((d) => (
          <option key={d.id} value={d.id}>{d.name}</option>
        ))}
      </select>

      <p className="text-sm text-muted-foreground">พบ {filtered.length} คน</p>

      {filtered.length === 0 ? (
        <EmptyState icon={Users} title="ไม่พบพนักงาน" />
      ) : (
        <ul className="flex flex-col gap-2">
          {filtered.map((emp) => (
            <li
              key={emp.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3"
            >
              <Link href={`/admin/employees/${emp.id}`} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <Avatar className="h-9 w-9 shrink-0">
                  {emp.avatarUrl && <AvatarImage src={emp.avatarUrl} alt={emp.full_name} />}
                  <AvatarFallback className="text-xs">{initialsOf(emp.full_name)}</AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <span className="truncate font-medium text-foreground">{emp.full_name}</span>
                  <span className="truncate text-muted-foreground">
                    {emp.email} · {emp.department_id ? departmentNameById.get(emp.department_id) : "—"} ·{" "}
                    {roleLabelTh[emp.role]}
                    {emp.position ? ` · ${emp.position}` : ""}
                  </span>
                </div>
              </Link>
              <div className="flex shrink-0 items-center gap-1">
                {emp.status === "inactive" && <Badge variant="outline">ปิดการใช้งาน</Badge>}
                {emp.status === "pending" && <Badge variant="secondary">รอเชื่อมบัญชี</Badge>}
                <button
                  type="button"
                  onClick={() => setDetailEmployee(emp)}
                  className="rounded-lg p-2 text-muted-foreground hover:bg-border hover:text-foreground"
                  aria-label={`แก้ไข ${emp.full_name}`}
                  title="แก้ไข / ปิดการใช้งาน"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <ChevronRight className="h-4 w-4 text-muted-foreground/40" />
              </div>
            </li>
          ))}
        </ul>
      )}

      <EmployeeSheet
        key={editing?.id ?? "new"}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        departments={departments}
        existing={editing}
      />

      <EmployeeDetailDialog
        employee={detailEmployee}
        departmentName={
          detailEmployee?.department_id ? (departmentNameById.get(detailEmployee.department_id) ?? "—") : "—"
        }
        onOpenChange={(open) => !open && setDetailEmployee(null)}
        onEdit={() => {
          if (!detailEmployee) return;
          setEditing(detailEmployee);
          setDetailEmployee(null);
          setSheetOpen(true);
        }}
      />
    </div>
  );
}
