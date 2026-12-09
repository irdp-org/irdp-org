import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentEmployee } from "@/lib/auth";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

const MIN_ROWS = 10; // the paper form has 10 numbered lines

const thaiDate = (key: string) =>
  new Date(`${key}T12:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });

function Sign({ role, name, position }: { role: string; name?: string | null; position?: string | null }) {
  return (
    <div className="flex flex-col gap-1.5 text-center">
      <p className="font-semibold">{role}</p>
      <p className="mt-6">ลงชื่อ.........................................................</p>
      <p>( {name || "........................................................."} )</p>
      <p>ตำแหน่ง {position || "..................................................."}</p>
      <p>วันที่........../.........../............</p>
    </div>
  );
}

/**
 * Printable "ใบเบิกวัสดุย่อย" (A4 portrait), laid out like the paper form:
 * เลขที่ / วันที่ / ชื่อฝ่ายงาน / ข้าพเจ้า… ตำแหน่ง… เบอร์โทร… / เพื่อใช้ในงาน… /
 * ลำดับที่-รายการ-จำนวนเบิก-หน่วยนับ-หมายเหตุ / รวมทั้งสิ้น / ลงชื่อ ผู้เบิกวัสดุ,
 * ผู้จ่ายวัสดุ, หัวหน้าฝ่าย. The slip itself is read with the caller's session
 * (RLS: fn_can_use_stock); names/positions come from the employee records.
 */
export default async function RequisitionSlipPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;

  const supabase = await createClient();
  const { data: req } = await supabase
    .from("stock_requisitions")
    .select("id, doc_no, requisition_date, department_id, requester_id, issuer_id, job_code, project, note")
    .eq("id", id)
    .maybeSingle();
  if (!req) notFound();

  const { data: lines } = await supabase
    .from("stock_transactions")
    .select("id, item_id, delta, note, created_at")
    .eq("requisition_id", id)
    .order("created_at");
  const itemIds = [...new Set((lines ?? []).map((l) => l.item_id))];
  const { data: items } = itemIds.length ? await supabase.from("stock_items").select("id, name, unit, spec").in("id", itemIds) : { data: [] };
  const itemById = new Map((items ?? []).map((i) => [i.id, i]));

  // Names, positions and phones (service role: some may be outside the
  // caller's own RLS view, e.g. another department's head).
  const admin = createAdminClient();
  const peopleIds = [req.requester_id, req.issuer_id].filter((x): x is string => !!x);
  const [{ data: people }, { data: dept }, { data: heads }] = await Promise.all([
    admin.from("employees").select("id, full_name, position, phone, desk_phone").in("id", peopleIds),
    req.department_id ? admin.from("departments").select("name").eq("id", req.department_id).maybeSingle() : Promise.resolve({ data: null }),
    req.department_id
      ? admin.from("employees").select("full_name, position").eq("department_id", req.department_id).eq("role", "dept_head").eq("status", "active").limit(1)
      : Promise.resolve({ data: [] }),
  ]);
  const person = new Map((people ?? []).map((p) => [p.id, p]));
  const requester = person.get(req.requester_id);
  const issuer = req.issuer_id ? person.get(req.issuer_id) : undefined;
  const head = heads?.[0];

  const rows = (lines ?? []).map((l, i) => {
    const it = itemById.get(l.item_id);
    return { no: i + 1, name: [it?.name, it?.spec].filter(Boolean).join(" "), qty: -l.delta, unit: it?.unit ?? "", note: l.note ?? "" };
  });
  const units = [...new Set(rows.map((r) => r.unit))];
  const totalQty = rows.reduce((n, r) => n + r.qty, 0);
  const blanks = Math.max(0, MIN_ROWS - rows.length);
  const cell = "border border-black px-2 py-1";
  const job = [req.job_code, req.project].filter(Boolean).join(" ");

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{`@page { size: A4 portrait; margin: 14mm; } @media print { .no-print { display: none !important; } }`}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3 text-sm">
        <span>ใบเบิกวัสดุย่อย เลขที่ {req.doc_no}</span>
        <PrintButton />
      </div>

      <div className="mx-auto w-[182mm] bg-white p-[6mm] text-[11pt] leading-relaxed text-black print:w-auto print:p-0">
        <p className="text-right">เลขที่ {req.doc_no}</p>
        <p className="font-bold">มูลนิธิสถาบันวิจัยและพัฒนาองค์กรภาครัฐ</p>
        <p className="my-2 text-center text-[14pt] font-bold">ใบเบิกวัสดุย่อย</p>
        <p className="text-right">วันที่ {thaiDate(req.requisition_date)}</p>
        <p>ชื่อฝ่ายงาน {dept?.name ?? "........................................"}</p>
        <p className="indent-10">
          ข้าพเจ้า {requester?.full_name ?? "........................................"} ตำแหน่ง {requester?.position ?? "............................"} เบอร์โทร{" "}
          {requester?.desk_phone || requester?.phone || "...................."}
        </p>
        <p>ขอเบิกวัสดุตามรายการดังต่อไปนี้ เพื่อใช้ในงาน {job || "........................................................................"}</p>

        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="text-center">
              <th className={`${cell} w-14`}>ลำดับที่</th>
              <th className={cell}>รายการ</th>
              <th className={`${cell} w-24`}>จำนวนเบิก</th>
              <th className={`${cell} w-20`}>หน่วยนับ</th>
              <th className={`${cell} w-36`}>หมายเหตุ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.no}>
                <td className={`${cell} text-center`}>{r.no}</td>
                <td className={cell}>{r.name}</td>
                <td className={`${cell} text-right`}>{r.qty.toLocaleString("th-TH")}</td>
                <td className={`${cell} text-center`}>{r.unit}</td>
                <td className={cell}>{r.note}</td>
              </tr>
            ))}
            {Array.from({ length: blanks }, (_, i) => (
              <tr key={`b${i}`}>
                <td className={`${cell} text-center`}>{rows.length + i + 1}</td>
                <td className={cell}>&nbsp;</td>
                <td className={cell}></td>
                <td className={cell}></td>
                <td className={cell}></td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={cell}></td>
              <td className={`${cell} text-center`}>รวมทั้งสิ้น</td>
              <td className={`${cell} text-right`}>{totalQty.toLocaleString("th-TH")}</td>
              <td className={`${cell} text-center`}>{units.length === 1 ? units[0] : ""}</td>
              <td className={cell}></td>
            </tr>
          </tbody>
        </table>
        {req.note && <p className="mt-2">หมายเหตุ: {req.note}</p>}

        <div className="mt-8 grid grid-cols-3 gap-4 text-[10pt]">
          <Sign role="ผู้เบิกวัสดุ" name={requester?.full_name} position={requester?.position} />
          <Sign role="ผู้จ่ายวัสดุ" name={issuer?.full_name} position={issuer?.position} />
          <Sign role="หัวหน้าฝ่าย" name={head?.full_name} position={head?.position} />
        </div>

        <p className="mt-8 text-[10pt]">หมายเหตุ : เอกสารส่งส่วนงานบัญชี ฝ่ายธุรการ เพื่อทำการปรับปรุงบัญชี</p>
      </div>
    </div>
  );
}
