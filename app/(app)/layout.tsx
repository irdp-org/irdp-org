import { redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { TRAINING_DEPT_NAMES } from "@/lib/training";
import { TopBar } from "@/components/shell/TopBar";
import { SideNav } from "@/components/shell/SideNav";
import { BottomTabBar } from "@/components/shell/BottomTabBar";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { PresenceHeartbeat } from "@/components/presence/PresenceHeartbeat";
import { ViewportFix } from "@/components/shell/ViewportFix";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const employee = await getCurrentEmployee();
  if (!employee) redirect("/pending");

  let isTrainingDept = false;
  let isDocumentDept = false;
  if (employee.department_id) {
    const admin = createAdminClient();
    const { data: dept } = await admin
      .from("departments")
      .select("name")
      .eq("id", employee.department_id)
      .single();
    isTrainingDept = !!dept?.name && TRAINING_DEPT_NAMES.includes(dept.name);
    isDocumentDept = dept?.name === "ธุรการ";
  }

  return (
    <div className="flex min-h-svh flex-col">
      <TopBar employee={employee} />
      <div className="flex flex-1">
        <SideNav role={employee.role} isTrainingDept={isTrainingDept} isDocumentDept={isDocumentDept} />
        <main className="flex-1 min-w-0 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
      </div>
      <BottomTabBar role={employee.role} isTrainingDept={isTrainingDept} isDocumentDept={isDocumentDept} />
      <InstallPrompt />
      <PresenceHeartbeat />
      <ViewportFix />
    </div>
  );
}
