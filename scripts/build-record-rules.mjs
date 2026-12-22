// Builds data/iso-records/record-rules.v1.json from the organisation's records register
// ("5 ทะเบียนบันทึกทั้งองค์กร.xlsx", sheets "ทะเบียนบันทึก" + "เพิ่ม v0.2 (QMS)") — one rule per record
// the PMs say must be kept: where it goes in the 12 Shared Drives, how long, who approves destruction,
// and how it reaches the archive (uploaded by staff / produced by a system module / a running register).
//
// Input is a TSV export of the workbook (Excel can't be read without an extra dependency):
//   node scripts/build-record-rules.mjs <register.tsv>
// The TSV has one "=== SHEET: <name> rows=.. cols=.." line before each sheet's rows, tab-separated.
//
// Rules exist for EVERY record, including those of PMs not yet published: whether a form can be
// submitted is decided at runtime from qms_documents (form/PM status active), so nothing has to be
// re-imported when a PM is published, revised or cancelled — see docs/iso-records-plan.md §4.
import fs from "node:fs";

const src = process.argv[2];
if (!src) {
  console.error("usage: node scripts/build-record-rules.mjs <register.tsv>");
  process.exit(1);
}

// ── read the two register sheets ─────────────────────────────────────────────
const rows = [];
let sheet = "";
for (const line of fs.readFileSync(src, "utf8").split(/\r?\n/)) {
  if (line.startsWith("=== SHEET:")) {
    sheet = line.slice(11).split(" rows=")[0];
    continue;
  }
  if (!line.trim() || !(sheet === "ทะเบียนบันทึก" || sheet.startsWith("เพิ่ม v0.2"))) continue;
  const c = line.split("\t");
  if (c[0].startsWith("เก็บที่")) continue; // header
  rows.push({ where: c[0], pm: c[1], pmStatus: c[2], code: c[3], title: c[4], blank: c[5], keep: c[6], destroy: c[7], approver: c[8], pdpa: c[9], pmWhere: c[10] });
}

// ── records a web-system module already produces (no upload — the archive links to the module) ──
const SYSTEM = {
  "FM-DCC-01-01": "document-numbers + documents/intake (ออกเลข / ลงรับเอกสาร)",
  "FM-DCC-01-02": "qms/dar (DAR)",
  "FM-DCC-01-03": "qms/dar (ทะเบียน DAR)",
  "FM-DCC-01-04": "qms (ทะเบียนเอกสารคุณภาพ)",
  "FM-IT-01-01": "tasks (แจ้งซ่อม IT)",
  "FM-IT-01-03": "assets (ทะเบียนทรัพย์สิน)",
  "FM-IT-01-04": "assets + /print/asset (ใบส่งมอบ-รับคืน)",
  "FM-ADM-01-17": "stock/requisition (ใบเบิกวัสดุ)",
  "FM-ADM-01-18": "stock (ทะเบียนคุมวัสดุ)",
};
// Planned modules: uploads for now, switch to "system" when the module ships.
const SYSTEM_LATER = { "FM-QMS-09-01": "CAR", "FM-QMS-09-02": "CAR" };
// Registers kept as ONE file across years (template rule B2) → "00 ทะเบียนต่อเนื่อง".
const CONTINUOUS = new Set(["FM-QMS-07-01", "FM-QMS-07-07", "FM-QMS-09-02"]);
// Records grouped by an event folder instead of a year folder (template rule B3).
const GROUP_BY = { "FM-QMS-09-01": "car", "FM-QMS-07-02": "audit_round", "FM-QMS-07-03": "audit_round", "FM-QMS-07-04": "audit_round",
  "FM-QMS-07-05": "audit_round", "FM-QMS-07-06": "audit_round", "FM-QMS-07-08": "audit_round", "FM-QMS-08-02": "review_round",
  "FM-QMS-08-03": "review_round", "FM-QMS-08-04": "review_round", "FM-QMS-08-05": "review_round" };

