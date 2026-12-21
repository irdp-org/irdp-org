import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Employee } from "@/lib/auth";
import { bkkTimeHHMM } from "@/lib/format-th";
import { LEAVE_LABELS_TH } from "@/lib/leave";
import { assetCategoryLabel } from "@/lib/asset-categories";
import { MODE_LABELS, isNonTravelMode } from "@/lib/travel";
import type { SignPerson } from "@/components/print/PrintParts";
import { MD_CERTIFY_FROM_BAHT } from "@/lib/print-forms-const";

// Loaders + access rules for the printable ใบลา / ใบรับ-คืนอุปกรณ์ / ใบรับรองแทน
// ใบเสร็จรับเงิน (ค่าเดินทาง). Layouts follow the Google Doc templates these
// replace; the signatures and dates are filled from what actually happened in
// the system — a step nobody did stays as dotted lines for signing by hand.

const PERSON_COLS = "id, full_name, position, signature_url";
type PersonRow = { id: string; full_name: string; position: string | null; signature_url: string | null };

async function people(ids: (string | null | undefined)[]): Promise<Map<string, PersonRow>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const { data } = await createAdminClient().from("employees").select(PERSON_COLS).in("id", list);
  return new Map((data ?? []).map((p) => [p.id, p as PersonRow]));
}

async function deptInfo(employeeId: string): Promise<{ name: string; headName: string; departmentId: string | null }> {
  const admin = createAdminClient();
  const { data: emp } = await admin.from("employees").select("department_id").eq("id", employeeId).maybeSingle();
  if (!emp?.department_id) return { name: "", headName: "", departmentId: null };
  const [{ data: dept }, { data: head }] = await Promise.all([
    admin.from("departments").select("name").eq("id", emp.department_id).maybeSingle(),
    admin.from("employees").select("full_name").eq("department_id", emp.department_id).eq("role", "dept_head").eq("status", "active").limit(1).maybeSingle(),
  ]);
  return { name: dept?.name ?? "", headName: head?.full_name ?? "", departmentId: emp.department_id };
}

/** Owner, the head of the owner's department, and HR / admin / exec. */
function canViewOwned(me: Employee, ownerId: string, ownerDept: string | null): boolean {
  if (me.id === ownerId) return true;
  if (["admin", "hr", "exec"].includes(me.role)) return true;
  return me.role === "dept_head" && !!me.department_id && me.department_id === ownerDept;
}

// ─────────────────────────── ใบจองรถตู้ ───────────────────────────

export type VanForm = {
  status: string;
  /** Form date = the day the booking was made. */
  date: string;
  startAt: string;
  endAt: string;
  destination: string;
  purpose: string;
  vehicle: string;
  driver: string;
  deptName: string;
  headName: string;
  requester: SignPerson & { full_name: string };
  /** The requester's signature prints while the booking is in force (not once cancelled). */
  requesterSigned: boolean;
  passengers: string[];
  tollway: boolean;
  fuel: boolean;
  otherExpense: string;
  approval: BookingApprovalInfo;
};

/** The head-of-department box: their signature + the real date once they approved in the system (0077). */
export type BookingApprovalInfo = {
  /** null = booked before the approval step existed → the box stays for signing by hand. */
  status: "pending" | "approved" | "rejected" | null;
  approver: SignPerson | null;
  approvedAt: string | null;
  /** Approved with nobody above the requester in the department (same rule as leave). */
  autoApproved: boolean;
};

function approvalInfo(
  b: { approval_status: "pending" | "approved" | "rejected" | null; approver_id: string | null; decided_at: string | null },
  person: Map<string, PersonRow>
): BookingApprovalInfo {
  return {
    status: b.approval_status,
    approver: b.approver_id ? person.get(b.approver_id) ?? null : null,
    approvedAt: b.approval_status === "approved" ? b.decided_at : null,
    autoApproved: b.approval_status === "approved" && !b.approver_id,
  };
}

/** Van bookings are readable by every signed-in employee (RLS `van_select using (true)`,
 *  the booking page and the calendar list them all), so any signed-in employee may print one. */
