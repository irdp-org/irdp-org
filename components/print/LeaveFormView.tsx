import type { LeaveForm } from "@/lib/print-forms";
import { LEAVE_STATUS_LABELS_TH } from "@/lib/leave";
import { Blank, CheckBox, Field, FormTitle, Letterhead, Sign, Watermark, longDate } from "@/components/print/PrintParts";

/** The paper itself (A4 body) — shared by the real page and design previews. */
export function LeaveFormView({ f }: { f: LeaveForm }) {
  const approved = f.status === "approved";
  const rejected = f.status === "rejected";
  const when = (iso: string, time: string | null) => `${longDate(iso)}${time ? ` เวลา ${time} น.` : ""}`;
  return (
  <div className="relative mx-auto w-[182mm] bg-white p-[6mm] text-[11.5pt] leading-relaxed text-black print:w-auto print:p-0">
    {!approved && <Watermark text={LEAVE_STATUS_LABELS_TH[f.status as keyof typeof LEAVE_STATUS_LABELS_TH] ?? f.status} />}
    <Letterhead />
    <FormTitle>แบบใบลา — มูลนิธิสถาบันวิจัยและพัฒนาองค์กรภาครัฐ (IRDP)</FormTitle>

    <Field label="วันที่" className="ml-auto w-[55mm]">{longDate(f.date)}</Field>
    <p className="mt-1">เรียน <span className="ml-3">ผู้อำนวยการอาวุโส ฝ่ายธุรการ</span></p>

    <div className="mt-4 flex flex-col gap-2.5">
      <Field label="ข้าพเจ้า" className="ml-[14mm]">{f.applicant.full_name}</Field>
      <div className="grid grid-cols-[1.4fr_1fr] gap-6">
        <Field label="ตำแหน่ง">{f.applicant.position}</Field>
        <Field label="ฝ่าย">{f.deptName}</Field>
      </div>
      {/* "ขอลา" + ป่วย / กิจ / พักร้อน / ไม่รับเงินเดือน (the label minus its own leading "ลา") */}
      <Field label="เพื่อ">ขอลา{f.typeLabel.replace(/^ลา/, "")}</Field>
      <Field label="เริ่มลาตั้งแต่">{when(f.startDate, f.startTime)}</Field>
      <Field label="สิ้นสุดการลา">{when(f.endDate, f.endTime)}</Field>
    </div>

    <p className="mt-4 indent-10">
      จึงเรียนมาเพื่อโปรดพิจารณา รวม <span className="border-b border-dotted border-black px-3">{f.days}</span> วัน เนื่องจาก{" "}
      <span className="border-b border-dotted border-black px-2">{f.reason || "........................................"}</span>
    </p>

    <div className="ml-auto mt-8 w-[75mm]">
      <Sign person={f.applicant} signedAt={f.applicantSigned ? f.date : null} showPosition={false} showDate={false} />
    </div>

    <div className="mt-6 grid grid-cols-2 border border-black">
      <div className="flex flex-col gap-2 border-r border-black p-3">
        <p className="font-bold">ความเห็น หัวหน้าฝ่าย</p>
        <div className="flex gap-6 text-[10.5pt]">
          <span className="flex items-center gap-2"><CheckBox checked={approved && !!f.approver} /> เห็นสมควรอนุญาต</span>
          <span className="flex items-center gap-2"><CheckBox checked={rejected && !!f.approver} /> ไม่อนุญาต</span>
        </div>
        <div className="mt-2">
          <Sign
            person={f.approver}
            signedAt={f.approver ? f.decidedAt : null}
            showPosition={false}
            note={f.autoApproved ? "(อนุมัติอัตโนมัติ — ไม่มีผู้อนุมัติเหนือขึ้นไปในฝ่าย)" : null}
          />
        </div>
      </div>
      <div className="flex flex-col gap-2 p-3">
        <p className="font-bold">ผู้อำนวยการอาวุโส ฝ่ายธุรการ</p>
        <div className="h-[1.4em]" />
        <div className="mt-2">
          <Sign person={{ full_name: "ณัฏฐ์ภรณ์ หงษ์เผือก" }} showPosition={false} />
        </div>
      </div>
    </div>

    <div className="mt-5 flex flex-col gap-3">
      <Field label="หมายเหตุ" />
      <Blank className="block h-[1.4em] flex-none" />
    </div>
  </div>
  );
}
