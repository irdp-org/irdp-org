import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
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
  const [{ data: employees }, { data: departments }, { data: lockers }, { data: lines }] = await Promise.all([
    supabase
      .from("employees")
      .select(
        "id, email, full_name, nickname, employee_code, department_id, role, position, status, hire_date, phone, birthdate, avatar_url, address, desk_phone, education, work_history, training_history, printer_code, contract_sick_days, contract_personal_days, contract_vacation_days"
      )
      .order("full_name"),
    supabase.from("departments").select("id, name").order("name"),
    createAdminClient().from("assets").select("asset_tag, current_holder_id").eq("category", "locker_key").not("current_holder_id", "is", null),
    createAdminClient().from("employees").select("id, line_contact").not("line_contact", "is", null),
  ]);
  const lineByEmployee = new Map((lines ?? []).map((l) => [l.id, l.line_contact]));
  const lockerByEmployee = new Map((lockers ?? []).map((l) => [l.current_holder_id!, (l.asset_tag ?? "").replace(/^LK-/, "")]));

  const employeeRows: EmployeeRow[] = (employees ?? []).map((e) => ({
    ...e,
    avatarUrl: getAvatarUrl(e.avatar_url),
    locker_no: lockerByEmployee.get(e.id) ?? null,
    line_contact: lineByEmployee.get(e.id) ?? null,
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