export async function loadVanForm(id: string): Promise<VanForm | null> {
  const admin = createAdminClient();
  const { data: b } = await admin
    .from("van_bookings")
    .select("requester_id, driver_id, vehicle_id, destination, purpose, start_at, end_at, status, has_tollway, has_fuel, other_expense, created_at, approval_status, approver_id, decided_at")
    .eq("id", id)
    .maybeSingle();
  if (!b) return null;

  const [{ data: vehicle }, { data: pax }, dept] = await Promise.all([
    admin.from("vehicles").select("name, plate, driver_id").eq("id", b.vehicle_id).maybeSingle(),
    admin.from("van_passengers").select("employee_id").eq("booking_id", id),
    deptInfo(b.requester_id),
  ]);
  const driverId = b.driver_id ?? vehicle?.driver_id ?? null;
  const paxIds = (pax ?? []).map((p) => p.employee_id);
  const person = await people([b.requester_id, driverId, b.approver_id, ...paxIds]);
  const requester = person.get(b.requester_id);
  if (!requester) return null;

  return {
    status: b.status,
    date: b.created_at,
    startAt: b.start_at,
    endAt: b.end_at,
    destination: b.destination ?? "",
    purpose: b.purpose ?? "",
    vehicle: [vehicle?.name, vehicle?.plate ? `ทะเบียน ${vehicle.plate}` : ""].filter(Boolean).join(" "),
    driver: driverId ? person.get(driverId)?.full_name ?? "" : "",
    deptName: dept.name,
    headName: dept.headName,
    requester,
    requesterSigned: b.status !== "cancelled",
    passengers: paxIds.map((p) => person.get(p)?.full_name ?? "").filter(Boolean),
    tollway: b.has_tollway,
    fuel: b.has_fuel,
    otherExpense: b.other_expense ?? "",
    approval: approvalInfo(b, person),
  };
}

// ───────────────────────── ใบจองห้องประชุม ─────────────────────────

export type RoomForm = {
  status: string;
  /** Form date = the day the booking was made. */
  date: string;
  startAt: string;
  endAt: string;
  room: string;
  /** What the meeting is about (room_bookings.title). */
  title: string;
  equipment: string[];
  deptName: string;
  headName: string;
  requester: SignPerson & { full_name: string };
  /** The requester's signature prints while the booking is in force (not once cancelled). */
  requesterSigned: boolean;
  approval: BookingApprovalInfo;
};

/** Room bookings are readable by every signed-in employee (RLS `roomb_select using (true)`),
 *  so any signed-in employee may print one — same rule as the van form. */
export async function loadRoomForm(id: string): Promise<RoomForm | null> {
  const admin = createAdminClient();
  const { data: b } = await admin
    .from("room_bookings")
    .select("requester_id, room_id, title, start_at, end_at, status, equipment, created_at, approval_status, approver_id, decided_at")
    .eq("id", id)
    .maybeSingle();
  if (!b) return null;

  const [{ data: room }, person, dept] = await Promise.all([
    admin.from("rooms").select("name, size").eq("id", b.room_id).maybeSingle(),
    people([b.requester_id, b.approver_id]),
    deptInfo(b.requester_id),
  ]);
  const requester = person.get(b.requester_id);
  if (!requester) return null;

  return {
    status: b.status,
    date: b.created_at,
    startAt: b.start_at,
    endAt: b.end_at,
    room: [room?.name, room?.size ? `(${room.size})` : ""].filter(Boolean).join(" "),
    title: b.title ?? "",
    equipment: (b.equipment ?? []) as string[],
    deptName: dept.name,
    headName: dept.headName,
    requester,
    requesterSigned: b.status !== "cancelled",
    approval: approvalInfo(b, person),
  };
}

// ───────────────────────────── ใบลา ─────────────────────────────

export type LeaveForm = {
  status: string;
  /** Form date = the day the request was made. */
  date: string;
  typeLabel: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  days: string;
  reason: string;
  deptName: string;
  applicant: SignPerson & { full_name: string };
  /** Applicant's signature is printed once the request has been submitted. */
  applicantSigned: boolean;
  approver: SignPerson | null;
  decidedAt: string | null;
  autoApproved: boolean;
};

