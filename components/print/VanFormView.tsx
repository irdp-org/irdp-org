import type { VanForm } from "@/lib/print-forms";
import { bkkTimeHHMM } from "@/lib/format-th";
import { CheckBox, Field, FormTitle, Letterhead, Sign, Watermark, longDate } from "@/components/print/PrintParts";

/** The paper itself (A4 body) — shared by the real page and design previews. */
export function VanFormView({ f }: { f: VanForm }) {
  const cancelled = f.status === "cancelled";
  const when = (iso: string) => `${longDate(iso)} เวลา ${bkkTimeHHMM(iso)} น.`;
  return (
    <div className="relative mx-auto w-[182mm] bg-white p-[6mm] text-[11.5pt] leading-relaxed text-black print:w-auto print:p-0">
      {cancelled && <Watermark text="ยกเลิก" />}
      <Letterhead />
      <FormTitle>แบบขอใช้รถตู้ (ใบจองรถ) — มูลนิธิสถาบันวิจัยและพัฒนาองค์กรภาครัฐ (IRDP)</FormTitle>

      <Field label="วันที่" className="ml-auto w-[55mm]">{longDate(f.date)}</Field>

      <div className="mt-4 flex flex-col gap-2.5">
        <Field label="ข้าพเจ้า" className="ml-[14mm]">{f.requester.full_name}</Field>
        <div className="grid grid-cols-[1.4fr_1fr] gap-6">
          <Field label="ตำแหน่ง">{f.requester.position}</Field>
          <Field label="ฝ่าย">{f.deptName}</Field>
        </div>
        <Field label="ขอใช้รถตู้ไปยัง">{f.destination}</Field>
        <Field label="เพื่อ">{f.purpose}</Field>
        <Field label="ตั้งแต่">{when(f.startAt)}</Field>
        <Field label="ถึง">{when(f.endAt)}</Field>
        <div className="grid grid-cols-[1.4fr_1fr] gap-6">
          <Field label="รถตู้">{f.vehicle}</Field>
          <Field label="พนักงานขับรถ">{f.driver}</Field>
        </div>
        <Field label={`ผู้ร่วมเดินทาง ${f.passengers.length} คน`}>{f.passengers.join(", ")}</Field>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1">
        <span>รายจ่ายเพิ่มเติม</span>
        <span className="flex items-center gap-2"><CheckBox checked={f.tollway} /> ค่าทางด่วน</span>
        <span className="flex items-center gap-2"><CheckBox checked={f.fuel} /> ค่าน้ำมัน</span>
        <span className="flex items-center gap-2"><CheckBox checked={!!f.otherExpense} /> อื่นๆ {f.otherExpense}</span>
      </div>

      <p className="mt-4 indent-10">จึงเรียนมาเพื่อโปรดพิจารณาอนุญาต</p>

      <div className="mt-8 grid grid-cols-2 gap-10">
        <Sign
          role="ผู้ขอใช้รถ"
          person={f.requester}
          signedAt={f.requesterSigned ? f.date : null}
          showPosition={false}
        />
        {/* Signed in the system by the head (their signature + the real date); a booking still
         * waiting, or made before the approval step existed, keeps the box for signing by hand. */}
        <Sign
          role="หัวหน้าฝ่าย"
          person={f.approval.approver ?? (f.headName ? { full_name: f.headName } : null)}
          signedAt={f.approval.approver ? f.approval.approvedAt : null}
          showPosition={false}
          note={f.approval.autoApproved ? "(อนุมัติอัตโนมัติ — ไม่มีผู้อนุมัติเหนือขึ้นไปในฝ่าย)" : null}
        />
      </div>
    </div>
  );
}
