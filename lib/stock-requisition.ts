import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Employee } from "@/lib/auth";
import { fifoCost, type FifoTx } from "@/lib/stock-fifo";

// ใบเบิกวัสดุย่อย — approval rules (decided with the owner 2026-12-15):
//  • หัวหน้าฝ่ายของผู้เบิกอนุมัติก่อนจ่ายของ; อนุมัติแล้วตัดสต๊อคทันที (เหมือนระบบลา)
//  • ผู้เบิกเป็นหัวหน้าฝ่าย/ผู้บริหาร หรือฝ่ายนั้นไม่มีหัวหน้า → อนุมัติอัตโนมัติ
//    (ไม่มีใครอยู่เหนือขึ้นไปในฝ่าย — กติกาเดียวกับใบลา)
//  • admin อนุมัติแทนได้ทุกใบ
//  • ไม่เก็บ PDF ใน Drive

export type RequisitionStatus = "pending" | "approved" | "rejected" | "cancelled";

export const REQUISITION_STATUS_LABEL: Record<RequisitionStatus, string> = {
  pending: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
  rejected: "ไม่อนุมัติ",
  cancelled: "ยกเลิก",
};

export const STOCK_DEPT_NAMES = ["ฝึกอบรม", "วิจัยและพัฒนา", "ธุรการ"];

/** Same rule as fn_can_use_stock() (0035). */
export async function canUseStock(employee: Pick<Employee, "role" | "department_id">): Promise<boolean> {
  if (["admin", "hr", "exec"].includes(employee.role)) return true;
  if (!employee.department_id) return false;
  const { data } = await createAdminClient().from("departments").select("name").eq("id", employee.department_id).maybeSingle();
  return !!data?.name && STOCK_DEPT_NAMES.includes(data.name);
}

export type Approvers = {
  /** Active dept heads of the requester's department (never the requester). */
  headIds: string[];
  /** No one has to approve: requester is a head/exec, or the department has no head. */
  auto: boolean;
  autoReason: string | null;
};

/** `who` is how the requester is named in the reasons ("ผู้เบิก" for stock slips, "ผู้จอง" for bookings) —
 *  the rule itself is shared so every approval flow treats heads / execs / headless departments alike. */
export async function resolveApprovers(
  requester: { id: string; role: string; department_id: string | null },
  who = "ผู้เบิก"
): Promise<Approvers> {
  if (requester.role === "dept_head" || requester.role === "exec") {
    return { headIds: [], auto: true, autoReason: `${who}เป็นหัวหน้าฝ่าย/ผู้บริหาร — ไม่มีผู้อนุมัติเหนือขึ้นไปในฝ่าย` };
  }
  if (!requester.department_id) {
    return { headIds: [], auto: true, autoReason: `${who}ไม่มีฝ่ายสังกัด — อนุมัติอัตโนมัติ` };
  }
  const { data: heads } = await createAdminClient()
    .from("employees")
    .select("id")
    .eq("department_id", requester.department_id)
    .eq("role", "dept_head")
    .eq("status", "active")
    .neq("id", requester.id);
  const headIds = (heads ?? []).map((h) => h.id);
  if (headIds.length === 0) return { headIds, auto: true, autoReason: "ฝ่ายนี้ไม่มีหัวหน้าฝ่าย — อนุมัติอัตโนมัติ" };
  return { headIds, auto: false, autoReason: null };
}

type SlipRef = { requester_id: string; issuer_id: string | null; approver_id: string | null; department_id: string | null };

/** Who may OPEN a slip (print / approval page): the people on it, its dept head,
 *  stock staff, and admin/hr/exec. */
export async function canViewRequisition(me: Employee, slip: SlipRef): Promise<boolean> {
  if (["admin", "hr", "exec"].includes(me.role)) return true;
  if (me.id === slip.requester_id || me.id === slip.issuer_id || me.id === slip.approver_id) return true;
  if (me.role === "dept_head" && me.department_id && me.department_id === slip.department_id) return true;
  return canUseStock(me);
}

/** Who may APPROVE / REJECT a pending slip: its department's head, or admin. */
export function canDecideRequisition(me: Employee, slip: { requester_id: string; department_id: string | null }): boolean {
  if (me.role === "admin") return true;
  return me.role === "dept_head" && !!me.department_id && me.department_id === slip.department_id && me.id !== slip.requester_id;
}

// ---------------------------------------------------------------------------
// Approval = deduct (one database transaction, FIFO-valued at approval time)
// ---------------------------------------------------------------------------


/**
 * Approve a pending slip and deduct every line in one transaction
 * (fn_approve_requisition, service role). Values each line FIFO against the
 * item's full history as of now. Authority is checked by the caller.
 */
