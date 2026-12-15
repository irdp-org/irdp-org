import { notFound, redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { loadAssetForm } from "@/lib/print-forms";
import { PRINT_PAGE_CSS } from "@/components/print/PrintParts";
import { AssetFormView } from "@/components/print/AssetFormView";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

/**
 * Printable ใบรับ-คืน คอมพิวเตอร์/อุปกรณ์สำนักงาน (A4) — from the Google Doc
 * template. `[id]` is the asset_assignments id. The holder's signature prints
 * once they confirmed the receipt (or the return) in the system, dated that day,
 * and ณัฏฐ์ภรณ์ countersigns after that as on the template. The หัวหน้าฝ่าย
 * opinion box stays blank: there is no approval step for assets in the system.
 */
export default async function AssetFormPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;
  const f = await loadAssetForm(me, id);
  if (!f) notFound();

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{PRINT_PAGE_CSS}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3 text-sm">
        <span>
          ใบ{f.action}อุปกรณ์ {f.asset.name} — {f.holder.full_name}
          {!f.holderSignedAt && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">ผู้ถือยังไม่ได้กดยืนยัน{f.action}ในระบบ</span>}
        </span>
        <PrintButton />
      </div>

      <AssetFormView f={f} />
    </div>
  );
}
