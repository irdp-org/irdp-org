// "บันทึกฟอร์ม": rules → folder shape, file names, retention. Pure — used by server and browser.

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
  /** The published form it belongs to; differs from formCode for a variant such as "(ข)". */
  docCode: string | null;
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
  /** Taken off the list by the DCC. */
  hidden?: boolean;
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

/** One form number published as two forms with different homes. */
const VARIANT_DOC: Record<string, string> = { "FM-HR-02-02#02": "FM-HR-02-02(ข)" };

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
    docCode: VARIANT_DOC[r.key] ?? r.form_code,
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

/** "FM-HR-02-02(ข)" → "FM-HR-02-02": a variant without its own rule is filed by the base form's. */
export const baseFormCode = (code: string) => code.replace(/\s*\(.*\)\s*$/, "").trim();

export const pmFromCode = (code: string) => `PM-${baseFormCode(code).split("-").slice(1, 3).join("-")}`;

/** A row of qms_record_rules: what the DCC set on the web. */
export type RuleSetting = {
  rule_key: string;
  /** null for a record a PM asks for that has no form. */
  doc_code: string | null;
  title: string;
  pm_code: string | null;
  hidden: boolean;
  by_department: boolean;
  drive: string;
  folder: string[];
  shape: RecordShape;
  confidential: boolean;
  keep: "doc_date" | "forever" | "manual";
  keep_months: number | null;
  keep_text: string;
};

/** Folder layouts that need their own template folders: the DCC can't move these from the web. */
export const LOCKED_SHAPES: RecordShape[] = ["current", "product", "employee", "car", "audit_round", "review_round"];

/** The web setting over the rule from the JSON file, or a rule of its own for a new form or record. */
export function applySetting(base: RecordRule | undefined, s: RuleSetting): RecordRule {
  return {
    key: s.rule_key,
    formCode: base ? base.formCode : s.doc_code ? baseFormCode(s.doc_code) : null,
    docCode: s.doc_code,
    pmCode: s.pm_code || base?.pmCode || pmFromCode(s.doc_code ?? ""),
    // A form keeps the file's title; a record without a form can be renamed.
    title: s.doc_code ? (base?.title ?? s.title) : s.title,
    method: base?.method ?? "upload",
    drive: s.by_department ? "" : s.drive,
    folder: s.folder,
    shape: s.shape,
    byDepartment: s.by_department,
    carNumber: base?.carNumber ?? null,
    confidential: s.confidential,
    retention: { text: s.keep_text, months: s.keep_months, from: s.keep },
    systemHref: base?.systemHref ?? null,
    hidden: !!s.hidden,
  };
}

/** A rule as a settings row, so it can be hidden without changing anything else. */
export function toSetting(r: RecordRule): Omit<RuleSetting, "hidden"> {
  const byDate = r.retention.from === "doc_date" && !!r.retention.months;
  return {
    rule_key: r.key,
    doc_code: r.docCode,
    title: r.title,
    pm_code: r.pmCode,
    by_department: r.byDepartment,
    drive: r.drive,
    folder: r.folder,
    shape: r.shape,
    confidential: r.confidential,
    keep: byDate ? "doc_date" : r.retention.from === "forever" ? "forever" : "manual",
    keep_months: byDate ? r.retention.months : null,
    keep_text: r.retention.text,
  };
}

const SHAPE_PATH: Partial<Record<RecordShape, string>> = {
  year: "ปี พ.ศ.",
  project: "ปี พ.ศ. / โครงการ",
  product: "ผลิตภัณฑ์",
  employee: "รายพนักงาน",
  current: "ฉบับปัจจุบัน",
  car: "ปี พ.ศ. / เลข CAR",
  audit_round: "ปี พ.ศ. / รอบตรวจ",
  review_round: "ปี พ.ศ. / รอบประชุม",
};

/** Where a rule files things, in words. */
export function ruleLocationText(r: RecordRule): string {
  if (r.shape === "dept_work") return "ไดรฟ์ฝ่ายผู้ส่ง / งาน / โครงการ";
  return [r.byDepartment ? "ไดรฟ์ฝ่ายผู้ส่ง" : r.drive, ...r.folder, SHAPE_PATH[r.shape]].filter(Boolean).join(" / ");
}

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
