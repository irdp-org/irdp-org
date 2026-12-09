"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee, type Employee } from "@/lib/auth";
import { bkkDateKey } from "@/lib/format-th";
import type { Database } from "@/lib/database.types";

// Stock Card fields follow the old "รายงานทะเบียนคุมวัสดุ (Stock Card)" form
// (0069_stock_card.sql). Price is always PER UNIT including VAT ("ราคารวม VAT"
// on the form); the line total is unit price × quantity, computed by
// fn_adjust_stock. Withdrawals/returns are valued at the item's latest
// purchase unit price, the same way the paper card does it.

const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024; // Vercel request body cap (~4.5MB)
const STOCK_DEPT_NAMES = ["ฝึกอบรม", "วิจัยและพัฒนา", "ธุรการ"];

function friendlyRpcError(error: { message: string }): string {
  if (error.message.includes("quantity_on_hand")) return "จำนวนคงเหลือไม่พอให้ตัด";
  if (error.message.includes("ไม่มีสิทธิ์")) return "ไม่มีสิทธิ์ทำรายการนี้";
  return error.message;
}

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};
const num = (fd: FormData, k: string) => {
  const s = str(fd, k);
  if (s === null) return null;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
};

/** Same rule as fn_can_use_stock() — needed where we write with the service
 * role (attachments added after the fact). */
async function canUseStock(employee: Employee): Promise<boolean> {
  if (["admin", "hr", "exec"].includes(employee.role)) return true;
  if (!employee.department_id) return false;
  const { data } = await createAdminClient().from("departments").select("name").eq("id", employee.department_id).maybeSingle();
  return !!data?.name && STOCK_DEPT_NAMES.includes(data.name);
}

async function uploadAttachment(fd: FormData, itemName: string): Promise<{ url: string; driveId: string; name: string } | null | "too-big"> {
  const file = fd.get("attachment");
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > MAX_ATTACHMENT_BYTES) return "too-big";
  const { getOrCreatePath, uploadToDrive } = await import("@/lib/google-drive");
  const folderId = await getOrCreatePath(["สต๊อค", itemName.replace(/[\\/]/g, "-"), bkkDateKey(new Date()).slice(0, 4)]);
  const up = await uploadToDrive(Buffer.from(await file.arrayBuffer()), `${Date.now()}-${file.name}`, file.type || "application/octet-stream", folderId);
  return { url: up.webViewLink, driveId: up.id, name: file.name };
}

/** Latest purchase price per unit — used to value withdrawals/returns. */
async function latestUnitPrice(itemId: string): Promise<number | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("stock_transactions")
    .select("unit_price")
    .eq("item_id", itemId)
    .eq("kind", "purchase")
    .not("unit_price", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.unit_price ?? null;
}

/** Shared "นำเข้า" (purchase) write for a new item's first lot and later lots. */
async function recordPurchase(employee: Employee, itemId: string, itemName: string, fd: FormData) {
  const qty = num(fd, "qty");
  if (qty === null || !Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) return { error: "กรุณากรอกจำนวนเป็นจำนวนเต็มมากกว่า 0" };
  const unitPrice = num(fd, "unitPrice");
  if (unitPrice !== null && (!Number.isFinite(unitPrice) || unitPrice < 0)) return { error: "ราคาต่อหน่วยไม่ถูกต้อง" };

  let attachment: Awaited<ReturnType<typeof uploadAttachment>> = null;
  try {
    attachment = await uploadAttachment(fd, itemName);
  } catch (err) {
    console.error("[stock] attachment upload failed", err);
    return { error: "แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)" };
  }
  if (attachment === "too-big") return { error: "ไฟล์แนบใหญ่เกินไป (ไม่เกิน 4MB)" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_adjust_stock", {
    p_item_id: itemId,
    p_delta: qty,
    p_employee_id: employee.id,
    p_note: str(fd, "note"),
    p_kind: "purchase",
    p_unit_price: unitPrice,
    p_vendor: str(fd, "vendor"),
    p_purchase_date: str(fd, "purchaseDate"),
    p_ref_doc_no: str(fd, "refDocNo"),
    p_accounting_ref: str(fd, "accountingRef"),
    p_attachment_url: attachment?.url ?? null,
    p_attachment_drive_id: attachment?.driveId ?? null,
    p_attachment_name: attachment?.name ?? null,
  });
  if (error) return { error: friendlyRpcError(error) };
  return { ok: true as const, remaining: data as number };
}

export async function createStockItem(fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const name = str(fd, "name");
  if (!name) return { error: "กรุณากรอกชื่อวัสดุ" };

  const supabase = await createClient();
  const { data: item, error } = await supabase
    .from("stock_items")
    .insert({
      name,
      unit: str(fd, "unit"),
      category: str(fd, "category"),
      spec: str(fd, "spec"),
      supplier: str(fd, "supplier"),
      quantity_on_hand: 0,
      created_by: employee.id,
    })
    .select("id")
    .single();
  if (error || !item) return { error: error?.message ?? "บันทึกไม่สำเร็จ" };

  // Optional first lot, entered on the same form.
  const qty = num(fd, "qty");
  if (qty !== null && qty > 0) {
    if (!fd.get("vendor")) fd.set("vendor", str(fd, "supplier") ?? "");
    const res = await recordPurchase(employee, item.id, name, fd);
    if ("error" in res) return { error: `เพิ่มรายการแล้ว แต่บันทึกการนำเข้าไม่สำเร็จ: ${res.error}` };
  }

  revalidatePath("/stock");
  return { ok: true };
}