export async function loadLeaveForm(me: Employee, id: string): Promise<LeaveForm | null> {
  const admin = createAdminClient();
  const { data: r } = await admin
    .from("leave_requests")
    .select("employee_id, leave_code, start_at, end_at, hours, reason, status, approver_id, decided_at, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!r) return null;
  const dept = await deptInfo(r.employee_id);
  if (!canViewOwned(me, r.employee_id, dept.departmentId)) return null;

  const person = await people([r.employee_id, r.approver_id]);
  const applicant = person.get(r.employee_id);
  if (!applicant) return null;
  const approver = r.approver_id ? person.get(r.approver_id) ?? null : null;
  // Whole days print as dates only; a part-day leave also prints the times.
  const partDay = r.hours % 7.5 !== 0;
  const days = (r.hours / 7.5).toFixed(2).replace(/\.?0+$/, "");

  return {
    status: r.status,
    date: r.created_at,
    typeLabel: LEAVE_LABELS_TH[r.leave_code],
    startDate: r.start_at,
    endDate: r.end_at,
    startTime: partDay ? bkkTimeHHMM(r.start_at) : null,
    endTime: partDay ? bkkTimeHHMM(r.end_at) : null,
    days,
    reason: r.reason ?? "",
    deptName: dept.name,
    applicant,
    applicantSigned: r.status !== "draft",
    approver,
    decidedAt: r.status === "approved" || r.status === "rejected" ? r.decided_at : null,
    autoApproved: r.status === "approved" && !r.approver_id,
  };
}

// ─────────────────────── ใบรับ-คืนอุปกรณ์ ───────────────────────

/** Standing co-signer printed on every asset form, exactly like the Google Doc
 *  template ({{ลายเซ็นnattporn}}): ณัฏฐ์ภรณ์ หงษ์เผือก, ผู้อำนวยการอาวุโส ฝ่ายธุรการ. */
const ASSET_COSIGNER_ID = "d0ab9331-a916-4c2c-8c59-0ec1a7fe4250";

export type AssetForm = {
  /** "รับ" until the item is returned, then "คืน". */
  action: "รับ" | "คืน";
  date: string;
  deptName: string;
  holder: SignPerson & { full_name: string };
  asset: { name: string; category: string; tag: string };
  condition: string;
  receivedAt: string;
  returnedAt: string | null;
  /** When the holder confirmed in the system (accepted / returned) — their signature date. */
  holderSignedAt: string | null;
  cosigner: SignPerson | null;
};

export async function loadAssetForm(me: Employee, assignmentId: string): Promise<AssetForm | null> {
  const admin = createAdminClient();
  const { data: a } = await admin
    .from("asset_assignments")
    .select("employee_id, assigned_by, assigned_at, accepted_at, returned_at, status, asset_id")
    .eq("id", assignmentId)
    .maybeSingle();
  if (!a) return null;
  const allowed = me.id === a.employee_id || me.id === a.assigned_by || ["admin", "hr"].includes(me.role);
  if (!allowed) return null;

  const [{ data: asset }, person, dept] = await Promise.all([
    admin.from("assets").select("name, category, asset_tag, serial").eq("id", a.asset_id).maybeSingle(),
    people([a.employee_id, ASSET_COSIGNER_ID]),
    deptInfo(a.employee_id),
  ]);
  const holder = person.get(a.employee_id);
  if (!holder || !asset) return null;
  const returned = !!a.returned_at;
  const holderSignedAt = returned ? a.returned_at : a.accepted_at;

  return {
    action: returned ? "คืน" : "รับ",
    date: returned ? a.returned_at! : a.assigned_at,
    deptName: dept.name,
    holder,
    asset: { name: asset.name, category: assetCategoryLabel(asset.category), tag: asset.asset_tag ?? asset.serial ?? "" },
    condition: returned ? "ส่งคืนแล้ว" : "ใช้งานอยู่",
    receivedAt: a.assigned_at,
    returnedAt: a.returned_at,
    holderSignedAt,
    // The co-signer countersigns once the holder has confirmed in the system.
    cosigner: holderSignedAt ? person.get(ASSET_COSIGNER_ID) ?? null : null,
  };
}

// ──────────────── ใบรับรองแทนใบเสร็จรับเงิน (ค่าเดินทาง) ────────────────

/** Certifiers printed at the foot of the form (same two officers as the template). */
const CERTIFIER_SERI_ID = "1bc71982-e479-40a5-a5ed-7709351ed5a6"; // ดร. เสรี นนทสูติ — ทุกวงเงิน
const CERTIFIER_WARAPHAT_ID = "a93dd2b9-2b78-47ca-bdc8-48e632456770"; // ศ.ดร. วรภัทร โตธนะเกษม — ตั้งแต่ 5,000 บาท

export type TravelForm = {
  status: string;
  title: string;
  total: number;
  deptName: string;
  headName: string;
  applicant: SignPerson & { full_name: string };
  applicantSignedAt: string | null;
  approver: SignPerson | null;
  approvedAt: string | null;
  seri: SignPerson | null;
  waraphat: SignPerson | null;
  certifiedAt: string | null;
  items: { date: string; detail: string; amount: number }[];
  attachments: string[];
};

const dShort = (isoDate: string) => {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${Number(y) + 543}`;
};

export async function loadTravelForm(me: Employee, claimId: string): Promise<TravelForm | null> {
  const admin = createAdminClient();
  const { data: claim } = await admin
    .from("travel_expense_claims")
    .select("employee_id, title, total_amount, status, approver_id, decided_at, attachment_urls, created_at")
    .eq("id", claimId)
    .maybeSingle();
  if (!claim) return null;
  const dept = await deptInfo(claim.employee_id);
  if (!canViewOwned(me, claim.employee_id, dept.departmentId)) return null;

  const [{ data: rows }, person] = await Promise.all([
    admin
      .from("travel_expense_items")
      .select("travel_date, from_location, to_location, mode, km, amount, note")
      .eq("claim_id", claimId)
      .order("sort_order"),
    people([claim.employee_id, claim.approver_id, CERTIFIER_SERI_ID, CERTIFIER_WARAPHAT_ID]),
  ]);
  const applicant = person.get(claim.employee_id);
  if (!applicant) return null;
  const approved = claim.status === "approved";

  // Same wording rules as the Google Doc: the date prints once per day, and
  // ขาไป/ขากลับ comes from each row's real จาก/ถึง against the day's first leg
  // (a day often has more than two rows — fare + toll each way).
  const items: TravelForm["items"] = [];
  let dayPair: { from: string; to: string } | null = null;
  (rows ?? []).forEach((it, i) => {
    const sameDayAsPrev = i > 0 && rows![i - 1].travel_date === it.travel_date;
    if (!sameDayAsPrev) dayPair = null;
    const date = sameDayAsPrev ? "" : dShort(it.travel_date);
    if (isNonTravelMode(it.mode)) {
      const label = MODE_LABELS[it.mode] ?? it.mode;
      items.push({ date, detail: `${label}${it.note ? ` (${it.note})` : ""}`.trim(), amount: it.amount });
      return;
    }
    let leg = "";
    if (it.from_location && it.to_location) {
      if (!dayPair) {
        dayPair = { from: it.from_location, to: it.to_location };
        leg = "ขาไป";
      } else if (it.from_location === dayPair.from && it.to_location === dayPair.to) leg = "ขาไป";
      else if (it.from_location === dayPair.to && it.to_location === dayPair.from) leg = "ขากลับ";
    }
    const mode = MODE_LABELS[it.mode] ?? it.mode;
    const km = it.mode === "private_car" && it.km ? ` (${it.km} กม.)` : "";
    const route = it.from_location || it.to_location ? `จาก ${it.from_location ?? ""} ถึง ${it.to_location ?? ""} ` : "";
    items.push({ date, detail: `${leg ? leg + " " : ""}${route}โดย${mode}${km}${it.note ? ` (${it.note})` : ""}`.trim(), amount: it.amount });
  });

  return {
    status: claim.status,
    title: claim.title ?? "การเดินทางปฏิบัติงาน",
    total: Number(claim.total_amount),
    deptName: dept.name,
    headName: dept.headName,
    applicant,
    applicantSignedAt: claim.status === "draft" ? null : claim.created_at,
    approver: claim.approver_id ? person.get(claim.approver_id) ?? null : null,
    approvedAt: approved ? claim.decided_at : null,
    // Certifiers sign after the approval; the MD only at 5,000 baht and up (as the form says).
    seri: approved ? person.get(CERTIFIER_SERI_ID) ?? null : null,
    waraphat: approved && Number(claim.total_amount) >= MD_CERTIFY_FROM_BAHT ? person.get(CERTIFIER_WARAPHAT_ID) ?? null : null,
    certifiedAt: approved ? claim.decided_at : null,
    items,
    attachments: (claim.attachment_urls ?? []) as string[],
  };
}