// How a record gets its number (ref_no). Sources: PM-QMS-09 ข้อ 4.3 (CAR-ปปปป-ลลล), PM-DCC-01 ข้อ 1.1
// (outgoing letters follow the announcement on letter numbers — issued in the web's ออกเลขเอกสาร),
// PM-FIN-01 (Project ID from FM-FIN-01-19 per SD-PLAN-02), folder template v1.0 rule B3 (audit / review rounds).
//   auto       → the system issues the next number per Buddhist year when the record is filed
//   round      → the system opens the next round folder of the year (ครั้งที่ n)
//   project_id → the person picks/enters the Project ID (format per SD-PLAN-02 — file not available yet)
//   system     → numbered inside its own module
//   free       → optional reference typed by the person (PO, PR, เลขที่สัญญา …)
const NUMBERING = {
  "FM-QMS-09-01": { kind: "auto", pattern: "CAR-{ปปปป}-{ลลล}", counter: "CAR", reset: "year_be", source: "PM-QMS-09 ข้อ 4.3" },
  "FM-DCC-01-02": { kind: "system", pattern: "DAR-{ปปปป}-{ลลลล}", source: "ระบบ DAR" },
  "FM-DCC-01-01": { kind: "system", pattern: "ตามประกาศ เรื่อง การกำหนดเลขที่หนังสือออกและการใช้อักษรย่อ (เมนูออกเลขเอกสาร)", source: "PM-DCC-01 ข้อ 1.1" },
};
function numbering(code, groupBy) {
  if (code && NUMBERING[code]) return NUMBERING[code];
  if (groupBy === "audit_round") return { kind: "round", pattern: "{ปปปป}-{ดด}_ตรวจครั้งที่{n}", source: "เทมเพลต v1.0 B3" };
  if (groupBy === "review_round") return { kind: "round", pattern: "{ปปปป}-{ดด}_ประชุมทบทวนครั้งที่{n}", source: "เทมเพลต v1.0 B3" };
  if (groupBy === "car") return NUMBERING["FM-QMS-09-01"];
  if (groupBy === "project") return { kind: "project_id", pattern: null, source: "PM-FIN-01 / SD-PLAN-02 (ยังไม่มีไฟล์)" };
  return { kind: "free", pattern: null, source: null };
}

const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const normCode = (s) => {
  const t = clean(s).replace(/^\((.*)\)$/, "$1");
  return /^(FM|SD)-[A-Z]+-\d{2}(-\d{2})?$/.test(t) ? t : null; // composite cells ("A / B") and placeholders stay null
};

/** Retention text → computable rule. from: doc_date | event | forever | manual (until something happens). */
function retention(text) {
  const t = clean(text);
  const flagged = t.includes("*"); // marked in the register as still to be checked against law/DPO
  const plain = t.replace(/[*²]/g, "").trim();
  if (/^ตลอดไป$|ตลอดอายุงาน/.test(plain)) return { text: t, months: null, from: "forever", flagged };
  const n = plain.match(/(\d+)\s*(ปี|เดือน)/);
  const months = n ? Number(n[1]) * (n[2] === "ปี" ? 12 : 1) : null;
  const eventWords = /(หลัง|นับแต่|นับจาก|\+|พ้นสภาพ|สิ้นสุด|ได้อัตรากำลัง|ปิด|ส่งมอบ|ตรวจรับ|ยกเลิก|เพิกถอน|ฉบับใหม่|การอนุมัติ)/;
  if (months != null && !eventWords.test(plain)) return { text: t, months, from: "doc_date", flagged };
  if (months != null) {
    const event = clean(plain.replace(/(ไม่น้อยกว่า\s*)?\d+\s*(ปี|เดือน)/, "").replace(/^\+|\+$/g, "").replace(/^(หลัง|นับแต่|นับจาก)\s*/, ""));
    return { text: t, months, from: "event", event: event || plain, flagged };
  }
  return { text: t, months: null, from: "manual", flagged }; // จนกว่า…, ฉบับปัจจุบัน, ตาม PM-FIN-01, ตาม PDPA …
}

