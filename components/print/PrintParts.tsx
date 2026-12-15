import Image from "next/image";
import type { ReactNode } from "react";
import { formatThaiDate } from "@/lib/format-th";

// Building blocks shared by every printable form (/print/*): letterhead,
// dotted fill-in lines, signature boxes that print the stored signature + the
// real date once that step has been done in the system, check boxes and the
// "not approved" watermark. A4, Sarabun (app/print/layout.tsx).

export const longDate = (iso: string) => formatThaiDate(iso, { day: "numeric", month: "long", year: "numeric" });

/** A dotted fill-in line that takes the remaining width — never overflows its column. */
export function Blank({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <span className={`min-w-0 flex-1 border-b border-dotted border-black text-center ${className}`}>{children ?? " "}</span>;
}

/** "label ........value........" on one line. */
export function Field({ label, children, className = "" }: { label: string; children?: ReactNode; className?: string }) {
  return (
    <p className={`flex items-end gap-2 ${className}`}>
      <span className="shrink-0">{label}</span>
      <Blank className="px-2 text-left">{children}</Blank>
    </p>
  );
}

export type SignPerson = { full_name: string; position?: string | null; signature_url?: string | null };

/**
 * One signature box. When the step has been done in the system (`signedAt`),
 * the person's stored signature and the real date are printed; otherwise the
 * usual dotted lines are left for signing by hand.
 */
export function Sign({
  role,
  person,
  signedAt,
  note,
  showPosition = true,
  showDate = true,
  compact = false,
  caption,
}: {
  role?: string;
  person?: SignPerson | null;
  signedAt?: string | null;
  note?: string | null;
  showPosition?: boolean;
  showDate?: boolean;
  /** Tighter box (shorter signature area) for crowded forms. */
  compact?: boolean;
  /** Under the name, e.g. "ผู้ขอเบิกค่าใช้จ่าย". */
  caption?: string;
}) {
  const signed = !!signedAt;
  return (
    <div className={`flex min-w-0 flex-col text-center ${compact ? "gap-0.5" : "gap-2"}`}>
      {role && <p className="font-bold">{role}</p>}
      <p className={`flex items-end gap-1 ${compact ? "" : "mt-2"}`}>
        <span className="shrink-0">ลงชื่อ</span>
        <Blank className={`flex items-end justify-center ${compact ? "h-9" : "h-12"}`}>
          {signed && person?.signature_url && (
            // eslint-disable-next-line @next/next/no-img-element -- stored signature, printed as-is
            <img src={person.signature_url} alt="" className={`max-w-full object-contain ${compact ? "h-8" : "h-11"}`} />
          )}
        </Blank>
      </p>
      <p className="truncate">( {person?.full_name || "...................................."} )</p>
      {caption && <p className="-mt-1 text-[10pt]">{caption}</p>}
      {showPosition && (
        <p className="flex items-end gap-1">
          <span className="shrink-0">ตำแหน่ง</span>
          <Blank className="truncate">{person?.position}</Blank>
        </p>
      )}
      {showDate && (
        <p className="flex items-end gap-1">
          <span className="shrink-0">วันที่</span>
          <Blank>{signed ? longDate(signedAt!) : null}</Blank>
        </p>
      )}
      {note && <p className="text-[9pt] text-gray-500">{note}</p>}
    </div>
  );
}

/** ☐ / ☑ — drawn, because the check glyph isn't in the font. */
export function CheckBox({ checked = false, className = "" }: { checked?: boolean; className?: string }) {
  return (
    <span className={`inline-flex h-[1.1em] w-[1.1em] shrink-0 items-center justify-center border border-black align-middle ${className}`}>
      {checked && (
        <svg viewBox="0 0 12 12" className="h-[0.9em] w-[0.9em]" aria-hidden>
          <path d="M1.5 6.5 4.5 9.5 10.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

/** Diagonal watermark for a form that isn't (or is no longer) valid. */
export function Watermark({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden">
      <span className="-rotate-[28deg] select-none text-[64pt] font-bold tracking-wide text-gray-300/70">{text}</span>
    </div>
  );
}

/** Org name + address on the left, logo on the right — the top of the paper forms. */
export function Letterhead() {
  return (
    <div className="flex items-start justify-between gap-4 text-[9.5pt] leading-snug">
      <div>
        <p>มูลนิธิสถาบันวิจัยและพัฒนาองค์กรภาครัฐ</p>
        <p>1193 อาคารเอ็กซิม ชั้น 17 ถนนพหลโยธิน แขวงพญาไท เขตพญาไท กทม. 10400</p>
        <p>โทร : 0 2714 5555 โทรสาร : 0 2619 5960</p>
      </div>
      <Image src="/logo/LOGO_IRDP_TH3000.jpg" alt="IRDP" width={150} height={67} className="h-[18mm] w-auto shrink-0 object-contain" priority />
    </div>
  );
}

/** The grey title band under the letterhead. */
export function FormTitle({ children }: { children: ReactNode }) {
  return <p className="my-3 bg-gray-100 py-1.5 text-center text-[11pt]">{children}</p>;
}

/** The screen-only toolbar above every printable form. */
export const PRINT_PAGE_CSS =
  "@page { size: A4 portrait; margin: 14mm; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } @media print { .no-print { display: none !important; } }";
