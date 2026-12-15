import { redirect, notFound } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { canViewRequisition, loadRequisition, REQUISITION_STATUS_LABEL } from "@/lib/stock-requisition";
import { Sign, Watermark } from "@/components/print/PrintParts";
import { PrintButton } from "@/app/print/mailing-labels/PrintButton";

export const dynamic = "force-dynamic";

const MIN_ROWS = 10; // the paper form has 10 numbered lines

const thaiDate = (key: string) =>
  new Date(`${key}T12:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });

/**
 * Printable "ใบเบิกวัสดุย่อย" (A4 portrait), laid out like the paper form.
 * Signatures and dates fill in by themselves as the slip moves through the
 * system: ผู้เบิก (when recorded by the requester), หัวหน้าฝ่าย (on approval),
 * ผู้จ่ายวัสดุ (on confirming the goods were handed over). A slip that isn't
 * approved prints with a watermark so it can't be mistaken for a valid one.
 */
export default async function RequisitionSlipPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  const { id } = await params;

  const d = await loadRequisition(id);
  if (!d) notFound();
  if (!(await canViewRequisition(me, d.slip))) notFound();

  const { slip, requester, issuer, approver, head } = d;
  const rows = d.lines;
  const units = [...new Set(rows.map((r) => r.unit))];
  const totalQty = rows.reduce((n, r) => n + r.qty, 0);
  const blanks = Math.max(0, MIN_ROWS - rows.length);
  const cell = "border border-black px-2 py-1";
  const job = [slip.job_code, slip.project].filter(Boolean).join(" ");
  const approved = slip.status === "approved";
  const headPerson = approved && approver ? approver : head;

  return (
    <div className="min-h-svh bg-gray-100 print:bg-white">
      <style>{`@page { size: A4 portrait; margin: 14mm; } @media print { .no-print { display: none !important; } }`}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3 text-sm">
        <span>
          ใบเบิกวัสดุย่อย เลขที่ {slip.doc_no}
          {!approved && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">{REQUISITION_STATUS_LABEL[slip.status]} — ยังไม่ตัดสต๊อค</span>}
        </span>
        <PrintButton />
      </div>

      <div className="relative mx-auto w-[182mm] bg-white p-[6mm] text-[11pt] leading-relaxed text-black print:w-auto print:p-0">
        {!approved && <Watermark text={REQUISITION_STATUS_LABEL[slip.status]} />}
        <p className="text-right">เลขที่ {slip.doc_no}</p>
        <p className="font-bold">มูลนิธิสถาบันวิจัยและพัฒนาองค์กรภาครัฐ</p>
        <p className="my-2 text-center text-[14pt] font-bold">ใบเบิกวัสดุย่อย</p>
        <p className="text-right">วันที่ {thaiDate(slip.requisition_date)}</p>
        <p>ชื่อฝ่ายงาน {d.deptName ?? "........................................"}</p>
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
        {slip.note && <p className="mt-2">หมายเหตุ: {slip.note}</p>}
        {slip.status === "rejected" && slip.decision_note && <p className="mt-2">เหตุผลที่ไม่อนุมัติ: {slip.decision_note}</p>}

        <div className="mt-6 grid grid-cols-3 gap-6 text-[10.5pt]">
          <Sign
            role="ผู้เบิกวัสดุ"
            person={requester}
            signedAt={slip.requester_signed ? slip.created_at : null}
            note={!slip.requester_signed && issuer && issuer.id !== requester?.id ? `(บันทึกแทนโดย ${issuer.full_name})` : null}
          />
          <Sign role="ผู้จ่ายวัสดุ" person={issuer} signedAt={slip.issued_at} />
          <Sign
            role="หัวหน้าฝ่าย"
            person={headPerson}
            signedAt={approved ? slip.approved_at : null}
            note={approved && slip.auto_approved ? "(อนุมัติอัตโนมัติ — ไม่มีผู้อนุมัติเหนือขึ้นไปในฝ่าย)" : null}
          />
        </div>

        <p className="mt-8 text-[10pt]">หมายเหตุ : เอกสารส่งส่วนงานบัญชี ฝ่ายธุรการ เพื่อทำการปรับปรุงบัญชี</p>
      </div>
    </div>
  );
}
