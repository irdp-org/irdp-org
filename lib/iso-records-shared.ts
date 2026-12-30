// "แบบฟอร์มและบันทึก": rules → folder shape, file names, retention. Pure — used by server and browser.

export type RecordShape =
  | "year" //         <folder>/<พ.ศ.>
  | "flat" //         straight into the folder (running registers)
  | "current" //      <folder>/ฉบับปัจจุบัน
  | "project" //      <folder>/<พ.ศ.>/<รหัสโครงการ ชื่อย่อ>
  | "product" //      <folder>/<รหัสผลิตภัณฑ์ ชื่อย่อ>
  | "employee" //     <folder>/พนักงานปัจจุบัน/<รหัสพนักงาน>
  | "car" //          <folder>/<พ.ศ.>/CAR-ปปปป-ลลล เรื่อง
  | "audit_round" //  <folder>/<พ.ศ.>/<ปปปป-ดด>_ตรวจครั้งที่n
  | "review_round" // <folder>/<พ.ศ.>/<ปปปป-ดด>_ประชุมทบทวนครั้งที่n
  | "dept_work"; //   <ไดรฟ์ฝ่าย>/<งาน>/[<พ.ศ.>/]<โครงการ>

export type RecordRule = {
  key: string;
  formCode: string | null;
  pmCode: string;
  title: string;
  method: "upload" | "register" | "system";
  /** Shared Drive name; "" when it depends on a department. */
  drive: string;
  folder: string[];
  shape: RecordShape;
  byDepartment: boolean;
  carNumber: "issue" | "existing" | null;
  confidential: boolean;
  retention: { text: string; months: number | null; from: "doc_date" | "event" | "forever" | "manual"; event?: string };
  systemHref: string | null;
};

export type RawRule = {
  key: string;
  form_code: string | null;
  pm_code: string;
  title: string;
  method: string;
  storage: { drive: string; folder: string[]; group_by: string };
  confidential: boolean;
  retention: { text: string; months: number | null; from: string; event?: string };
};

export const DEPARTMENT_DRIVES: Record<string, string> = {
  ธุรการ: "IRDP 07 ธุรการ",
  ประเมินผล: "IRDP 04 ประเมินผล",
  ฝึกอบรม: "IRDP 05 ฝึกอบรม",
  วิจัยและพัฒนา: "IRDP 06 วิจัย",
  ผู้บริหาร: "IRDP 03 ผู้บริหาร",
  สำนักกรรมการผู้จัดการ: "IRDP 03 ผู้บริหาร",
};

/** Work folders of each department drive (template v1.0), for records filed "with the project". */
export const WORK_FOLDERS: Record<string, string[]> = {
  "IRDP 03 ผู้บริหาร": ["01 คำสั่ง-ประกาศ", "02 ประชุมคณะกรรมการมูลนิธิ", "03 ประชุมผู้บริหาร"],
  "IRDP 04 ประเมินผล": ["01 ประเมินผลรัฐวิสาหกิจ"],
  "IRDP 05 ฝึกอบรม": ["01 งานขาย-เสนองาน", "02 อบรมสาธารณะ", "03 อบรมภายใน-ที่ปรึกษา", "04 พัฒนาผลิตภัณฑ์"],
  "IRDP 06 วิจัย": ["01 งานขาย-เสนองาน", "02 โครงการวิจัย", "03 อบรมภายใน-ที่ปรึกษา"],
  "IRDP 07 ธุรการ": ["01 จัดซื้อจัดจ้าง", "02 อาคารและความปลอดภัย", "03 สารสนเทศ IT", "04 สารบรรณ"],
};

const FLAT = [
  "IRDP 01 เอกสาร QMS/04 เอกสารสนับสนุน SD",
  "IRDP 09 การเงิน (จำกัด)/01 ทะเบียนการเงิน (ไฟล์ทำงาน)",
  "IRDP 10 DCC (จำกัด)/03 ทะเบียน DCC",
  "IRDP 11 IT-DPO (จำกัด)/03 ระบบที่มีข้อมูลส่วนบุคคล",
];
const SPECIAL: Record<string, RecordShape> = {
  "IRDP 08 บุคคล (จำกัด)/02 ใบบรรยายลักษณะงาน JD": "current",
  "IRDP 08 บุคคล (จำกัด)/03 แฟ้มประวัติพนักงาน": "employee",
  "IRDP 05 ฝึกอบรม/04 พัฒนาผลิตภัณฑ์": "product",
};

const SYSTEM_HREF: Record<string, string> = {
  "FM-DCC-01-01": "/document-numbers",
  "FM-DCC-01-02": "/qms/dar",
  "FM-DCC-01-03": "/qms/dar",
  "FM-DCC-01-04": "/qms",
  "FM-IT-01-01": "/tasks",
  "FM-IT-01-03": "/assets",
  "FM-IT-01-04": "/assets",
  "FM-ADM-01-17": "/stock/requisition",
  "FM-ADM-01-18": "/stock",
};

