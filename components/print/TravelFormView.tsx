import type { ReactNode } from "react";
import Image from "next/image";
import type { TravelForm } from "@/lib/print-forms";
import { MD_CERTIFY_FROM_BAHT } from "@/lib/print-forms-const";
import { bahtText, formatBaht } from "@/lib/travel";
import { LEAVE_STATUS_LABELS_TH } from "@/lib/leave";
import { CheckBox, Sign, Watermark } from "@/components/print/PrintParts";

const cell = "border border-black";

function Line({ label, children, className = "" }: { label: string; children?: ReactNode; className?: string }) {
  return (
    <p className={`flex items-end gap-2 ${className}`}>
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 flex-1 border-b border-dotted border-black px-2">{children || " "}</span>
    </p>
  );
}

/** The paper itself (A4 body) — shared by the real page and design previews. */
export function TravelFormView({ f }: { f: TravelForm }) {
  const approved = f.status === "approved";
  const statusText = LEAVE_STATUS_LABELS_TH[f.status as keyof typeof LEAVE_STATUS_LABELS_TH] ?? f.status;
  const needsMd = f.total >= MD_CERTIFY_FROM_BAHT;
  return (
  <div className="relative mx-auto w-[182mm] bg-white p-[6mm] text-[10pt] leading-snug text-black print:w-auto print:p-0">
    {!approved && <Watermark text={statusText} />}
    <Image src="/logo/LOGO_IRDP_TH3000.jpg" alt="IRDP" width={150} height={67} className="mb-1.5 h-[14mm] w-auto object-contain" priority />

    <div className={`${cell} flex flex-col gap-1.5 p-2.5`}>
      <div className="grid grid-cols-[1.5fr_1fr] gap-6">
        <Line label="ข้าพเจ้า">{f.applicant.full_name}</Line>
        <Line label="ส่วน" />
      </div>
      <div className="grid grid-cols-[1.5fr_1fr] gap-6">
        <Line label="ตำแหน่ง">{f.applicant.position}</Line>
        <Line label="ฝ่าย">{f.deptName}</Line>
      </div>
      <Line label="ได้ปฏิบัติงานเกี่ยวกับ">{f.title}</Line>
    </div>

    <div className={`${cell} border-t-0 px-3 py-2`}>
      <p>เนื่องจากกรณีดังต่อไปนี้ คือ</p>
      <ul className="ml-10 mt-1 flex flex-col gap-0.5 text-[10.5pt]">
        <li className="flex items-center gap-2"><CheckBox checked /> ไม่อาจจัดหาหลักฐานในการเบิกค่าใช้จ่ายได้</li>
        <li className="flex items-center gap-2">
          <CheckBox /> <span>หลักฐานในการเบิกค่าใช้จ่าย มีรายการไม่ครบถ้วนตามคำสั่ง IRDP เรื่อง <span className="text-red-600 underline">เอกสารประกอบการจ่ายเงิน</span></span>
        </li>
        <li className="flex items-center gap-2"><CheckBox /> หลักฐานในการเบิกค่าใช้จ่ายสูญหาย / หรือชำรุด</li>
        <li className="flex items-center gap-2"><CheckBox /> อื่น ๆ</li>
      </ul>
      <p className="mt-2">โดยมีรายละเอียดการใช้จ่าย ดังนี้</p>
    </div>

    <table className={`w-full border-collapse border-t-0 ${cell} border-t`}>
      <thead>
        <tr className="bg-yellow-100 text-center">
          <th className={`${cell} w-[27mm] px-2 py-1 font-semibold`}>วันที่จ่าย</th>
          <th className={`${cell} px-2 py-1 font-semibold`}>รายการ</th>
          <th className={`${cell} w-[32mm] px-2 py-1 font-semibold`}>จำนวนเงิน (บาท)</th>
        </tr>
      </thead>
      <tbody>
        {f.items.map((it, i) => (
          <tr key={i} className="align-top">
            <td className={`${cell} px-2 py-0.5 text-center`}>{it.date}</td>
            <td className={`${cell} px-2 py-0.5`}>{it.detail}</td>
            <td className={`${cell} px-2 py-0.5 text-right`}>{formatBaht(it.amount)}</td>
          </tr>
        ))}
        {f.items.length === 0 && (
          <tr><td className={`${cell} h-8`} /><td className={cell} /><td className={cell} /></tr>
        )}
        <tr className="font-semibold">
          <td className={`${cell} px-2 py-1 text-center`}>รวม</td>
          <td className={`${cell} px-2 py-1 text-center`}>({bahtText(f.total)})</td>
          <td className={`${cell} px-2 py-1 text-right`}>{formatBaht(f.total)}</td>
        </tr>
      </tbody>
    </table>

    <div className={`mt-2 grid grid-cols-2 ${cell}`}>
      <div className={`${cell} border-0 border-b border-r bg-yellow-100 px-3 py-1.5 text-[10.5pt]`}>เสนอ ผู้อำนวยการ / ผู้บังคับบัญชา</div>
      <div className="border-b border-black bg-yellow-100 px-3 py-1.5 text-[10.5pt]">เสนอ รองกรรมการผู้จัดการ ขึ้นไป</div>
      <div className="border-b border-r border-black px-3 py-1.5 text-[10pt]">ข้าพเจ้าขอรับรองการใช้จ่ายตามรายละเอียดข้างต้น</div>
      <div className="border-b border-black px-3 py-1.5 text-[10pt]">เห็นสมควรรับรองว่าเป็นค่าใช้จ่ายของส่วนงานที่เกิดขึ้นจริง</div>
      <div className="border-b border-r border-black px-3 py-2">
        <Sign person={f.applicant} signedAt={f.applicantSignedAt} showPosition={false} compact caption="ผู้ขอเบิกค่าใช้จ่าย" />
      </div>
      <div className="border-b border-black px-3 py-2">
        <Sign
          person={f.approver ?? (f.headName ? { full_name: f.headName } : null)}
          signedAt={f.approver ? f.approvedAt : null}
          showPosition={false} compact
          caption="ผู้อนุมัติเบิกค่าใช้จ่าย"
        />
      </div>
      <div className="border-b border-r border-black bg-yellow-100 px-3 py-1.5 text-[10pt]">ผู้บังคับบัญชาตั้งแต่ระดับ รองกรรมการผู้จัดการ ขึ้นไปเป็นผู้รับรอง ทุกวงเงิน</div>
      <div className="border-b border-black bg-gray-200 px-3 py-1.5 text-[10pt]">เฉพาะกรณีที่ค่าใช้จ่ายมีจำนวนเงินตั้งแต่ 5,000 บาทขึ้นไป ให้ผู้บังคับบัญชาตั้งแต่ระดับ กรรมการผู้จัดการ รับรองด้วย</div>
      <div className="border-b border-r border-black px-3 py-2 text-[10pt]">ขอให้การรับรองว่าค่าใช้จ่าย ตามใบรับรองแทนใบเสร็จรับเงิน นี้ เป็นค่าใช้จ่ายของส่วนงานที่เกิดขึ้น เพื่อประโยชน์ของ IRDP จริง</div>
      <div className="border-b border-black px-3 py-2 text-[10pt]">รับรองให้ใช้ใบรับรองแทนใบเสร็จรับเงิน นี้ เป็นเอกสารประกอบการจ่ายเงิน</div>
      <div className="border-r border-black px-3 py-2">
        <Sign
          person={f.seri ?? { full_name: "ดร. เสรี นนทสูติ" }}
          signedAt={f.seri ? f.certifiedAt : null}
          showPosition={false} compact
          caption="ผู้รับรอง"
        />
      </div>
      <div className="px-3 py-2">
        <Sign
          person={f.waraphat ?? { full_name: "ศ.ดร. วรภัทร โตธนะเกษม" }}
          signedAt={f.waraphat ? f.certifiedAt : null}
          showPosition={false} compact
          caption="ผู้รับรอง"
          note={!needsMd ? "(ไม่ต้องรับรอง — ยอดต่ำกว่า 5,000 บาท)" : null}
        />
      </div>
    </div>

    {f.attachments.length > 0 && (
      <div className="mt-6 break-before-page">
        <p className="mb-2 font-semibold">หลักฐานแนบ ({f.attachments.length})</p>
        <div className="grid grid-cols-2 gap-3">
          {f.attachments.map((u, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- evidence photos from storage / Drive
            <img key={i} src={u} alt={`หลักฐาน ${i + 1}`} className="w-full break-inside-avoid border border-gray-300 object-contain" />
          ))}
        </div>
      </div>
    )}
  </div>
  );
}
