"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee, type Employee } from "@/lib/auth";
import { bkkDateKey } from "@/lib/format-th";
import type { Database } from "@/lib/database.types";
import { fifoCost, type FifoTx } from "@/lib/stock-fifo";

// Stock Card fields follow the old "รายงานทะเบียนคุมวัสดุ (Stock Card)" form
// (0069_stock_card.sql). Price is always PER UNIT including VAT ("ราคารวม VAT"
// on the form); the line total is unit price × quantity, computed by
// fn_adjust_stock. Lots are bought at different prices (a small order costs
// more per piece), so withdrawals are valued FIFO — the oldest pieces, at
// what they actually cost (lib/stock-fifo.ts). Every withdrawal goes on a
// ใบเบิกวัสดุย่อย (0070_stock_requisitions.sql).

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

/** Full movement history of one item, for FIFO costing. */
async function itemHistory(itemId: string): Promise<FifoTx[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("stock_transactions")
    .select("kind, delta, unit_price, purchase_date, created_at")
    .eq("item_id", itemId);
  return (data ?? []) as FifoTx[];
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

/** คืนสต๊อค — pieces coming back are valued at what the most recent
 * withdrawal of this item cost per piece (that's where they came from). */
export async function returnStock(itemId: string, fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const qty = num(fd, "qty");
  if (qty === null || !Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) return { error: "กรุณากรอกจำนวนเป็นจำนวนเต็มมากกว่า 0" };

  const history = await itemHistory(itemId);
  const lastOut = [...history]
    .filter((t) => t.kind === "deduct" && t.unit_price != null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const unitPrice = lastOut?.unit_price ?? fifoCost(history, 1).unit;
  await rememberJob(str(fd, "jobCode"), str(fd, "project"), employee.id);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_adjust_stock", {
    p_item_id: itemId,
    p_delta: qty,
    p_employee_id: employee.id,
    p_note: str(fd, "note"),
    p_kind: "return",
    p_project: str(fd, "project"),
    p_job_code: str(fd, "jobCode"),
    p_recipient_id: str(fd, "recipientId") ?? employee.id,
    p_unit_price: unitPrice,
  });
  if (error) return { error: friendlyRpcError(error) };
  revalidatePath("/stock");
  return { ok: true as const, remaining: data as number };
}

/** Remember a JOB code ↔ name pair the first time it is used, so the next
 * slip can just pick it. An existing code is never renamed from here (that's
 * done deliberately in the JOB list). */
async function rememberJob(jobCode: string | null, name: string | null, employeeId: string) {
  if (!jobCode || !name) return;
  const supabase = await createClient();
  await supabase
    .from("stock_jobs")
    .upsert({ job_code: jobCode, name, created_by: employeeId }, { onConflict: "job_code", ignoreDuplicates: true });
}

const JOB_CODE_RE = /^[0-9A-Za-z][0-9A-Za-z\-\/\.]{1,29}$/;

/** Add or edit a JOB in the register (code is fixed once created). */
export async function saveStockJob(id: string | null, fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };
  const name = str(fd, "name");
  const code = str(fd, "jobCode");
  if (!name) return { error: "กรุณากรอกชื่อ JOB" };
  const supabase = await createClient();
  if (id) {
    const { error } = await supabase.from("stock_jobs").update({ name, is_active: fd.get("isActive") !== "false" }).eq("id", id);
    if (error) return { error: error.message };
  } else {
    if (!code || !JOB_CODE_RE.test(code)) return { error: "กรุณากรอกรหัส JOB เช่น 02-69-018" };
    const { error } = await supabase.from("stock_jobs").insert({ job_code: code, name, created_by: employee.id });
    if (error) return { error: error.message.includes("duplicate") ? `รหัส ${code} มีอยู่แล้ว` : error.message };
  }
  revalidatePath("/stock");
  return { ok: true };
}

/** ใบเบิกวัสดุย่อย — one slip, one or more items. Each line is valued FIFO
 * and the whole slip is saved (and stock deducted) in one database
 * transaction: if any item is short, nothing is deducted. */
export async function createRequisition(fd: FormData) {
  const employee = await getCurrentEmployee();
  if (!employee) return { error: "unauthorized" };

  let lines: { itemId: string; qty: number; note?: string }[] = [];
  try {
    lines = JSON.parse(String(fd.get("lines") ?? "[]"));
  } catch {
    return { error: "รายการไม่ถูกต้อง" };
  }
  lines = lines.filter((l) => l.itemId && Number(l.qty) > 0);
  if (lines.length === 0) return { error: "กรุณาเลือกวัสดุและจำนวนที่จะเบิกอย่างน้อย 1 รายการ" };
  if (lines.some((l) => !Number.isInteger(Number(l.qty)))) return { error: "จำนวนเบิกต้องเป็นจำนวนเต็ม" };
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) return { error: "มีวัสดุซ้ำกันในใบเบิก กรุณารวมเป็นบรรทัดเดียว" };

  const date = str(fd, "date") ?? bkkDateKey(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "วันที่ไม่ถูกต้อง" };

  const priced = [];
  for (const l of lines) {
    const { total, unit } = fifoCost(await itemHistory(l.itemId), Number(l.qty));
    priced.push({ item_id: l.itemId, qty: Number(l.qty), unit_price: unit, total_price: unit == null ? null : total, note: l.note?.trim() || null });
  }

  await rememberJob(str(fd, "jobCode"), str(fd, "project"), employee.id);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_create_requisition", {
    p_date: date,
    p_requester_id: str(fd, "requesterId") ?? employee.id,
    p_job_code: str(fd, "jobCode"),
    p_project: str(fd, "project"),
    p_note: str(fd, "note"),
    p_lines: priced,
  });
  if (error) return { error: friendlyRpcError(error) };
  const row = Array.isArray(data) ? data[0] : null;
  revalidatePath("/stock");
  return { ok: true as const, id: row?.id ?? null, docNo: row?.doc_no ?? null };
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