/** "IRDP 08 บุคคล (จำกัด) > 03 แฟ้มประวัติพนักงาน" → drive + folder path; department-owned drives stay symbolic. */
function storage(where) {
  const first = clean(where.split("|")[0]); // a few rows list two drives (ฝึกอบรม | วิจัย) — keep the first, note the rest
  const parts = first.split(">").map(clean).filter(Boolean);
  const drive = parts[0] ?? "";
  if (/^ไดรฟ์ฝ่าย|^ไดรฟ์ของฝ่าย/.test(drive)) {
    return { drive: drive.includes("โครงการ") || drive.includes("งาน") ? "@owner_department" : "@requester_department", folder: parts.slice(1), alternatives: where.includes("|") ? clean(where) : null };
  }
  return { drive, folder: parts.slice(1), alternatives: where.includes("|") ? clean(where) : null };
}

const seenKeys = new Map();
const rules = rows.map((r) => {
  const code = normCode(r.code);
  const isRegister = /^ทะเบียน/.test(clean(r.title)) || /Excel/.test(r.blank);
  const method = code && SYSTEM[code] ? "system" : isRegister ? "register" : "upload";
  // Stable key: the form code, or PM + running number for records without a form (reports, minutes…)
  let key = code ?? `${r.pm}#R`;
  const n = (seenKeys.get(key) ?? 0) + 1;
  seenKeys.set(key, n);
  if (!code || n > 1) key = `${code ?? r.pm}#${String(n).padStart(2, "0")}`;
  const st = storage(r.where);
  const groupBy = code && CONTINUOUS.has(code) ? "continuous" : code && GROUP_BY[code] ? GROUP_BY[code] : /โครงการ/.test(r.where) ? "project" : "year";
  return {
    key,
    form_code: code,
    form_code_raw: clean(r.code) === "-" ? null : clean(r.code) || null,
    pm_code: clean(r.pm),
    pm_status_in_register: clean(r.pmStatus),
    title: clean(r.title).replace(/^-\s*/, ""),
    method,
    system_module: code ? SYSTEM[code] ?? null : null,
    system_module_planned: code ? SYSTEM_LATER[code] ?? null : null,
    storage: { ...st, group_by: groupBy },
    numbering: numbering(code, groupBy),
    confidential: /\(จำกัด\)/.test(st.drive),
    retention: retention(r.keep),
    destruction: { method: clean(r.destroy), approver: clean(r.approver) },
    personal_data: clean(r.pdpa) || null,
    blank_form: clean(r.blank),
    storage_text_in_pm: clean(r.pmWhere),
  };
});

const out = {
  version: 1,
  source: "5 ทะเบียนบันทึกทั้งองค์กร.xlsx (ทะเบียนบันทึก + เพิ่ม v0.2 (QMS)), เทมเพลตโฟลเดอร์ IRDP v1.0 2569-12-21",
  generated_at: new Date().toISOString().slice(0, 10),
  counts: {
    rules: rules.length,
    with_form_code: rules.filter((r) => r.form_code).length,
    by_method: Object.fromEntries(["upload", "register", "system"].map((m) => [m, rules.filter((r) => r.method === m).length])),
    confidential: rules.filter((r) => r.confidential).length,
    retention_from: Object.fromEntries(["doc_date", "event", "forever", "manual"].map((f) => [f, rules.filter((r) => r.retention.from === f).length])),
    numbering: Object.fromEntries(["auto", "round", "project_id", "system", "free"].map((k) => [k, rules.filter((r) => r.numbering.kind === k).length])),
  },
  rules,
};
fs.mkdirSync("data/iso-records", { recursive: true });
fs.writeFileSync("data/iso-records/record-rules.v1.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out.counts, null, 2));
