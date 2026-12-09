import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentEmployee } from "@/lib/auth";
import { bkkDateKey } from "@/lib/format-th";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const money = (n: number | null | undefined) => (n == null || n === 0 ? "" : n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const qtyFmt = (n: number | null | undefined) => (n == null || n === 0 ? "" : n.toLocaleString("th-TH"));
const shortDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return `${d}/${m}/${String(y + 543).slice(2)}`;
};

type Tx = {
  id: string;
  kind: "purchase" | "deduct" | "return" | "adjust";
  delta: number;
  unit_price: number | null;
  total_price: number | null;
  vendor: string | null;
  purchase_date: string | null;
  project: string | null;
  job_code: string | null;
  ref_doc_no: string | null;
  accounting_ref: string | null;
  recipient_id: string | null;
  employee_id: string;
  created_at: string;
};

/** Signed money effect of one movement on the stock value. */
function amountOf(t: Tx): number {
  const base = t.total_price ?? (t.unit_price != null ? Math.round(t.unit_price * Math.abs(t.delta) * 100) / 100 : 0);
  if (t.kind === "deduct") return -base;
  if (t.kind === "adjust") return t.delta < 0 ? -base : base;
  return base;
}

/** Running balances for the card (kept out of the component body so render
 * stays a pure read). Opening stock counts as "received" in the summary. */
function buildCard<T extends Tx & { day: string }>(inRange: T[], openQty: number, openValue: number) {
  let runQty = openQty;
  let runValue = openValue;
  let inQty = openQty > 0 ? openQty : 0;
  let inValue = openQty > 0 ? openValue : 0;
  let outQty = 0;
  let outValue = 0;
  const rows = inRange.map((t, i) => {
    const amt = amountOf(t);
    runQty += t.delta;
    runValue += amt;
    if (t.delta >= 0) {
      inQty += t.delta;
      inValue += amt;
    } else {
      outQty += -t.delta;
      outValue += -amt;
    }
    return { no: i + 1, t, amt, balQty: runQty, balValue: runValue };
  });
  return { rows, inQty, inValue, outQty, outValue, runQty, runValue };
}

/**
 * Printable "รายงานทะเบียนคุมวัสดุ (Stock Card)" for one item, laid out like
 * the paper form the training/admin teams already use (A4 landscape): header
 * (ประเภท / ชื่อ / ขนาด / หน่วยนับ / แหล่งที่มา), a "ยกมา" opening line, every
 * movement with running quantity and money balances, totals, the summary and
 * the two signature blocks. ?from=YYYY-MM&to=YYYY-MM picks the period.
 * Outside the (app) group so the app chrome doesn't print; RLS decides access.
 */
