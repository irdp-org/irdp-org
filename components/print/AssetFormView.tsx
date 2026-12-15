import type { ReactNode } from "react";
import type { AssetForm } from "@/lib/print-forms";
import { Blank, CheckBox, Field, FormTitle, Letterhead, Sign, longDate } from "@/components/print/PrintParts";

function Item({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <p className="grid grid-cols-[48mm_1fr] items-end gap-2">
      <span>- {label}</span>
      <span className="border-b border-dotted border-black px-2">{children || " "}</span>
    </p>
  );
}

/** The paper itself (A4 body) — shared by the real page and design previews. */
export function AssetFormView({ f }: { f: AssetForm }) {
  return (
  <div className="relative mx-auto w-[182mm] bg-white p-[6mm] text-[11.5pt] leading-relaxed text-black print:w-auto print:p-0">
    <Letterhead />
    <FormTitle>แบบฟอร์มรับ-คืน คอมพิวเตอร์/อุปกรณ์สำนักงาน — IRDP</FormTitle>

    <Field label="วันที่" className="ml-auto w-[55mm]">{longDate(f.date)}</Field>
    <p className="mt-1">เรียน <span className="ml-3">ผู้อำนวยการอาวุโส ฝ่ายธุรการ</span></p>

    <div className="mt-4 flex flex-col gap-2.5">
      <Field label="ข้าพเจ้า" className="ml-[14mm]">{f.holder.full_name}</Field>
      <div className="grid grid-cols-[1.4fr_1fr] gap-6">
        <Field label="ตำแหน่ง">{f.holder.position}</Field>
        <Field label="ฝ่าย">{f.deptName}</Field>
      </div>
    </div>

    <p className="mt-5 font-bold">รายการอุปกรณ์</p>
    <div className="mt-2 flex flex-col gap-2">
      <Item label="ชื่ออุปกรณ์">{f.asset.name}</Item>
      <Item label="ประเภท">{f.asset.category}</Item>
      <Item label="หมายเลขครุภัณฑ์">{f.asset.tag}</Item>
      <Item label="สภาพ">{f.condition}</Item>
      <Item label="วันที่รับ">{longDate(f.receivedAt)}</Item>
      <Item label="วันที่คืน">{f.returnedAt ? longDate(f.returnedAt) : "-"}</Item>
    </div>
    <p className="mt-3 indent-10">
      ข้าพเจ้าได้ <span className="border-b border-dotted border-black px-2 font-semibold">{f.action}</span> อุปกรณ์ข้างต้นในสภาพเรียบร้อย
    </p>

    <div className="ml-auto mt-8 w-[75mm]">
      <Sign person={f.holder} signedAt={f.holderSignedAt} showPosition={false} />
    </div>

    <div className="mt-6 grid grid-cols-2 border border-black">
      <div className="flex flex-col gap-2 border-r border-black p-3">
        <p className="font-bold">ความเห็น หัวหน้าฝ่าย</p>
        <div className="flex gap-6 text-[10.5pt]">
          <span className="flex items-center gap-2"><CheckBox /> เห็นสมควรอนุญาต</span>
          <span className="flex items-center gap-2"><CheckBox /> ไม่อนุญาต</span>
        </div>
        <div className="mt-2">
          <Sign showPosition={false} />
        </div>
      </div>
      <div className="flex flex-col gap-2 p-3">
        <p className="font-bold">ผู้อำนวยการอาวุโส ฝ่ายธุรการ</p>
        <div className="h-[1.4em]" />
        <div className="mt-2">
          <Sign person={f.cosigner ?? { full_name: "ณัฏฐ์ภรณ์ หงษ์เผือก" }} signedAt={f.cosigner ? f.holderSignedAt : null} showPosition={false} />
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
