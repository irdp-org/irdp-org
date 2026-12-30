import "server-only";
import rulesFile from "@/data/iso-records/record-rules.v1.json";
import { driveClient } from "@/lib/google-sa";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEPARTMENT_DRIVES, WORK_FOLDERS, applySetting, baseFormCode, beYear, buildRule, cleanSegment, type RawRule, type RecordRule, type RuleSetting } from "@/lib/iso-records-shared";

/** The 12 ISO Shared Drives (template v1.0). The system account is Content manager on each. */
const ISO_DRIVE_IDS: Record<string, string> = {
  "IRDP 01 เอกสาร QMS": "0AJH-YYa2wMF9Uk9PVA",
  "IRDP 02 งานระบบ ISO": "0AJjpgU8W6o95Uk9PVA",
  "IRDP 03 ผู้บริหาร": "0ABJiZJ5G_KmVUk9PVA",
  "IRDP 04 ประเมินผล": "0AL2hooZiheZ2Uk9PVA",
  "IRDP 05 ฝึกอบรม": "0AEGpDbuIceXxUk9PVA",
  "IRDP 06 วิจัย": "0AGQPLXyM8VlvUk9PVA",
  "IRDP 07 ธุรการ": "0ALTw9IYH2OFDUk9PVA",
  "IRDP 08 บุคคล (จำกัด)": "0ACLn5WGbOvVnUk9PVA",
  "IRDP 09 การเงิน (จำกัด)": "0AEMfGeOeR4xlUk9PVA",
  "IRDP 10 DCC (จำกัด)": "0AFM3r-bizSP6Uk9PVA",
  "IRDP 11 IT-DPO (จำกัด)": "0ANn6DELJJfS8Uk9PVA",
  "IRDP 12 ตรวจติดตามและ CAR (จำกัด)": "0AFFYABMfJZ71Uk9PVA",
};

export const ISO_DRIVE_NAMES = Object.keys(ISO_DRIVE_IDS);
export const ISO_DRIVES = Object.entries(ISO_DRIVE_IDS).map(([name, id]) => ({ id, name }));
export const RECORD_RULES: RecordRule[] = (rulesFile.rules as RawRule[]).map(buildRule);

export async function ruleSettings(): Promise<RuleSetting[]> {
  const { data, error } = await createAdminClient().from("qms_record_rules").select("*");
  // Before SQL 0082 is run the table is missing and the file rules apply. Any other failure
  // must stop here: falling back would file records in the place the DCC moved them from.
  if (error && error.code !== "PGRST205" && error.code !== "42P01") throw new Error(`qms_record_rules: ${error.message}`);
  return data ?? [];
}

/** The rules in force: the JSON file, overridden or extended by what the DCC set on the web. */
export async function recordRules(): Promise<RecordRule[]> {
  const settings = await ruleSettings();
  const byKey = new Map(settings.map((s) => [s.rule_key, s]));
  const inFile = new Set(RECORD_RULES.map((r) => r.key));
  return [
    ...RECORD_RULES.map((r) => (byKey.has(r.key) ? applySetting(r, byKey.get(r.key)!) : r)),
    ...settings.filter((s) => !inFile.has(s.rule_key)).map((s) => applySetting(undefined, s)),
  ];
}
export const findRule = async (key: string) => (await recordRules()).find((r) => r.key === key) ?? null;

/** A form's own rule, else (for a variant such as "(ข)") the base form's. */
export function ruleForDoc(rules: RecordRule[]) {
  const byDoc = new Map(rules.filter((r) => r.docCode).map((r) => [r.docCode!, r]));
  return (docCode: string) => byDoc.get(docCode) ?? byDoc.get(baseFormCode(docCode));
}

export type PublishedDoc = { id: string; version: string };

/** Published documents by code; a variant like "FM-HR-02-02(ข)" also answers for its base code if that isn't published. */
export async function publishedDocs(): Promise<Map<string, PublishedDoc>> {
  const { data } = await createAdminClient().from("qms_documents").select("id, doc_code, version").eq("status", "active");
  const map = new Map<string, PublishedDoc>();
  for (const d of data ?? []) {
    const base = baseFormCode(d.doc_code);
    map.set(d.doc_code, { id: d.id, version: d.version });
    if (!map.has(base) || d.doc_code === base) map.set(base, { id: d.id, version: d.version });
  }
  return map;
}

/** Records open for submission only while their form (or, without a form, their PM) is published. */
export const isRuleOpen = (rule: RecordRule, published: Map<string, PublishedDoc>) =>
  rule.method !== "system" && !rule.hidden && published.has(rule.docCode ?? rule.pmCode);

// ── Drive folders ───────────────────────────────────────────────────────────
const FOLDER_MIME = "application/vnd.google-apps.folder";
type Folder = { id: string; name: string };

