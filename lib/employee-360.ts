import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAvatarUrl } from "@/lib/storage";
import { bkkDateKey } from "@/lib/format-th";
import { LEAVE_LABELS_TH } from "@/lib/leave";
import { FIELD_TYPE_LABELS_TH } from "@/lib/ot";
import { OPEN_STATUSES } from "@/lib/tasks";
import { ONLINE_WINDOW_MS } from "@/lib/presence";
import type { EducationEntry, LeaveCodeT, PresenceStatusT, RoleT, EmployeeStatusT, TrainingHistoryEntry, WorkHistoryEntry } from "@/lib/database.types";

/**
 * Everything the per-employee dashboard (/admin/employees/[id]) shows, pulled
 * from the modules that already hold it — nothing here is stored twice.
 * Read with the service client: the page checks who may see what before
 * calling this, and only renders the sections that viewer is allowed.
 */

export const FULL_DAY_HOURS = 7.5;
const COMPUTER_CATEGORIES = new Set(["notebook", "desktop"]);

const FIELD_LABEL_TH: Record<string, string> = {
  full_name: "ชื่อ-นามสกุล", nickname: "ชื่อเล่น", email: "อีเมล", department_id: "ฝ่าย", role: "สิทธิ์",
  position: "ตำแหน่ง", phone: "เบอร์โทร", desk_phone: "เบอร์โต๊ะ", birthdate: "วันเกิด", hire_date: "วันเริ่มงาน",
  address: "ที่อยู่", avatar_url: "รูปโปรไฟล์", status: "สถานะ", employee_code: "รหัสพนักงาน", education: "ประวัติการศึกษา",
  work_history: "ประวัติการทำงาน", training_history: "ประวัติการอบรม", signature_url: "ลายเซ็น", printer_code: "รหัสเครื่องพิมพ์",
  contract_sick_days: "สิทธิ์ลาป่วย", contract_personal_days: "สิทธิ์ลากิจ", contract_vacation_days: "สิทธิ์พักร้อน", user_id: "บัญชีผู้ใช้",
};
const IGNORED_AUDIT_FIELDS = new Set(["updated_at", "signature_drive_id"]);

export type TimelineIcon = "leave" | "field" | "van" | "room" | "camera" | "task" | "repair" | "asset" | "edit" | "activity";

export type Employee360 = {
  employee: {
    id: string;
    fullName: string;
    nickname: string | null;
    email: string;
    employeeCode: string | null;
    departmentId: string | null;
    departmentName: string;
    position: string | null;
    role: RoleT;
    status: EmployeeStatusT;
    phone: string | null;
    deskPhone: string | null;
    birthdate: string | null;
    hireDate: string | null;
    address: string | null;
    avatarUrl: string | null;
    printerCode: string | null;
    education: EducationEntry[];
    workHistory: WorkHistoryEntry[];
    trainingHistory: TrainingHistoryEntry[];
    contractDays: { sick: number | null; personal: number | null; vacation: number | null };
    hasSignature: boolean;
    ageYears: number | null;
  };
  account: { linked: boolean; firstLoginAt: string | null; lastSignInAt: string | null };
  presence: { lastSeenAt: string | null; status: PresenceStatusT | null; note: string | null; statusUntil: string | null };
  tenure: { years: number; months: number } | null;
  today: string | null;
  lastEdit: { at: string; byName: string } | null;
  editHistory: { at: string; byName: string; fields: string[] }[];
  viewers: { at: string; byName: string }[];
  completeness: { percent: number; missing: string[] };
  kpi: { vacationLeftDays: number | null; vacationEntitledDays: number | null; assetsHeld: number; openTasks: number; overdueTasks: number; otHours: number };
  leave: {
    balances: { code: LeaveCodeT; label: string; entitledDays: number; usedDays: number; availableDays: number; prevYearLeftDays: number | null }[];
    requests: { id: string; code: LeaveCodeT; label: string; startAt: string; endAt: string; hours: number; status: string; reason: string | null }[];
  };
  field: {
    counts: { offsite: number; wfh: number; ot: number };
    ot: { x1: number; x15: number; x3: number; total: number };
    items: { id: string; type: string; label: string; date: string; plannedStart: string | null; plannedEnd: string | null; status: string; reason: string | null; checkIn: string | null; checkOut: string | null; autoOut: boolean; otHours: number | null }[];
  };
  worklogs: { days: number; autoClosed: number; recent: { date: string; start: string | null; end: string | null; endAuto: boolean; tasks: string | null }[] };
  assets: {
    held: AssetItem[];
    lockers: AssetItem[];
    history: { assetTag: string | null; name: string; category: string; assignedAt: string; acceptedAt: string | null; returnedAt: string | null }[];
    computersUsed: number;
  };
  bookings: {
    vanOwn: number; vanPassenger: number; room: number; camera: number; cameraHours: number;
    recent: { kind: "van" | "van_passenger" | "room" | "camera"; title: string; startAt: string; endAt: string }[];
  };
  tasks: {
    byStatus: Record<string, number>;
    created: number;
    open: { id: string; title: string; dueDate: string | null; status: string; priority: string }[];
    itRequests: { id: string; title: string; category: string | null; status: string; createdAt: string; resultNote: string | null }[];
  };
  activities: { title: string; at: string; isTraining: boolean }[];
  travel: { count: number; totalAmount: number };
  timeline: { at: string; icon: TimelineIcon; text: string; meta: string }[];
};

