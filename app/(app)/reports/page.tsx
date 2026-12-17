export const revalidate = 300; // reports data: refresh every 5 min

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { getSignedUrl, getSignedCheckinPhotoUrl } from "@/lib/storage";
import { PageHeader } from "@/components/shell/PageHeader";
import { LEAVE_LABELS_TH, LEAVE_STATUS_LABELS_TH, formatLeaveAmount } from "@/lib/leave";
import { FIELD_TYPE_LABELS_TH, FIELD_STATUS_LABELS_TH } from "@/lib/ot";
import { ReportClient, type ReportData } from "@/components/reports/ReportClient";
import { ReportTable, type ReportRow } from "@/components/reports/ReportTable";
import { bkkDateKey, bkkTimeHHMM } from "@/lib/format-th";

const ALLOWED = ["hr", "admin", "exec", "dept_head"];

function monthRange() {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; dept?: string; person?: string }>;
}) {
  const employee = await getCurrentEmployee();
  if (!employee || !ALLOWED.includes(employee.role)) redirect("/");

  const { from: fromParam, to: toParam, dept: deptParam, person: personParam } = await searchParams;
  const defaults = monthRange();
  const from = fromParam ?? defaults.from;
  const to = toParam ?? defaults.to;

  // from/to are date-only strings (yyyy-MM-dd); make inclusive range for timestamptz columns
  const fromTs = `${from}T00:00:00+07:00`;
  const toTs = `${to}T23:59:59+07:00`;

  const supabase = await createClient();

  const [
    { data: leaveRows },
    { data: fieldRows },
    { data: departments },
    { data: employees },
    { data: leaveDetailRows },
    { data: fieldDetailRows },
    { data: workLocations },
  ] = await Promise.all([
    supabase
      .from("leave_requests")
      .select("employee_id, leave_code, hours")
      .eq("status", "approved")
      .gte("start_at", fromTs)
      .lte("end_at", toTs),
    supabase
      .from("field_requests")
      .select("employee_id, pay_x1_hours, pay_x15_hours, pay_x3_hours, ot_hours")
      .eq("status", "approved")
      .not("ot_hours", "is", null)
      .gte("work_date", from)
      .lte("work_date", to),
    supabase.from("departments").select("id, name").order("name"),
    supabase.from("employee_directory").select("id, full_name, department_id").eq("status", "active").order("full_name"),
    // Row-level detail for the searchable table — unfiltered by status so
    // admin/hr can see draft/submitted/rejected items too, not just approved.
    supabase
      .from("leave_requests")
      .select("id, employee_id, leave_code, start_at, end_at, hours, status, reason, cert_url, exported_at, approver_id, decided_at")
      .gte("start_at", fromTs)
      .lte("end_at", toTs),
    supabase
      .from("field_requests")
      .select("id, employee_id, type, location_id, location_text, work_date, planned_start, planned_end, ot_hours, status, reason, attachments")
      .gte("work_date", from)
      .lte("work_date", to),
    supabase.from("work_locations").select("id, name"),
  ]);

  const empDeptMap = new Map<string, string>(
    (employees ?? []).map((e) => [e.id, e.department_id ?? ""])
  );
  const deptNameMap = new Map<string, string>(
    (departments ?? []).map((d) => [d.id, d.name])
  );
  const locationNameMap = new Map<string, string>(
    (workLocations ?? []).map((l) => [l.id, l.name])
  );

  // Apply dept/person filter to raw rows before aggregation. The filter form sends
  // both, so a chosen person must win over the department — otherwise the numbers
  // and the table show the whole department under one person's name.
  const filterEmpIds = new Set<string>();
  if (personParam) {
    filterEmpIds.add(personParam);
  } else if (deptParam) {
    for (const [empId, deptId] of empDeptMap.entries()) {
      if (deptId === deptParam) filterEmpIds.add(empId);
    }
  }

  const filteredLeave = filterEmpIds.size > 0
    ? (leaveRows ?? []).filter((r) => filterEmpIds.has(r.employee_id))
    : (leaveRows ?? []);

  const filteredField = filterEmpIds.size > 0
    ? (fieldRows ?? []).filter((r) => filterEmpIds.has(r.employee_id))
    : (fieldRows ?? []);

  // ── Leave by type ─────────────────────────────────────────────────────────
  const leaveByTypeMap = new Map<string, number>();
  let totalLeaveHours = 0;

  for (const r of filteredLeave) {
    const h = r.hours ?? 0;
    totalLeaveHours += h;
    leaveByTypeMap.set(r.leave_code, (leaveByTypeMap.get(r.leave_code) ?? 0) + h);
  }

  const leaveByType = [...leaveByTypeMap.entries()]
    .map(([code, value]) => ({ name: LEAVE_LABELS_TH[code as keyof typeof LEAVE_LABELS_TH] ?? code, value }))
    .sort((a, b) => b.value - a.value);

  // ── OT total (just the headline number — no more by-department chart) ──────
  let totalOtHours = 0;
  for (const r of filteredField) {
    totalOtHours += (r.pay_x1_hours ?? 0) + (r.pay_x15_hours ?? 0) + (r.pay_x3_hours ?? 0);
  }

  const data: ReportData = {
    leaveByType,
    totalLeaveHours: Math.round(totalLeaveHours * 10) / 10,
    totalOtHours: Math.round(totalOtHours * 10) / 10,
  };

  const employeeList = (employees ?? []).map((e) => ({
    id: e.id,
    full_name: e.full_name,
    department_id: e.department_id ?? "",
  }));

  const departmentList = (departments ?? []).map((d) => ({ id: d.id, name: d.name }));
  const scopeLabel = personParam
    ? (employeeList.find((e) => e.id === personParam)?.full_name ?? "ไม่พบพนักงาน")
    : deptParam
      ? (deptNameMap.get(deptParam) ?? "ไม่พบฝ่าย")
      : "ทั้งองค์กร";

  // ── Row-level table (search + filter, admin/hr) ─────────────────────────
  const fullNameMap = new Map<string, string>((employees ?? []).map((e) => [e.id, e.full_name]));
  const nameOf = (id: string) => fullNameMap.get(id) ?? "—";
  const deptOf = (id: string) => deptNameMap.get(empDeptMap.get(id) ?? "") ?? "ไม่ระบุ";

  const filteredLeaveDetail = filterEmpIds.size > 0
    ? (leaveDetailRows ?? []).filter((r) => filterEmpIds.has(r.employee_id))
    : (leaveDetailRows ?? []);
  const filteredFieldDetail = filterEmpIds.size > 0
    ? (fieldDetailRows ?? []).filter((r) => filterEmpIds.has(r.employee_id))
    : (fieldDetailRows ?? []);

  // Check-ins (GPS radius + selfie/worksite photos) for the field rows in view
  const fieldIds = filteredFieldDetail.map((r) => r.id);
  const { data: checkins } = fieldIds.length
    ? await supabase
        .from("attendance_checkins")
        .select("field_request_id, kind, happened_at, distance_m, within_radius, selfie_url, photo_url")
        .in("field_request_id", fieldIds)
    : { data: [] };

  const checkinsSigned = await Promise.all(
    (checkins ?? []).map(async (c) => ({
      ...c,
      selfie_url: await getSignedCheckinPhotoUrl(c.selfie_url),
      photo_url: await getSignedCheckinPhotoUrl(c.photo_url),
    }))
  );

  const leaveCertSigned = await Promise.all(
    filteredLeaveDetail.map((r) => getSignedUrl("leave-certs", r.cert_url))
  );

  const timeLabel = (iso: string | null) => (iso ? bkkTimeHHMM(iso) : null);

  const tableRows: ReportRow[] = [
    ...filteredLeaveDetail.map((r, i) => ({
      id: r.id,
      category: "ลา" as const,
      typeKey: r.leave_code as string,
      typeLabel: LEAVE_LABELS_TH[r.leave_code],
      employeeName: nameOf(r.employee_id),
      deptName: deptOf(r.employee_id),
      date: bkkDateKey(r.start_at),
      endDate: bkkDateKey(r.end_at),
      startTime: timeLabel(r.start_at),
      endTime: timeLabel(r.end_at),
      amountLabel: formatLeaveAmount(r.hours),
      status: r.status,
      statusLabel: LEAVE_STATUS_LABELS_TH[r.status],
      detail: r.reason,
      locationLabel: null,
      radiusLabel: null,
      photos: leaveCertSigned[i] ? [{ url: leaveCertSigned[i]!, label: "ใบรับรองแพทย์/เอกสารแนบ" }] : [],
      leave: {
        leaveCode: r.leave_code,
        status: r.status,
        hours: r.hours,
        employeeId: r.employee_id,
        certUrl: leaveCertSigned[i],
        exportedAt: r.exported_at,
        approvedBy: r.approver_id ? (fullNameMap.get(r.approver_id) ?? null) : null,
        approvedAt: r.decided_at,
      },
    })),
    ...filteredFieldDetail.map((r) => {
      const rowCheckins = checkinsSigned.filter((c) => c.field_request_id === r.id);
      const radiusCheckin = rowCheckins.find((c) => c.within_radius != null);
      const radiusLabel =
        radiusCheckin?.within_radius != null
          ? `${radiusCheckin.within_radius ? "ในรัศมี" : "นอกรัศมี"}${radiusCheckin.distance_m != null ? ` (${radiusCheckin.distance_m} ม.)` : ""}`
          : null;
      const photos = [
        ...rowCheckins.flatMap((c) => [
          c.selfie_url ? { url: c.selfie_url, label: "เซลฟี่" } : null,
          c.photo_url ? { url: c.photo_url, label: "รูปหน้างาน" } : null,
        ]),
        ...(r.attachments ?? []).map((a) => ({ url: a.url, label: a.name })),
      ].filter((p): p is { url: string; label: string } => p !== null);

      return {
        id: r.id,
        category: "นอกสถานที่/OT/WFH" as const,
        typeKey: r.type as string,
        typeLabel: FIELD_TYPE_LABELS_TH[r.type as "offsite" | "wfh" | "ot"] ?? r.type,
        employeeName: nameOf(r.employee_id),
        deptName: deptOf(r.employee_id),
        date: r.work_date,
        endDate: null,
        startTime: timeLabel(r.planned_start),
        endTime: timeLabel(r.planned_end),
        amountLabel: r.ot_hours ? `OT ${r.ot_hours} ชม.` : "—",
        status: r.status,
        statusLabel: FIELD_STATUS_LABELS_TH[r.status],
        detail: r.reason,
        locationLabel: r.location_id ? (locationNameMap.get(r.location_id) ?? null) : r.location_text,
        radiusLabel,
        photos,
      };
    }),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));

  return (
    <div className="flex flex-col gap-4 pb-6">
      <PageHeader title="รีพอร์ต" description="สรุปข้อมูลข้ามโมดูล" />
      <div className="px-4 md:px-6">
        <ReportClient
          from={from}
          to={to}
          data={data}
          departments={departmentList}
          employees={employeeList}
          currentDept={deptParam ?? ""}
          currentPerson={personParam ?? ""}
          scopeLabel={scopeLabel}
        />
        <ReportTable rows={tableRows} canEdit={employee.role === "admin" || employee.role === "hr"} />
      </div>
    </div>
  );
}