export async function approveRequisitionNow(
  requisitionId: string,
  approverId: string,
  opts: { auto?: boolean; note?: string | null } = {}
): Promise<{ error?: string }> {
  const admin = createAdminClient();
  const { data: lines } = await admin.from("stock_requisition_lines").select("id, item_id, qty").eq("requisition_id", requisitionId);
  if (!lines?.length) return { error: "ใบเบิกนี้ไม่มีรายการ" };

  const priced: { line_id: string; unit_price: number | null; total_price: number | null }[] = [];
  for (const l of lines) {
    const { data: history } = await admin
      .from("stock_transactions")
      .select("kind, delta, unit_price, purchase_date, created_at")
      .eq("item_id", l.item_id);
    const { total, unit } = fifoCost((history ?? []) as FifoTx[], l.qty);
    priced.push({ line_id: l.id, unit_price: unit, total_price: unit == null ? null : total });
  }

  const { error } = await admin.rpc("fn_approve_requisition", {
    p_id: requisitionId,
    p_approver: approverId,
    p_auto: !!opts.auto,
    p_note: opts.note?.trim() || null,
    p_priced: priced,
  });
  if (error) {
    return { error: error.message.includes("quantity_on_hand") ? "จำนวนคงเหลือไม่พอให้ตัดสต๊อค" : error.message };
  }
  return {};
}

// ---------------------------------------------------------------------------
// One loader for the approval page and the printable slip
// ---------------------------------------------------------------------------

export type SlipPerson = { id: string; full_name: string; position: string | null; phone: string | null; desk_phone: string | null; signature_url: string | null };

export type RequisitionDetail = {
  slip: {
    id: string;
    doc_no: string;
    requisition_date: string;
    status: RequisitionStatus;
    department_id: string | null;
    requester_id: string;
    issuer_id: string | null;
    approver_id: string | null;
    approved_at: string | null;
    decision_note: string | null;
    auto_approved: boolean;
    requester_signed: boolean;
    issued_at: string | null;
    job_code: string | null;
    project: string | null;
    note: string | null;
    created_at: string;
  };
  lines: { no: number; name: string; qty: number; unit: string; note: string; onHand: number | null }[];
  deptName: string | null;
  requester: SlipPerson | null;
  issuer: SlipPerson | null;
  approver: SlipPerson | null;
  /** First active dept head — shown on a not-yet-decided slip. */
  head: SlipPerson | null;
};

const PERSON_COLS = "id, full_name, position, phone, desk_phone, signature_url";

export async function loadRequisition(id: string): Promise<RequisitionDetail | null> {
  const admin = createAdminClient();
  const { data: slip } = await admin
    .from("stock_requisitions")
    .select("id, doc_no, requisition_date, status, department_id, requester_id, issuer_id, approver_id, approved_at, decision_note, auto_approved, requester_signed, issued_at, job_code, project, note, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!slip) return null;

  const peopleIds = [slip.requester_id, slip.issuer_id, slip.approver_id].filter((x): x is string => !!x);
  const [{ data: people }, { data: dept }, { data: heads }, { data: lineRows }, { data: txRows }] = await Promise.all([
    admin.from("employees").select(PERSON_COLS).in("id", peopleIds),
    slip.department_id ? admin.from("departments").select("name").eq("id", slip.department_id).maybeSingle() : Promise.resolve({ data: null }),
    slip.department_id
      ? admin.from("employees").select(PERSON_COLS).eq("department_id", slip.department_id).eq("role", "dept_head").eq("status", "active").neq("id", slip.requester_id).limit(1)
      : Promise.resolve({ data: [] }),
    admin.from("stock_requisition_lines").select("item_id, qty, note, sort_order").eq("requisition_id", id).order("sort_order"),
    admin.from("stock_transactions").select("item_id, delta, note, created_at").eq("requisition_id", id).order("created_at"),
  ]);
  const person = new Map((people ?? []).map((p) => [p.id, p as SlipPerson]));

  // New slips keep their lines in stock_requisition_lines (also while pending);
  // slips from before 0074 only exist as the deduct transactions they made.
  const raw = (lineRows ?? []).length
    ? (lineRows ?? []).map((l) => ({ item_id: l.item_id, qty: l.qty, note: l.note ?? "" }))
    : (txRows ?? []).map((t) => ({ item_id: t.item_id, qty: -t.delta, note: t.note ?? "" }));
  const itemIds = [...new Set(raw.map((l) => l.item_id))];
  const { data: items } = itemIds.length ? await admin.from("stock_items").select("id, name, unit, spec, quantity_on_hand").in("id", itemIds) : { data: [] };
  const itemById = new Map((items ?? []).map((i) => [i.id, i]));

  return {
    slip: slip as RequisitionDetail["slip"],
    lines: raw.map((l, i) => {
      const it = itemById.get(l.item_id);
      return { no: i + 1, name: [it?.name, it?.spec].filter(Boolean).join(" "), qty: l.qty, unit: it?.unit ?? "", note: l.note, onHand: it?.quantity_on_hand ?? null };
    }),
    deptName: dept?.name ?? null,
    requester: person.get(slip.requester_id) ?? null,
    issuer: slip.issuer_id ? person.get(slip.issuer_id) ?? null : null,
    approver: slip.approver_id ? person.get(slip.approver_id) ?? null : null,
    head: (heads?.[0] as SlipPerson | undefined) ?? null,
  };
}