export type AssetItem = { id: string; assetTag: string | null; name: string; category: string; note: string | null; since: string | null; accepted: boolean };

function yearRange(year: number) {
  return { from: `${year}-01-01T00:00:00+07:00`, to: `${year + 1}-01-01T00:00:00+07:00`, fromDate: `${year}-01-01`, toDate: `${year}-12-31` };
}

function tenureOf(hireDate: string | null): { years: number; months: number } | null {
  if (!hireDate) return null;
  const start = new Date(`${hireDate}T00:00:00`);
  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  if (months < 0) return { years: 0, months: 0 };
  return { years: Math.floor(months / 12), months: months % 12 };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const hoursBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;

export async function loadEmployee360(employeeId: string, year: number): Promise<Employee360 | null> {
  const admin = createAdminClient();
  const { from, to, fromDate, toDate } = yearRange(year);
  const todayKey = bkkDateKey(new Date());

  const { data: emp } = await admin.from("employees").select("*").eq("id", employeeId).maybeSingle();
  if (!emp) return null;

  const [
    { data: dept },
    { data: presence },
    { data: balances },
    { data: prevBalances },
    { data: leaves },
    { data: todayLeaves },
    { data: fields },
    { data: todayFields },
    { data: checkins },
    { data: worklogs },
    { data: heldAssets },
    { data: assignments },
    { data: vanOwn },
    { data: passengerRows },
    { data: rooms },
    { data: cameras },
    { data: assignedTasks },
    { data: createdTasks },
    { data: itRequests },
    { data: activityRows },
    { data: travel },
    { data: audits },
    { data: views },
  ] = await Promise.all([
    emp.department_id ? admin.from("departments").select("name").eq("id", emp.department_id).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("employee_presence").select("*").eq("employee_id", employeeId).maybeSingle(),
    admin.from("leave_balance_view").select("*").eq("employee_id", employeeId).eq("year", year),
    admin.from("leave_balance_view").select("*").eq("employee_id", employeeId).eq("year", year - 1),
    admin.from("leave_requests").select("id, leave_code, start_at, end_at, hours, status, reason, created_at").eq("employee_id", employeeId).gte("start_at", from).lt("start_at", to).order("start_at", { ascending: false }),
    admin.from("leave_requests").select("id").eq("employee_id", employeeId).eq("status", "approved").lte("start_at", `${todayKey}T23:59:59+07:00`).gte("end_at", `${todayKey}T00:00:00+07:00`).limit(1),
    admin.from("field_requests").select("id, type, work_date, planned_start, planned_end, ot_hours, pay_x1_hours, pay_x15_hours, pay_x3_hours, status, reason, created_at").eq("employee_id", employeeId).gte("work_date", fromDate).lte("work_date", toDate).order("work_date", { ascending: false }),
    admin.from("field_requests").select("type").eq("employee_id", employeeId).eq("work_date", todayKey).in("status", ["approved", "submitted"]),
    admin.from("attendance_checkins").select("field_request_id, kind, happened_at, is_auto").eq("employee_id", employeeId).gte("happened_at", from).lt("happened_at", to),
    admin.from("work_logs").select("work_date, start_time, end_time, end_auto, tasks").eq("employee_id", employeeId).gte("work_date", fromDate).lte("work_date", toDate).order("work_date", { ascending: false }),
    admin.from("assets").select("id, asset_tag, name, category, note, status").eq("current_holder_id", employeeId).neq("status", "disposed"),
    admin.from("asset_assignments").select("id, asset_id, assigned_at, accepted_at, returned_at, status").eq("employee_id", employeeId).order("assigned_at", { ascending: false }),
    admin.from("van_bookings").select("id, destination, purpose, start_at, end_at, status, created_at").eq("requester_id", employeeId).eq("status", "booked").gte("start_at", from).lt("start_at", to),
    admin.from("van_passengers").select("booking_id").eq("employee_id", employeeId),
    admin.from("room_bookings").select("id, title, start_at, end_at, status, created_at").eq("requester_id", employeeId).eq("status", "booked").gte("start_at", from).lt("start_at", to),
    admin.from("camera_bookings").select("id, purpose, location, start_at, end_at, status, created_at").eq("requester_id", employeeId).eq("status", "booked").gte("start_at", from).lt("start_at", to),
    admin.from("tasks").select("id, title, due_date, status, priority").eq("kind", "task").eq("assignee_id", employeeId),
    admin.from("tasks").select("id").eq("kind", "task").eq("created_by", employeeId),
    admin.from("tasks").select("id, title, it_category, status, created_at, result_note").eq("kind", "it_request").eq("created_by", employeeId).order("created_at", { ascending: false }).limit(20),
    admin.from("activity_checkins").select("calendar_event_id, checked_in_at").eq("employee_id", employeeId).gte("checked_in_at", from).lt("checked_in_at", to).order("checked_in_at", { ascending: false }),
    admin.from("travel_expense_claims").select("total_amount, status").eq("employee_id", employeeId).gte("created_at", from).lt("created_at", to),
    admin.from("audit_logs").select("actor_id, action, before, after, created_at").eq("entity", "employees").eq("entity_id", employeeId).order("created_at", { ascending: false }).limit(30),
    admin.from("employee_profile_views").select("viewer_id, viewed_at").eq("employee_id", employeeId).order("viewed_at", { ascending: false }).limit(10),
  ]);

  // Second round: rows referenced by id from the first round.
  const assetIds = [...new Set((assignments ?? []).map((a) => a.asset_id))];
  const passengerBookingIds = (passengerRows ?? []).map((p) => p.booking_id);
  const eventIds = [...new Set((activityRows ?? []).map((a) => a.calendar_event_id))];
  const actorIds = [...new Set([...(audits ?? []).map((a) => a.actor_id), ...(views ?? []).map((v) => v.viewer_id)].filter((x): x is string => !!x))];

  const [{ data: assignedAssetRows }, { data: passengerBookings }, { data: events }, { data: actors }, authUser] = await Promise.all([
    assetIds.length ? admin.from("assets").select("id, asset_tag, name, category, note").in("id", assetIds) : Promise.resolve({ data: [] as { id: string; asset_tag: string | null; name: string; category: string; note: string | null }[] }),
    passengerBookingIds.length
      ? admin.from("van_bookings").select("id, destination, purpose, start_at, end_at, requester_id, created_at").in("id", passengerBookingIds).eq("status", "booked").gte("start_at", from).lt("start_at", to)
      : Promise.resolve({ data: [] as { id: string; destination: string | null; purpose: string | null; start_at: string; end_at: string; requester_id: string; created_at: string }[] }),
    eventIds.length ? admin.from("calendar_events").select("id, title, is_training").in("id", eventIds) : Promise.resolve({ data: [] as { id: string; title: string; is_training: boolean }[] }),
    actorIds.length ? admin.from("employees").select("id, full_name").in("id", actorIds) : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
    emp.user_id ? admin.auth.admin.getUserById(emp.user_id).then((r) => r.data.user).catch(() => null) : Promise.resolve(null),
  ]);

  const actorName = new Map((actors ?? []).map((a) => [a.id, a.full_name]));
  const nameOf = (id: string | null) => (id ? actorName.get(id) ?? "—" : "ระบบ");

  // ---- leave ----
  const prevByCode = new Map((prevBalances ?? []).map((b) => [b.leave_code, b]));
  const balanceRows = (["vacation", "sick", "personal"] as LeaveCodeT[]).map((code) => {
    const b = (balances ?? []).find((x) => x.leave_code === code);
    const prev = prevByCode.get(code);
    return {
      code,
      label: LEAVE_LABELS_TH[code],
      entitledDays: round1(((b?.entitled_hours ?? 0) + (b?.carried_hours ?? 0)) / FULL_DAY_HOURS),
      usedDays: round1((b?.used_hours ?? 0) / FULL_DAY_HOURS),
      availableDays: round1((b?.available_hours ?? 0) / FULL_DAY_HOURS),
      prevYearLeftDays: prev ? round1(prev.available_hours / FULL_DAY_HOURS) : null,
    };
  });
  const vacation = (balances ?? []).find((b) => b.leave_code === "vacation");

  // ---- field / OT ----
  const checkinsByRequest = new Map<string, { in: string | null; out: string | null; autoOut: boolean }>();
  for (const c of checkins ?? []) {
    if (!c.field_request_id) continue;
    const cur = checkinsByRequest.get(c.field_request_id) ?? { in: null, out: null, autoOut: false };
    if (c.kind === "in" || c.kind === "wfh_morning") cur.in = cur.in && cur.in < c.happened_at ? cur.in : c.happened_at;
    if (c.kind === "out" || c.kind === "wfh_evening") {
      cur.out = cur.out && cur.out > c.happened_at ? cur.out : c.happened_at;
      cur.autoOut = cur.autoOut || c.is_auto;
    }
    checkinsByRequest.set(c.field_request_id, cur);
  }
  const approvedFields = (fields ?? []).filter((f) => f.status === "approved");
  const ot = approvedFields.reduce(
    (s, f) => ({ x1: s.x1 + (f.pay_x1_hours ?? 0), x15: s.x15 + (f.pay_x15_hours ?? 0), x3: s.x3 + (f.pay_x3_hours ?? 0) }),
    { x1: 0, x15: 0, x3: 0 }
  );
  const otTotal = round1(ot.x1 + ot.x15 + ot.x3);

  // ---- today ----
  let today: string | null = null;
  if ((todayLeaves ?? []).length) today = "ลา";
  else if ((todayFields ?? []).length) {
    const t = todayFields![0].type as "offsite" | "wfh" | "ot";
    today = t === "wfh" ? "WFH" : t === "offsite" ? "นอกสถานที่" : "ทำ OT";
  }

  // ---- assets ----
  const assetById = new Map((assignedAssetRows ?? []).map((a) => [a.id, a]));
  const toItem = (a: { id: string; asset_tag: string | null; name: string; category: string; note: string | null }): AssetItem => {
    const asg = (assignments ?? []).find((x) => x.asset_id === a.id && !x.returned_at);
    return { id: a.id, assetTag: a.asset_tag, name: a.name, category: a.category, note: a.note, since: asg?.assigned_at ?? null, accepted: !!asg?.accepted_at };
  };
  const held = (heldAssets ?? []).map(toItem);
  const history = (assignments ?? []).map((x) => {
    const a = assetById.get(x.asset_id);
    return { assetTag: a?.asset_tag ?? null, name: a?.name ?? "—", category: a?.category ?? "", assignedAt: x.assigned_at, acceptedAt: x.accepted_at, returnedAt: x.returned_at };
  });
  const computersUsed = new Set((assignments ?? []).filter((x) => COMPUTER_CATEGORIES.has(assetById.get(x.asset_id)?.category ?? "")).map((x) => x.asset_id)).size;

  // ---- tasks ----
  const byStatus: Record<string, number> = {};
  for (const t of assignedTasks ?? []) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
  const openTasks = (assignedTasks ?? []).filter((t) => (OPEN_STATUSES as string[]).includes(t.status));
  const overdue = openTasks.filter((t) => t.due_date && t.due_date < todayKey).length;

  // ---- edit history (employees audit) ----
  const editHistory = (audits ?? [])
    .filter((a) => a.action === "UPDATE" && a.before && a.after)
    .map((a) => {
      const before = a.before as Record<string, unknown>;
      const after = a.after as Record<string, unknown>;
      const fields = Object.keys(after)
        .filter((k) => !IGNORED_AUDIT_FIELDS.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .map((k) => FIELD_LABEL_TH[k] ?? k);
      return { at: a.created_at, byName: nameOf(a.actor_id), fields };
    })
    .filter((e) => e.fields.length > 0);

  // ---- completeness ----
  const checks: [boolean, string][] = [
    [!!emp.employee_code, "รหัสพนักงาน"],
    [!!emp.hire_date, "วันเริ่มงาน"],
    [!!emp.phone, "เบอร์โทร"],
    [!!emp.birthdate, "วันเกิด"],
    [!!emp.address, "ที่อยู่"],
    [!!emp.avatar_url, "รูปโปรไฟล์"],
    [!!emp.signature_url, "ลายเซ็น"],
    [(emp.education ?? []).length > 0, "ประวัติการศึกษา"],
    [(emp.work_history ?? []).length > 0, "ประวัติการทำงาน"],
    [!!emp.printer_code, "รหัสเครื่องพิมพ์"],
  ];
  const missing = checks.filter(([ok]) => !ok).map(([, label]) => label);

  // ---- bookings ----
  const cameraHours = round1((cameras ?? []).reduce((s, c) => s + hoursBetween(c.start_at, c.end_at), 0));
  const recentBookings = [
    ...(vanOwn ?? []).map((v) => ({ kind: "van" as const, title: `รถตู้ → ${v.destination ?? v.purpose ?? "—"}`, startAt: v.start_at, endAt: v.end_at })),
    ...(passengerBookings ?? []).map((v) => ({ kind: "van_passenger" as const, title: `ร่วมเดินทางรถตู้ → ${v.destination ?? v.purpose ?? "—"}`, startAt: v.start_at, endAt: v.end_at })),
    ...(rooms ?? []).map((r) => ({ kind: "room" as const, title: `ห้องประชุม: ${r.title ?? "—"}`, startAt: r.start_at, endAt: r.end_at })),
    ...(cameras ?? []).map((c) => ({ kind: "camera" as const, title: `กล้อง: ${c.purpose ?? c.location ?? "—"}`, startAt: c.start_at, endAt: c.end_at })),
  ].sort((a, b) => (a.startAt < b.startAt ? 1 : -1));

  // ---- activities ----
  const eventById = new Map((events ?? []).map((e) => [e.id, e]));
  const activities = (activityRows ?? []).map((a) => ({
    title: eventById.get(a.calendar_event_id)?.title ?? "—",
    at: a.checked_in_at,
    isTraining: !!eventById.get(a.calendar_event_id)?.is_training,
  }));

  // ---- timeline (newest first, across modules) ----
  const timeline: Employee360["timeline"] = [
    ...(leaves ?? []).map((l) => ({ at: l.created_at, icon: "leave" as const, text: `${LEAVE_LABELS_TH[l.leave_code]} ${l.hours} ชม.`, meta: l.status })),
    ...(fields ?? []).map((f) => ({ at: f.created_at, icon: "field" as const, text: FIELD_TYPE_LABELS_TH[f.type as "offsite" | "wfh" | "ot"] ?? f.type, meta: f.status })),
    ...(vanOwn ?? []).map((v) => ({ at: v.created_at, icon: "van" as const, text: `จองรถตู้ → ${v.destination ?? "—"}`, meta: "" })),
    ...(passengerBookings ?? []).map((v) => ({ at: v.created_at, icon: "van" as const, text: `ร่วมเดินทางรถตู้ → ${v.destination ?? "—"}`, meta: "" })),
    ...(rooms ?? []).map((r) => ({ at: r.created_at, icon: "room" as const, text: `จองห้อง: ${r.title ?? "—"}`, meta: "" })),
    ...(cameras ?? []).map((c) => ({ at: c.created_at, icon: "camera" as const, text: `จองกล้อง: ${c.purpose ?? "—"}`, meta: "" })),
    ...(itRequests ?? []).map((t) => ({ at: t.created_at, icon: "repair" as const, text: `แจ้งซ่อม: ${t.title}`, meta: t.status })),
    ...(assignments ?? []).flatMap((x) => {
      const name = assetById.get(x.asset_id)?.name ?? "ทรัพย์สิน";
      return [
        { at: x.assigned_at, icon: "asset" as const, text: `รับ ${name}`, meta: "" },
        ...(x.returned_at ? [{ at: x.returned_at, icon: "asset" as const, text: `คืน ${name}`, meta: "" }] : []),
      ];
    }),
    ...editHistory.map((e) => ({ at: e.at, icon: "edit" as const, text: `${e.byName} แก้ไข ${e.fields.slice(0, 3).join(", ")}`, meta: "" })),
  ]
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 12);

  return {
    employee: {
      id: emp.id,
      fullName: emp.full_name,
      nickname: emp.nickname,
      email: emp.email,
      employeeCode: emp.employee_code,
      departmentId: emp.department_id,
      departmentName: dept?.name ?? "ไม่ระบุฝ่าย",
      position: emp.position,
      role: emp.role,
      status: emp.status,
      phone: emp.phone,
      deskPhone: emp.desk_phone,
      birthdate: emp.birthdate,
      hireDate: emp.hire_date,
      address: emp.address,
      avatarUrl: getAvatarUrl(emp.avatar_url),
      printerCode: emp.printer_code ?? null,
      education: (emp.education ?? []) as EducationEntry[],
      workHistory: (emp.work_history ?? []) as WorkHistoryEntry[],
      trainingHistory: (emp.training_history ?? []) as TrainingHistoryEntry[],
      contractDays: { sick: emp.contract_sick_days ?? null, personal: emp.contract_personal_days ?? null, vacation: emp.contract_vacation_days ?? null },
      hasSignature: !!emp.signature_url,
      ageYears: emp.birthdate ? Math.floor((Date.now() - new Date(`${emp.birthdate}T00:00:00`).getTime()) / (365.25 * 86_400_000)) : null,
    },
    account: { linked: !!emp.user_id, firstLoginAt: authUser?.created_at ?? null, lastSignInAt: authUser?.last_sign_in_at ?? null },
    presence: {
      lastSeenAt: presence?.last_seen_at ?? null,
      status: presence?.status_until && presence.status_until < new Date().toISOString() ? null : presence?.status ?? null,
      note: presence?.status_until && presence.status_until < new Date().toISOString() ? null : presence?.note ?? null,
      statusUntil: presence?.status_until ?? null,
    },
    tenure: tenureOf(emp.hire_date),
    today,
    lastEdit: editHistory[0] ? { at: editHistory[0].at, byName: editHistory[0].byName } : null,
    editHistory: editHistory.slice(0, 15),
    viewers: (views ?? []).map((v) => ({ at: v.viewed_at, byName: nameOf(v.viewer_id) })),
    completeness: { percent: Math.round(((checks.length - missing.length) / checks.length) * 100), missing },
    kpi: {
      vacationLeftDays: vacation ? round1(vacation.available_hours / FULL_DAY_HOURS) : null,
      vacationEntitledDays: vacation ? round1((vacation.entitled_hours + vacation.carried_hours) / FULL_DAY_HOURS) : null,
      assetsHeld: held.length,
      openTasks: openTasks.length,
      overdueTasks: overdue,
      otHours: otTotal,
    },
    leave: {
      balances: balanceRows,
      requests: (leaves ?? []).map((l) => ({ id: l.id, code: l.leave_code, label: LEAVE_LABELS_TH[l.leave_code], startAt: l.start_at, endAt: l.end_at, hours: l.hours, status: l.status, reason: l.reason })),
    },
    field: {
      counts: {
        offsite: approvedFields.filter((f) => f.type === "offsite").length,
        wfh: approvedFields.filter((f) => f.type === "wfh").length,
        ot: approvedFields.filter((f) => f.type === "ot").length,
      },
      ot: { x1: round1(ot.x1), x15: round1(ot.x15), x3: round1(ot.x3), total: otTotal },
      items: (fields ?? []).map((f) => {
        const c = checkinsByRequest.get(f.id);
        return {
          id: f.id, type: f.type, label: FIELD_TYPE_LABELS_TH[f.type as "offsite" | "wfh" | "ot"] ?? f.type, date: f.work_date,
          plannedStart: f.planned_start, plannedEnd: f.planned_end, status: f.status, reason: f.reason,
          checkIn: c?.in ?? null, checkOut: c?.out ?? null, autoOut: c?.autoOut ?? false, otHours: f.ot_hours,
        };
      }),
    },
    worklogs: {
      days: (worklogs ?? []).length,
      autoClosed: (worklogs ?? []).filter((w) => w.end_auto).length,
      recent: (worklogs ?? []).slice(0, 10).map((w) => ({ date: w.work_date, start: w.start_time, end: w.end_time, endAuto: w.end_auto, tasks: w.tasks })),
    },
    assets: {
      held: held.filter((a) => a.category !== "locker_key"),
      lockers: held.filter((a) => a.category === "locker_key"),
      history,
      computersUsed,
    },
    bookings: {
      vanOwn: (vanOwn ?? []).length,
      vanPassenger: (passengerBookings ?? []).length,
      room: (rooms ?? []).length,
      camera: (cameras ?? []).length,
      cameraHours,
      recent: recentBookings.slice(0, 10),
    },
    tasks: {
      byStatus,
      created: createdTasks?.length ?? 0,
      open: openTasks
        .sort((a, b) => (a.due_date ?? "9999") < (b.due_date ?? "9999") ? -1 : 1)
        .slice(0, 10)
        .map((t) => ({ id: t.id, title: t.title, dueDate: t.due_date, status: t.status, priority: t.priority })),
      itRequests: (itRequests ?? []).map((t) => ({ id: t.id, title: t.title, category: t.it_category, status: t.status, createdAt: t.created_at, resultNote: t.result_note })),
    },
    activities,
    travel: {
      count: (travel ?? []).length,
      totalAmount: (travel ?? []).filter((t) => t.status === "approved").reduce((s, t) => s + Number(t.total_amount ?? 0), 0),
    },
    timeline,
  };
}

/** Online = seen within the last 5 minutes. */
export function isOnline(lastSeenAt: string | null): boolean {
  return !!lastSeenAt && Date.now() - new Date(lastSeenAt).getTime() < ONLINE_WINDOW_MS;
}

const VIEW_LOG_DEDUPE_MS = 10 * 60 * 1000;

/** PDPA trail: record that `viewerId` opened `employeeId`'s dashboard — at most one row per pair per 10 minutes. */
export async function logProfileView(viewerId: string, employeeId: string): Promise<void> {
  if (viewerId === employeeId) return;
  const admin = createAdminClient();
  const { data: last } = await admin
    .from("employee_profile_views")
    .select("viewed_at")
    .eq("viewer_id", viewerId)
    .eq("employee_id", employeeId)
    .order("viewed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last && Date.now() - new Date(last.viewed_at).getTime() < VIEW_LOG_DEDUPE_MS) return;
  await admin.from("employee_profile_views").insert({ viewer_id: viewerId, employee_id: employeeId });
}