export async function updateStockItem(itemId: string, fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const name = str(fd, "name");
  if (!name) return { error: "กรุณากรอกชื่อวัสดุ" };
  if (!(await canUseStock(employee))) return { error: "ไม่มีสิทธิ์" };

  // stock_items has no UPDATE policy for staff; header fields only (never the
  // quantity), after the same access check as fn_can_use_stock().
  const { error } = await createAdminClient()
    .from("stock_items")
    .update({ name, unit: str(fd, "unit"), category: str(fd, "category"), spec: str(fd, "spec"), supplier: str(fd, "supplier") })
    .eq("id", itemId);
  if (error) return { error: error.message };
  revalidatePath("/stock");
  return { ok: true };
}

/** นำเข้า (ซื้อเพิ่ม) */
export async function purchaseStock(itemId: string, fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const supabase = await createClient();
  const { data: item } = await supabase.from("stock_items").select("name").eq("id", itemId).maybeSingle();
  if (!item) return { error: "ไม่พบรายการสต๊อค" };
  const res = await recordPurchase(employee, itemId, item.name, fd);
  if ("error" in res) return res;
  revalidatePath("/stock");
  return res;
}

/** ตัดสต๊อค (เบิก) / คืนสต๊อค — ผู้รับ, รหัส JOB, ชื่อ JOB */
async function moveStock(itemId: string, fd: FormData, kind: "deduct" | "return") {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const qty = num(fd, "qty");
  if (qty === null || !Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) return { error: "กรุณากรอกจำนวนเป็นจำนวนเต็มมากกว่า 0" };

  const unitPrice = await latestUnitPrice(itemId);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_adjust_stock", {
    p_item_id: itemId,
    p_delta: kind === "deduct" ? -qty : qty,
    p_employee_id: employee.id,
    p_note: str(fd, "note"),
    p_kind: kind,
    p_project: str(fd, "project"),
    p_job_code: str(fd, "jobCode"),
    p_recipient_id: str(fd, "recipientId") ?? employee.id,
    p_unit_price: unitPrice,
  });
  if (error) return { error: friendlyRpcError(error) };
  revalidatePath("/stock");
  return { ok: true as const, remaining: data as number };
}

export async function deductStock(itemId: string, fd: FormData) {
  return moveStock(itemId, fd, "deduct");
}

export async function returnStock(itemId: string, fd: FormData) {
  return moveStock(itemId, fd, "return");
}

/** Add/replace the attachment or fill in the doc / accounting refs on an
 * existing movement — e.g. the tax invoice arrived later. Never touches the
 * quantity or balance columns. */
export async function updateStockTxDocs(txId: string, fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  if (!(await canUseStock(employee))) return { error: "ไม่มีสิทธิ์" };

  const admin = createAdminClient();
  const { data: tx } = await admin.from("stock_transactions").select("id, item_id").eq("id", txId).maybeSingle();
  if (!tx) return { error: "ไม่พบรายการ" };
  const { data: item } = await admin.from("stock_items").select("name").eq("id", tx.item_id).maybeSingle();

  let attachment: Awaited<ReturnType<typeof uploadAttachment>> = null;
  try {
    attachment = await uploadAttachment(fd, item?.name ?? "ไม่ระบุ");
  } catch (err) {
    console.error("[stock] attachment upload failed", err);
    return { error: "แนบไฟล์ไม่สำเร็จ (ตรวจสอบสิทธิ์ Drive)" };
  }
  if (attachment === "too-big") return { error: "ไฟล์แนบใหญ่เกินไป (ไม่เกิน 4MB)" };

  const patch: Database["public"]["Tables"]["stock_transactions"]["Update"] = {};
  if (fd.has("refDocNo")) patch.ref_doc_no = str(fd, "refDocNo");
  if (fd.has("accountingRef")) patch.accounting_ref = str(fd, "accountingRef");
  if (attachment) {
    patch.attachment_url = attachment.url;
    patch.attachment_drive_id = attachment.driveId;
    patch.attachment_name = attachment.name;
  }
  if (Object.keys(patch).length === 0) return { ok: true };
  const { error } = await admin.from("stock_transactions").update(patch).eq("id", txId);
  if (error) return { error: error.message };
  revalidatePath("/stock");
  return { ok: true };
}

/** Admin-only — removes a single transaction (e.g. a test/mistaken entry)
 * and reverses its effect on the item's quantity_on_hand atomically. */
export async function deleteStockTransaction(txId: string) {
  const employee = await getCurrentEmployee();
  if (!employee || employee.role !== "admin") return { error: "unauthorized" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("fn_delete_stock_transaction", { p_tx_id: txId });
  if (error) return { error: error.message };

  revalidatePath("/stock");
  return { ok: true };
}

/** Admin-only (RLS also enforces this) — e.g. removing a test item. Cascades
 * to that item's stock_transactions. */
export async function deleteStockItem(itemId: string) {
  const employee = await getCurrentEmployee();
  if (!employee || employee.role !== "admin") return { error: "unauthorized" };

  const supabase = await createClient();
  const { error } = await supabase.from("stock_items").delete().eq("id", itemId);
  if (error) return { error: error.message };

  revalidatePath("/stock");
  return { ok: true };
}
