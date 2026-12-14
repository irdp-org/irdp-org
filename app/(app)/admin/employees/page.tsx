import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { canEdit } from "@/lib/rbac";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmployeeListClient, type EmployeeRow } from "@/components/admin/EmployeeListClient";
import { getAvatarUrl } from "@/lib/storage";

export default async function EmployeesAdminPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams;
  const employee = await getCurrentEmployee();
  if (!employee || !canEdit(employee.role)) redirect("/");

  const supabase = await createClient();
  const [{ data: employees }, { data: departments }] = await Promise.all([
    supabase
      .from("employees")
      .select(
        "id, email, full_name, nickname, employee_code, department_id, role, position, status, hire_date, phone, birthdate, avatar_url, address, desk_phone, education, work_history, training_history, printer_code"
      )
      .order("full_name"),
    supabase.from("departments").select("id, name").order("name"),
  ]);

  const employeeRows: EmployeeRow[] = (employees ?? []).map((e) => ({
    ...e,
    avatarUrl: getAvatarUrl(e.avatar_url),
  }));

  return (
    <div>
      <PageHeader title="จัดการพนักงาน" description="เพิ่ม/แก้ไขข้อมูลพนักงาน ฝ่าย และสิทธิ์" />
      <div className="px-4 md:px-6">
        <EmployeeListClient employees={employeeRows} departments={departments ?? []} initialEditId={edit ?? null} />
      </div>
    </div>
  );
}
