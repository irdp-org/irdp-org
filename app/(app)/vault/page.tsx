import { redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { openShared, sharedVaultReady } from "@/lib/vault-server";
import { cleanEntry } from "@/lib/vault-shared";
import { PageHeader } from "@/components/shell/PageHeader";
import { VaultClient, type SharedItem } from "@/components/vault/VaultClient";

export const dynamic = "force-dynamic";

export default async function VaultPage() {
  const me = await getCurrentEmployee();
  if (!me) redirect("/");
  const admin = createAdminClient();

  const [{ data: vaultKey }, { data: items, error }, { data: views }, { data: mine }, { data: lockers }] = await Promise.all([
    admin.from("vault_keys").select("salt, iterations, verifier").eq("employee_id", me.id).maybeSingle(),
    admin.from("vault_items").select("id, admin_visible, data").eq("employee_id", me.id).order("created_at"),
    admin.from("vault_views").select("item_id, viewer_id, viewed_at").eq("owner_id", me.id).order("viewed_at", { ascending: false }).limit(100),
    admin.from("employees").select("printer_code").eq("id", me.id).maybeSingle(),
    admin.from("assets").select("asset_tag").eq("category", "locker_key").eq("current_holder_id", me.id),
  ]);

  const viewerIds = [...new Set((views ?? []).map((v) => v.viewer_id))];
  const { data: viewers } = viewerIds.length ? await admin.from("employees").select("id, full_name").in("id", viewerIds) : { data: [] };
  const nameById = new Map((viewers ?? []).map((v) => [v.id, v.full_name]));

  const shared: SharedItem[] = (items ?? [])
    .filter((i) => i.admin_visible)
    .map((i) => {
      const plain = openShared(i.data);
      const last = (views ?? []).find((v) => v.item_id === i.id);
      return {
        id: i.id,
        entry: plain ? cleanEntry(JSON.parse(plain)) : null,
        viewed: last ? { byName: nameById.get(last.viewer_id) ?? "—", at: last.viewed_at } : null,
      };
    });

  const issued = [
    ...(mine?.printer_code ? [{ label: "รหัสเครื่องพิมพ์ / ถ่ายเอกสาร", value: mine.printer_code }] : []),
    ...(lockers?.length ? [{ label: "ล็อกเกอร์", value: lockers.map((l) => (l.asset_tag ?? "").replace(/^LK-/, "")).join(", ") }] : []),
  ];

  return (
    <div>
      <PageHeader title="ตู้เซฟ" description="เก็บรหัสต่าง ๆ ของคุณไว้ที่เดียว" />
      <div className="px-4 pb-8 md:px-6">
        {error ? (
          <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">ตู้เซฟยังไม่พร้อมใช้งาน — แจ้งผู้ดูแลระบบ</p>
        ) : (
          <VaultClient
            issued={issued}
            vaultKey={vaultKey ?? null}
            privateItems={(items ?? []).filter((i) => !i.admin_visible).map((i) => ({ id: i.id, data: i.data }))}
            sharedItems={shared}
            sharedReady={sharedVaultReady()}
          />
        )}
      </div>
    </div>
  );
}