/** The register's storage cells carry remarks ("… + สำเนาเผยแพร่ใน …", "(ต้นฉบับกระดาษ…)") — drop them. */
export function cleanFolderPath(folder: string[]): string[] {
  const out: string[] = [];
  for (const raw of folder) {
    const plus = raw.indexOf(" + ");
    const seg = (plus >= 0 ? raw.slice(0, plus) : raw).replace(/\s*\((ต้นฉบับ|ฉบับสแกน).*$/, "").trim();
    if (seg) out.push(seg);
    if (plus >= 0) break;
  }
  return out;
}

export function buildRule(r: RawRule): RecordRule {
  const byDepartment = r.storage.drive.startsWith("@");
  const drive = byDepartment ? "" : r.storage.drive;
  let folder = cleanFolderPath(r.storage.folder);
  const path = [drive, ...folder].join("/");
  const group = r.storage.group_by;

  let shape: RecordShape = "year";
  let carNumber: RecordRule["carNumber"] = null;
  if (byDepartment && folder.some((f) => f.startsWith("โฟลเดอร์"))) {
    shape = "dept_work";
    folder = [];
  } else if (r.form_code === "FM-QMS-09-01" || r.form_code === "FM-QMS-09-03") {
    shape = "car";
    carNumber = r.form_code === "FM-QMS-09-01" ? "issue" : "existing";
  } else if (SPECIAL[path]) shape = SPECIAL[path];
  else if (FLAT.includes(path) || group === "continuous") shape = "flat";
  else if (group === "project" || group === "audit_round" || group === "review_round") shape = group;

  return {
    key: r.key,
    formCode: r.form_code,
    pmCode: r.pm_code,
    title: r.title,
    method: r.method as RecordRule["method"],
    drive,
    folder,
    shape,
    byDepartment,
    carNumber,
    confidential: r.confidential,
    retention: { text: r.retention.text, months: r.retention.months, from: r.retention.from as RecordRule["retention"]["from"], event: r.retention.event },
    systemHref: r.form_code ? (SYSTEM_HREF[r.form_code] ?? null) : null,
  };
}

/** "FM-HR-02-02(ข)" is a variant of FM-HR-02-02 and is filed by the same rule. */
export const baseFormCode = (code: string) => code.replace(/\s*\(.*\)\s*$/, "").trim();

export const isIsoDate = (s: string) => /^(20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) && !Number.isNaN(Date.parse(s));
export const beYear = (isoDate: string) => Number(isoDate.slice(0, 4)) + 543;
/** 2027-01-15 → 2570-01-15 */
export const beStamp = (isoDate: string) => `${beYear(isoDate)}${isoDate.slice(4, 10)}`;

export const CAR_NO = /^CAR-(25\d\d)-(\d{3})$/;

/** One file/folder name segment: no forbidden characters, trimmed to `max`. */
export function cleanSegment(s: string, max = 60): string {
  return s.replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}
const hyphenated = (s: string, max: number) => cleanSegment(s, max).replace(/ /g, "-");

/** Template rule A: ปปปป-ดด-วว_รหัส[_เลข CAR]_เรื่อง (registers: ทะเบียน_รหัส_ปี). Without extension. */
export function recordFileBase(rule: RecordRule, i: { docDate: string; subject: string; refNo?: string | null }): string {
  if (rule.method === "register" && rule.formCode && rule.title.startsWith("ทะเบียน")) {
    const span = rule.retention.from === "forever" && rule.shape === "flat" ? "ต่อเนื่อง" : String(beYear(i.docDate));
    return `ทะเบียน_${rule.formCode}_${span}_ณ-${beStamp(i.docDate)}`;
  }
  const code = rule.formCode ?? hyphenated(rule.title, 30);
  return [beStamp(i.docDate), code, i.refNo ?? "", hyphenated(i.subject, 40)].filter(Boolean).join("_");
}

/** Adds "_2", "_3" … and keeps the original extension. */
export function recordFileName(base: string, original: string, index: number): string {
  const ext = original.match(/\.[A-Za-z0-9]{1,8}$/)?.[0].toLowerCase() ?? "";
  return `${base}${index > 1 ? `_${index}` : ""}${ext}`;
}

/** Date the record may go to "99 รอทำลาย". null = forever, or waiting for an event. */
export function retentionDue(rule: RecordRule, docDate: string): string | null {
  const { from, months } = rule.retention;
  if (from !== "doc_date" || !months) return null;
  const [y, m, d] = docDate.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}