export default async function StockCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;
  const sp = await searchParams;

  const today = bkkDateKey(new Date());
  const from = /^\d{4}-\d{2}$/.test(sp.from ?? "") ? sp.from! : `${today.slice(0, 4)}-01`;
  const to = /^\d{4}-\d{2}$/.test(sp.to ?? "") && sp.to! >= from ? sp.to! : today.slice(0, 7);
  const fromKey = `${from}-01`;
  const [ty, tm] = to.split("-").map(Number);
  const toKey = `${to}-${String(new Date(Date.UTC(ty, tm, 0)).getUTCDate()).padStart(2, "0")}`;

  const supabase = await createClient();
  const { data: item } = await supabase.from("stock_items").select("id, name, unit, category, spec, supplier").eq("id", id).maybeSingle();
  if (!item) notFound();

  const { data: txData } = await supabase
    .from("stock_transactions")
    .select("id, kind, delta, unit_price, total_price, vendor, purchase_date, project, job_code, ref_doc_no, accounting_ref, recipient_id, employee_id, created_at")
    .eq("item_id", id)
    .order("created_at", { ascending: true });
  const txs = ((txData ?? []) as Tx[])
    .map((t) => ({ ...t, day: t.purchase_date ?? bkkDateKey(t.created_at) }))
    .sort((a, b) => (a.day === b.day ? a.created_at.localeCompare(b.created_at) : a.day.localeCompare(b.day)));

  const ids = [...new Set(txs.flatMap((t) => [t.recipient_id, t.employee_id]).filter((x): x is string => !!x))];
  const { data: people } = ids.length ? await supabase.from("employee_directory").select("id, full_name").in("id", ids) : { data: [] };
  const firstName = new Map((people ?? []).map((p) => [p.id, p.full_name.split(" ")[0]]));

  // Job names come from the JOB register when a movement only has the code.
  const codes = [...new Set(txs.map((t) => t.job_code).filter((c): c is string => !!c))];
  const { data: jobRows } = codes.length ? await supabase.from("stock_jobs").select("job_code, name").in("job_code", codes) : { data: [] };
  const jobName = new Map((jobRows ?? []).map((j) => [j.job_code, j.name]));

  const before = txs.filter((t) => t.day < fromKey);
  const inRange = txs.filter((t) => t.day >= fromKey && t.day <= toKey);
  const openQty = before.reduce((n, t) => n + t.delta, 0);
  const openValue = before.reduce((n, t) => n + amountOf(t), 0);
  const lastPrice = [...before].reverse().find((t) => t.kind === "purchase" && t.unit_price != null)?.unit_price ?? null;

  const { rows, inQty, inValue, outQty, outValue, runQty, runValue } = buildCard(inRange, openQty, openValue);

  const [fy, fm] = from.split("-").map(Number);
  const period =
    from === to
      ? `${THAI_MONTHS[fm - 1]} ${fy + 543}`
      : fy === ty
        ? `${THAI_MONTHS[fm - 1]} - ${THAI_MONTHS[tm - 1]} ${ty + 543}`
        : `${THAI_MONTHS[fm - 1]} ${fy + 543} - ${THAI_MONTHS[tm - 1]} ${ty + 543}`;
  const madeOn = new Date(`${today}T12:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });
  const unit = item.unit ?? "";
  const cell = "border border-black px-1 py-0.5";

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{`@page { size: A4 landscape; margin: 8mm; } @media print { .no-print { display: none !important; } }`}</style>

      <form className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-white px-4 py-3 text-sm">
        <span className="font-medium">Stock Card: {item.name}</span>
        <label className="ml-auto flex items-center gap-1">ตั้งแต่ <input type="month" name="from" defaultValue={from} className="h-8 rounded border px-1" /></label>
        <label className="flex items-center gap-1">ถึง <input type="month" name="to" defaultValue={to} className="h-8 rounded border px-1" /></label>
        <button type="submit" className="h-8 rounded border px-3">แสดง</button>
        <PrintButton />
      </form>

      <div className="mx-auto w-[281mm] bg-white p-[4mm] text-[10pt] leading-tight text-black print:w-auto print:p-0">
        <div className="flex justify-between">
          <div>
            <p className="font-bold">มูลนิธิสถาบันวิจัยและพัฒนาองค์กรภาครัฐ</p>
            <p className="font-bold">รายงานทะเบียนคุมวัสดุ (Stock Card) ประจำเดือน {period}</p>
            <p>รับผิดชอบโดย : ฝ่ายฝึกอบรม &amp; ฝ่ายธุรการ</p>
          </div>
          <p>วันที่จัดทำ : {madeOn}</p>
        </div>
        <div className="mt-1 grid grid-cols-[auto_1fr_auto_1fr_auto_auto] gap-x-3">
          <span>ประเภทวัสดุ :</span><span className="col-span-5">{item.category ?? "-"}</span>
          <span>ชื่อ :</span><span>{item.name}</span>
          <span>ขนาด/ลักษณะ :</span><span>{item.spec ?? "-"}</span>
          <span>หน่วยนับ :</span><span>{unit || "-"}</span>
          <span>แหล่งที่มา :</span><span className="col-span-5">{item.supplier ?? "-"}</span>
        </div>

        <table className="mt-2 w-full border-collapse text-[9pt]">
          <thead className="text-center">
            <tr>
              <th className={cell} rowSpan={2}>ลำดับที่</th>
              <th className={cell} rowSpan={2}>ว/ด/ป</th>
              <th className={cell} rowSpan={2}>รับจาก/จ่ายให้</th>
              <th className={cell} rowSpan={2}>รหัส JOB</th>
              <th className={cell} rowSpan={2}>ชื่อ JOB</th>
              <th className={cell}>เลขที่เอกสารอ้างอิง</th>
              <th className={cell}>ราคาต่อหน่วย</th>
              <th className={cell} colSpan={3}>จำนวน ({unit || "หน่วย"})</th>
              <th className={cell} colSpan={3}>จำนวนเงิน (บาท)</th>
              <th className={cell} rowSpan={2}>บันทึกบัญชี</th>
            </tr>
            <tr>
              <th className={cell}>ใบส่งของ/ใบแจ้งหนี้</th>
              <th className={cell}>รวม VAT</th>
              <th className={cell}>รับ</th>
              <th className={cell}>จ่าย</th>
              <th className={cell}>คงเหลือ</th>
              <th className={cell}>รับ</th>
              <th className={cell}>จ่าย</th>
              <th className={cell}>คงเหลือ</th>
            </tr>
          </thead>
          <tbody>
            {(openQty !== 0 || openValue !== 0) && (
              <tr>
                <td className={cell}></td>
                <td className={`${cell} text-center`}>{shortDate(fromKey)}</td>
                <td className={cell}>ยอดยกมา</td>
                <td className={cell}></td>
                <td className={cell}>ยกมา</td>
                <td className={cell}></td>
                <td className={`${cell} text-right`}>{money(lastPrice)}</td>
                <td className={`${cell} text-right`}>{qtyFmt(openQty)}</td>
                <td className={cell}></td>
                <td className={`${cell} text-right`}>{qtyFmt(openQty)}</td>
                <td className={`${cell} text-right`}>{money(openValue)}</td>
                <td className={cell}></td>
                <td className={`${cell} text-right`}>{money(openValue)}</td>
                <td className={cell}></td>
              </tr>
            )}
            {rows.map(({ no, t, amt, balQty, balValue }) => {
              const incoming = t.delta >= 0;
              const party = t.kind === "purchase" ? t.vendor ?? "" : firstName.get(t.recipient_id ?? t.employee_id) ?? "";
              return (
                <tr key={t.id}>
                  <td className={`${cell} text-center`}>{no}</td>
                  <td className={`${cell} text-center`}>{shortDate(t.day)}</td>
                  <td className={cell}>{t.kind === "return" ? `คืนโดย ${party}` : party}</td>
                  <td className={`${cell} text-center`}>{t.job_code ?? ""}</td>
                  <td className={cell}>{t.kind === "purchase" ? "การสั่งซื้อ" : t.project ?? jobName.get(t.job_code ?? "") ?? ""}</td>
                  <td className={cell}>{t.ref_doc_no ?? ""}</td>
                  <td className={`${cell} text-right`}>{money(t.unit_price)}</td>
                  <td className={`${cell} text-right`}>{incoming ? qtyFmt(t.delta) : ""}</td>
                  <td className={`${cell} text-right`}>{incoming ? "" : qtyFmt(-t.delta)}</td>
                  <td className={`${cell} text-right`}>{balQty.toLocaleString("th-TH")}</td>
                  <td className={`${cell} text-right`}>{incoming ? money(amt) : ""}</td>
                  <td className={`${cell} text-right`}>{incoming ? "" : money(-amt)}</td>
                  <td className={`${cell} text-right`}>{money(balValue)}</td>
                  <td className={cell}>{t.accounting_ref ?? ""}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td className={`${cell} py-3 text-center`} colSpan={14}>ไม่มีการเคลื่อนไหวในช่วงนี้</td>
              </tr>
            )}
            <tr className="font-bold">
              <td className={cell} colSpan={7}>รวมทั้งสิ้น</td>
              <td className={`${cell} text-right`}>{qtyFmt(inQty)}</td>
              <td className={`${cell} text-right`}>{qtyFmt(outQty)}</td>
              <td className={`${cell} text-right`}>{runQty.toLocaleString("th-TH")}</td>
              <td className={`${cell} text-right`}>{money(inValue)}</td>
              <td className={`${cell} text-right`}>{money(outValue)}</td>
              <td className={`${cell} text-right`}>{money(runValue)}</td>
              <td className={cell}></td>
            </tr>
          </tbody>
        </table>

        <div className="mt-3 flex justify-between gap-6">
          <table className="border-collapse text-[9pt]">
            <thead>
              <tr>
                <th className="pr-4 text-left">สรุป ;</th>
                <th className="px-3 text-right">จำนวน ({unit || "หน่วย"})</th>
                <th className="px-3 text-right">จำนวนเงิน (บาท)</th>
              </tr>
            </thead>
            <tbody>
              <tr><td className="pr-4">{item.name} (รับ/ยกมา)</td><td className="px-3 text-right">{inQty.toLocaleString("th-TH")}</td><td className="px-3 text-right">{money(inValue) || "0.00"}</td></tr>
              <tr><td className="pr-4">หัก เบิกใช้จริง</td><td className="px-3 text-right">{outQty ? `-${outQty.toLocaleString("th-TH")}` : "0"}</td><td className="px-3 text-right">{outValue ? `-${money(outValue)}` : "0.00"}</td></tr>
              <tr className="font-bold"><td className="pr-4">คงเหลือ ยกไป</td><td className="px-3 text-right">{runQty.toLocaleString("th-TH")}</td><td className="px-3 text-right">{money(runValue) || "0.00"}</td></tr>
            </tbody>
          </table>
          <div className="flex gap-16 pr-6 text-center text-[9pt]">
            <div>
              <p className="text-left">ผู้จัดทำโดย :</p>
              <p className="mt-6">( {me.full_name} )</p>
              <p className="mt-1">............./............/............</p>
            </div>
            <div>
              <p className="text-left">ผู้ตรวจสอบโดย :</p>
              <p className="mt-6">( ........................................ )</p>
              <p className="mt-1">............./............/............</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