async function childFolders(parentId: string): Promise<Folder[]> {
  const { data } = await driveClient().files.list({
    q: `'${parentId}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`,
    fields: "files(id, name)",
    pageSize: 1000,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  return (data.files ?? []) as Folder[];
}

async function createFolder(name: string, parentId: string): Promise<Folder> {
  const { data } = await driveClient().files.create({
    requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
    fields: "id, name",
    supportsAllDrives: true,
  });
  return data as Folder;
}

type Cursor = { id: string; path: string[] };
const enter = (c: Cursor, f: Folder): Cursor => ({ id: f.id, path: [...c.path, f.name] });

/** A folder the template already has. Never created here: a missing one means the drive changed. */
async function templateFolder(c: Cursor, name: string): Promise<Cursor> {
  const found = (await childFolders(c.id)).find((f) => f.name === name);
  if (!found) throw new FolderError(`ไม่พบโฟลเดอร์ "${name}" ใน ${c.path.join(" / ")} — แจ้ง DCC ตรวจโครงโฟลเดอร์`);
  return enter(c, found);
}

async function ensureFolder(c: Cursor, name: string, match: (existing: string) => boolean = (n) => n === name): Promise<Cursor> {
  const found = (await childFolders(c.id)).find((f) => match(f.name));
  return enter(c, found ?? (await createFolder(name, c.id)));
}

/** Some work folders are split by year and some aren't: follow what the folder already does. */
async function yearIfUsed(c: Cursor, year: number): Promise<Cursor> {
  const kids = await childFolders(c.id);
  const own = kids.find((f) => f.name === String(year));
  if (own) return enter(c, own);
  return kids.some((f) => /^25\d\d$/.test(f.name)) ? enter(c, await createFolder(String(year), c.id)) : c;
}

export class FolderError extends Error {}

export type FolderInput = {
  rule: RecordRule;
  docDate: string;
  subject: string;
  departmentName?: string | null;
  workFolder?: string | null;
  project?: string | null;
  roundNo?: number | null;
  carNo?: string | null;
  employeeCode?: string | null;
};

function driveNameFor(rule: RecordRule, departmentName?: string | null): string {
  if (!rule.byDepartment) return rule.drive;
  const drive = departmentName ? DEPARTMENT_DRIVES[departmentName] : undefined;
  if (!drive) throw new FolderError("เลือกฝ่ายเจ้าของเรื่องก่อน");
  return drive;
}

async function templateCursor(rule: RecordRule, i: { departmentName?: string | null; workFolder?: string | null }): Promise<Cursor> {
  const drive = driveNameFor(rule, i.departmentName);
  const id = ISO_DRIVE_IDS[drive];
  if (!id) throw new FolderError(`ไม่รู้จักไดรฟ์ "${drive}"`);
  let segments = rule.folder;
  if (rule.shape === "dept_work") {
    if (!i.workFolder || !WORK_FOLDERS[drive]?.includes(i.workFolder)) throw new FolderError("เลือกงานของฝ่ายก่อน");
    segments = [i.workFolder];
  }
  let c: Cursor = { id, path: [drive] };
  for (const s of segments) c = await templateFolder(c, s);
  return c;
}

/** Every department drive, once. */
const DEPT_DRIVE_NAMES = [...new Set(Object.values(DEPARTMENT_DRIVES))];
// Year folders and the template's "read me" / "to sign" / "to destroy" folders are not places to file.
const isTemplateFolder = (name: string) => !/^(25\d\d|00 อ่านก่อน|88 .*|99 .*)$/.test(name);

/** Template folders under a path, for the DCC's folder picker. */
export async function templateSubfolders(drive: string, path: string[]): Promise<string[]> {
  const id = ISO_DRIVE_IDS[drive];
  if (!id) throw new FolderError(`ไม่รู้จักไดรฟ์ "${drive}"`);
  let c: Cursor = { id, path: [drive] };
  for (const s of path) c = await templateFolder(c, s);
  return (await childFolders(c.id))
    .map((f) => f.name)
    .filter(isTemplateFolder)
    .sort((a, b) => a.localeCompare(b, "th"));
}

/** Folder names every department drive has, so a record can go to the sender's department. */
export async function commonDepartmentFolders(): Promise<string[]> {
  const lists = await Promise.all(DEPT_DRIVE_NAMES.map((d) => templateSubfolders(d, [])));
  return lists.reduce((common, list) => common.filter((n) => list.includes(n)));
}

/** Throws FolderError unless every folder a rule points at exists. */
export async function assertRuleFolders(r: { byDepartment: boolean; drive: string; folder: string[] }): Promise<void> {
  for (const drive of r.byDepartment ? DEPT_DRIVE_NAMES : [r.drive]) {
    const id = ISO_DRIVE_IDS[drive];
    if (!id) throw new FolderError(`ไม่รู้จักไดรฟ์ "${drive}"`);
    let c: Cursor = { id, path: [drive] };
    for (const s of r.folder) c = await templateFolder(c, s);
  }
}

/**
 * Finds (creating only year / project / round / CAR / employee folders) where a record goes.
 * `issueCarNo` is called once the template path is known to exist, so no number is wasted.
 */
export async function resolveRecordFolder(i: FolderInput, issueCarNo: (yearBe: number) => Promise<string>): Promise<{ folderId: string; folderPath: string; carNo: string | null }> {
  const { rule, docDate } = i;
  let c = await templateCursor(rule, i);
  let carNo: string | null = null;
  const year = beYear(docDate);
  const month = docDate.slice(5, 7);

  const projectName = () => {
    const name = cleanSegment(i.project ?? "", 60);
    if (!name) throw new FolderError("กรอกชื่อโครงการ/งานก่อน");
    return name;
  };

  switch (rule.shape) {
    case "flat":
      break;
    case "current":
      c = await templateFolder(c, "ฉบับปัจจุบัน");
      break;
    case "year":
      c = await ensureFolder(c, String(year));
      break;
    case "project": {
      const name = projectName();
      c = await ensureFolder(await ensureFolder(c, String(year)), name);
      break;
    }
    case "product":
      c = await ensureFolder(c, projectName());
      break;
    case "dept_work": {
      const name = projectName();
      c = await ensureFolder(await yearIfUsed(c, year), name);
      break;
    }
    case "employee": {
      const code = cleanSegment((i.employeeCode ?? "").replace(/\//g, "-"), 30);
      if (!code) throw new FolderError("พนักงานคนนี้ยังไม่มีรหัสพนักงาน — ให้ HR เติมรหัสก่อน");
      c = await ensureFolder(await templateFolder(c, "พนักงานปัจจุบัน"), code);
      break;
    }
    case "audit_round":
    case "review_round": {
      const n = i.roundNo ?? 0;
      if (!Number.isInteger(n) || n < 1 || n > 30) throw new FolderError("กรอกครั้งที่ (1–30)");
      const suffix = `_${rule.shape === "audit_round" ? "ตรวจ" : "ประชุมทบทวน"}ครั้งที่${n}`;
      c = await ensureFolder(await ensureFolder(c, String(year)), `${year}-${month}${suffix}`, (name) => name.endsWith(suffix));
      break;
    }
    case "car": {
      carNo = i.carNo?.trim().toUpperCase() || null;
      if (!carNo) {
        if (rule.carNumber !== "issue") throw new FolderError("กรอกเลข CAR ที่แบบวิเคราะห์นี้อ้างถึง");
        carNo = await issueCarNo(year);
      }
      const carYear = carNo.match(/^CAR-(25\d\d)-\d{3}$/)?.[1];
      if (!carYear) throw new FolderError("เลข CAR ต้องเป็นรูปแบบ CAR-2570-001");
      const number = carNo;
      c = await ensureFolder(await ensureFolder(c, carYear), `${number} ${cleanSegment(i.subject, 40)}`, (name) => name === number || name.startsWith(`${number} `));
      break;
    }
  }
  return { folderId: c.id, folderPath: c.path.join(" / "), carNo };
}

/** Existing project folders, offered as suggestions so one project doesn't get two spellings. */
export async function projectSuggestions(rule: RecordRule, i: { docDate: string; departmentName?: string | null; workFolder?: string | null }): Promise<string[]> {
  if (rule.shape !== "project" && rule.shape !== "product" && rule.shape !== "dept_work") return [];
  let c = await templateCursor(rule, i);
  if (rule.shape !== "product") {
    const yearFolder = (await childFolders(c.id)).find((f) => f.name === String(beYear(i.docDate)));
    if (yearFolder) c = enter(c, yearFolder);
    else if (rule.shape === "project") return [];
  }
  return (await childFolders(c.id))
    .map((f) => f.name)
    .filter((n) => !/^(25\d\d|\d\d .*)$/.test(n))
    .sort((a, b) => a.localeCompare(b, "th"));
}

/** A cancelled record stays in its folder (ISO history); its files are renamed so nobody uses them. */
export async function markFileCancelled(driveFileId: string): Promise<void> {
  const drive = driveClient();
  const { data } = await drive.files.get({ fileId: driveFileId, fields: "name", supportsAllDrives: true });
  if (data.name && !data.name.startsWith("ยกเลิก_")) {
    await drive.files.update({ fileId: driveFileId, requestBody: { name: `ยกเลิก_${data.name}` }, supportsAllDrives: true });
  }
}

