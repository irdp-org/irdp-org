"use server";

import { revalidatePath } from "next/cache";
import { getCurrentEmployee } from "@/lib/auth";
import { notify } from "@/lib/notify";
import { isAdmin } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { openShared, sealShared, sharedVaultReady } from "@/lib/vault-server";
import { PBKDF2_ITERATIONS, cleanEntry, type VaultEntry } from "@/lib/vault-shared";

// Every query is scoped to the signed-in employee; the tables are closed to the browser.
const SEALED = /^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/;
const FAILED = { error: "บันทึกไม่สำเร็จ" };

export async function createVaultKey(input: { salt: string; verifier: string }): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  if (!SEALED.test(String(input.verifier)) || String(input.salt).length < 16) return FAILED;
  // insert, never upsert: replacing the key would orphan everything saved under it.
  const { error } = await createAdminClient()
    .from("vault_keys")
    .insert({ employee_id: me.id, salt: String(input.salt).slice(0, 64), iterations: PBKDF2_ITERATIONS, verifier: String(input.verifier).slice(0, 200) });
  if (error) return { error: "ตั้งรหัสตู้เซฟไม่สำเร็จ (อาจตั้งไว้แล้ว — รีเฟรชหน้า)" };
  revalidatePath("/vault");
  return {};
}

/** Private entries arrive already encrypted (`sealed`); admin-visible ones are encrypted here. */
export async function saveVaultItem(input: { id?: string; adminVisible: boolean; sealed?: string; entry?: VaultEntry }): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  let data: string;
  if (input.adminVisible) {
    if (!sharedVaultReady()) return { error: "ยังไม่ได้เปิดใช้ส่วนที่แอดมินเห็นได้ (แจ้งผู้ดูแลระบบ)" };
    const entry = cleanEntry(input.entry);
    if (!entry.label || !entry.secret) return { error: "กรอกชื่อรายการและรหัส" };
    data = sealShared(JSON.stringify(entry));
  } else {
    data = String(input.sealed ?? "");
    if (!SEALED.test(data) || data.length > 12000) return FAILED;
  }
  const table = createAdminClient().from("vault_items");
  const row = { admin_visible: !!input.adminVisible, data, updated_at: new Date().toISOString() };
  const { error } = input.id ? await table.update(row).eq("id", String(input.id)).eq("employee_id", me.id) : await table.insert({ ...row, employee_id: me.id });
  if (error) return FAILED;
  revalidatePath("/vault");
  return {};
}

export async function deleteVaultItem(id: string): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const { error } = await createAdminClient().from("vault_items").delete().eq("id", String(id)).eq("employee_id", me.id);
  if (error) return { error: "ลบไม่สำเร็จ" };
  revalidatePath("/vault");
  return {};
}

/** Forgotten passphrase: the private entries can't be read by anyone, so clear them and start over. */
export async function resetPrivateVault(): Promise<{ error?: string }> {
  const me = await getCurrentEmployee();
  if (!me) return { error: "unauthorized" };
  const admin = createAdminClient();
  const { error } = await admin.from("vault_items").delete().eq("employee_id", me.id).eq("admin_visible", false);
  if (error) return { error: "ล้างไม่สำเร็จ" };
  const { error: keyError } = await admin.from("vault_keys").delete().eq("employee_id", me.id);
  if (keyError) return { error: "ล้างไม่สำเร็จ" };
  revalidatePath("/vault");
  return {};
}

/** Admin opens one entry the owner left visible: it is logged and the owner is told. */
export async function revealVaultItem(id: string): Promise<{ error: string } | { entry: VaultEntry }> {
  const me = await getCurrentEmployee();
  if (!me || !isAdmin(me.role)) return { error: "เฉพาะผู้ดูแลระบบ" };
  const admin = createAdminClient();
  const { data: item } = await admin.from("vault_items").select("id, employee_id, admin_visible, data").eq("id", String(id)).maybeSingle();
  if (!item || !item.admin_visible) return { error: "ไม่พบรายการ" };
  const plain = openShared(item.data);
  if (!plain) return { error: "เปิดไม่ได้ (กุญแจระบบเปลี่ยน — ให้เจ้าของบันทึกใหม่)" };
  const entry = cleanEntry(JSON.parse(plain));
  if (item.employee_id !== me.id) {
    // No log, no reveal.
    const { error } = await admin.from("vault_views").insert({ item_id: item.id, owner_id: item.employee_id, viewer_id: me.id });
    if (error) return { error: "บันทึกประวัติการเปิดดูไม่สำเร็จ" };
    await notify({ userId: item.employee_id, type: "vault_viewed", title: `${me.full_name} เปิดดูรหัสในตู้เซฟของคุณ`, body: entry.label, link: "/vault" });
  }
  return { entry };
}
