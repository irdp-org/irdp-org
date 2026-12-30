import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdminVault } from "@/components/vault/AdminVault";
import { openShared } from "@/lib/vault-server";
import { cleanEntry } from "@/lib/vault-shared";
import { getCurrentEmployee } from "@/lib/auth";
import { loadEmployee360, logProfileView } from "@/lib/employee-360";
import { Employee360Tabs } from "@/components/admin/employee360/Employee360Tabs";
import {
  AssetsPanel,
  Employee360Header,
  Employee360Kpis,
  OverviewPanel,
  PersonalPanel,
  TimeLeavePanel,
  UsagePanel,
} from "@/components/admin/employee360/Employee360Sections";

export const dynamic = "force-dynamic";

/**
 * Per-employee dashboard. Who sees what (agreed 2026-12-14):
 *   admin / hr   — everything (hr: assets read-only; editing assets stays in /admin/assets)
 *   dept_head    — own department only; no personal details, no assets/IT
 *   exec         — everyone; same limited view as dept_head
 * Data is read with the service client, so these checks are the gate — only
 * the panels a viewer may see are rendered and sent to the browser.
 */
export default async function EmployeeDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ year?: string; tab?: string }>;
}) {
  const { id } = await params;
  const { year: yearParam, tab } = await searchParams;
  const viewer = await getCurrentEmployee();
  if (!viewer) redirect("/");

  const admin = createAdminClient();
  const { data: target } = await admin.from("employees").select("id, department_id").eq("id", id).maybeSingle();
  if (!target) notFound();

  const full = viewer.role === "admin" || viewer.role === "hr";
  const sameDeptHead = viewer.role === "dept_head" && !!viewer.department_id && viewer.department_id === target.department_id;
  const exec = viewer.role === "exec";
  if (!full && !sameDeptHead && !exec) redirect("/");

  const thisYear = new Date().getFullYear();
  const parsedYear = Number(yearParam);
  const year = Number.isInteger(parsedYear) && parsedYear >= thisYear - 5 && parsedYear <= thisYear ? parsedYear : thisYear;

  const data = await loadEmployee360(id, year);
  if (!data) notFound();

  // Admin only, and only what the owner left visible. Names here; a password needs a logged reveal.
  const { data: shared } = viewer.role === "admin" ? await admin.from("vault_items").select("id, data").eq("employee_id", id).eq("admin_visible", true).order("created_at") : { data: null };
  const vault = (shared ?? []).map((i) => {
    const plain = openShared(i.data);
    return { id: i.id, label: plain ? cleanEntry(JSON.parse(plain)).label : "(เปิดไม่ได้)" };
  });

  // PDPA trail: who opened whose dashboard.
  await logProfileView(viewer.id, id);

  const tabs = [
    { key: "overview", label: "ภาพรวม" },
    ...(full ? [{ key: "personal", label: "ข้อมูลบุคคล" }, { key: "assets", label: "ทรัพย์สิน" }] : []),
    { key: "time", label: "เวลาและการลา" },
    { key: "usage", label: "การใช้งานระบบ" },
  ];
  const panels = {
    overview: <OverviewPanel data={data} year={year} showCompleteness={full} />,
    ...(full
      ? {
          personal: <PersonalPanel data={data} showViewers={viewer.role === "admin"} />,
          assets: <AssetsPanel data={data} />,
        }
      : {}),
    time: <TimeLeavePanel data={data} timelineHref={`/reports/timeline?person=${id}`} />,
    usage: <UsagePanel data={data} />,
  };

  return (
    <div className="flex flex-col gap-4 px-4 pb-8 pt-4 md:px-6">
      {full && (
        <Link href="/admin/employees" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4" /> จัดการพนักงาน
        </Link>
      )}
      <Employee360Header data={data} showAssets={full} editHref={full ? `/admin/employees?edit=${id}` : null} />
      <Employee360Kpis data={data} showAssets={full} />
      {vault.length > 0 && <AdminVault items={vault} />}
      <Employee360Tabs
        tabs={tabs}
        panels={panels}
        initialTab={tab ?? "overview"}
        year={year}
        years={[thisYear, thisYear - 1, thisYear - 2]}
      />
    </div>
  );
}
