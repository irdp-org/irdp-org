"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { notify } from "@/lib/notify";
import { approveRequisitionNow, canDecideRequisition, canUseStock } from "@/lib/stock-requisition";

// Decisions on a ใบเบิกวัสดุย่อย. Approvers (dept heads) usually have no stock
// permission, so these run with the service role after checking authority here
// (lib/stock-requisition.ts) instead of relying on the stock RLS.

async function loadPending(id: string) {
  const admin = createAdminClient();
  const { data: slip } = await admin
    .from("stock_requisitions")
    .select("id, doc_no, status, requester_id, issuer_id, department_id")
    .eq("id", id)
    .maybeSingle();
  return slip;
}

function refresh(id: string) {
  revalidatePath("/stock");
  revalidatePath("/stock/requisition");
  revalidatePath(`/stock/requisition/${id}`);
}

/** Dept head (or admin) approves → every line is deducted now, FIFO-valued. */
export async function approveRequisition(id: string, note?: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const slip = await loadPending(id);
  if (!slip) return { error: "ไม่พบใบเบิก" };
  if (slip.status !== "pending") return { error: "ใบเบิกนี้ไม่ได้อยู่ระหว่างรออนุมัติแล้ว" };
  if (!canDecideRequisition(me, slip)) return { error: "ไม่มีสิทธิ์อนุมัติใบเบิกนี้ (ต้องเป็นหัวหน้าฝ่ายของผู้เบิก)" };

  const res = await approveRequisitionNow(id, me.id, { note });
  if (res.error) return { error: res.error };

  const recipients = new Set([slip.issuer_id, slip.requester_id].filter((x): x is string => !!x && x !== me.id));
  await Promise.allSettled(
    [...recipients].map((userId) =>
      notify({
        userId,
        type: "stock_requisition_approved",
        title: `ใบเบิกวัสดุเลขที่ ${slip.doc_no} อนุมัติแล้ว`,
        body: userId === slip.issuer_id ? "ตัดสต๊อคแล้ว — จ่ายของให้ผู้เบิกได้ แล้วกดยืนยันการจ่าย" : "รับของได้ที่ผู้จ่ายวัสดุ",
        link: `/stock/requisition/${id}`,
      })
    )
  );
  refresh(id);
  return { ok: true };
}

/** Dept head (or admin) declines — nothing was deducted, so nothing to undo. */
export async function rejectRequisition(id: string, note: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  if (!note.trim()) return { error: "กรุณาระบุเหตุผลที่ไม่อนุมัติ" };
  const slip = await loadPending(id);
  if (!slip) return { error: "ไม่พบใบเบิก" };
  if (slip.status !== "pending") return { error: "ใบเบิกนี้ไม่ได้อยู่ระหว่างรออนุมัติแล้ว" };
  if (!canDecideRequisition(me, slip)) return { error: "ไม่มีสิทธิ์ (ต้องเป็นหัวหน้าฝ่ายของผู้เบิก)" };

  const { error } = await createAdminClient()
    .from("stock_requisitions")
    .update({ status: "rejected", approver_id: me.id, approved_at: new Date().toISOString(), decision_note: note.trim() })
    .eq("id", id)
    .eq("status", "pending");
  if (error) return { error: error.message };

  const recipients = new Set([slip.issuer_id, slip.requester_id].filter((x): x is string => !!x && x !== me.id));
  await Promise.allSettled(
    [...recipients].map((userId) =>
      notify({
        userId,
        type: "stock_requisition_rejected",
        title: `ใบเบิกวัสดุเลขที่ ${slip.doc_no} ไม่ได้รับอนุมัติ`,
        body: note.trim(),
        link: `/stock/requisition/${id}`,
      })
    )
  );
  refresh(id);
  return { ok: true };
}

/** The person who recorded a still-pending slip (or admin) withdraws it. */
export async function cancelRequisition(id: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const slip = await loadPending(id);
  if (!slip) return { error: "ไม่พบใบเบิก" };
  if (slip.status !== "pending") return { error: "ยกเลิกได้เฉพาะใบที่ยังรออนุมัติ" };
  if (me.id !== slip.issuer_id && me.role !== "admin") return { error: "ไม่มีสิทธิ์ยกเลิกใบเบิกนี้" };

  const { error } = await createAdminClient().from("stock_requisitions").update({ status: "cancelled" }).eq("id", id).eq("status", "pending");
  if (error) return { error: error.message };
  refresh(id);
  return { ok: true };
}

/** ผู้จ่ายวัสดุ confirms the goods were handed over — stamps their signature and date on the slip. */
export async function markRequisitionIssued(id: string) {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const slip = await loadPending(id);
  if (!slip) return { error: "ไม่พบใบเบิก" };
  if (slip.status !== "approved") return { error: "จ่ายของได้หลังอนุมัติแล้วเท่านั้น" };
  if (me.id !== slip.issuer_id && !(await canUseStock(me))) return { error: "ไม่มีสิทธิ์" };

  const { error } = await createAdminClient()
    .from("stock_requisitions")
    .update({ issued_at: new Date().toISOString(), issuer_id: me.id })
    .eq("id", id)
    .is("issued_at", null);
  if (error) return { error: error.message };
  refresh(id);
  return { ok: true };
}
