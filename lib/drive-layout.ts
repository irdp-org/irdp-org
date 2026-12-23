import "server-only";
import { driveClient } from "./google-sa";
import { getOrCreateSubfolder, THAI_MONTHS } from "./google-drive";

/**
 * Folder layout of the web's own Drive ("IRDP ระบบเว็บ") — docs/file-storage-design.md §3.
 *
 *   00 รอผูกรายการ/                       uploaded, the form not saved yet (moved on save)
 *   01 พนักงาน/<ชื่อ สกุล (รหัส)>/<01 บันทึกเวลาทำงาน>/<2569>/<12-ธันวาคม>/
 *   02 งาน/<ฝ่าย>/<แผนงาน | งานทั่วไป>/<2569-12-23 ชื่องาน>/
 *   03 แจ้งซ่อม/IT/<2569>/<2569-12-23 เรื่อง (ผู้แจ้ง)>/
 *   04 ข่าวสาร-ประกาศ/<2569>/<2569-12-23 หัวข้อข่าว>/   posters, PDFs attached to an announcement
 *
 * Person and task folders are found by a Drive custom property (irdpEmployeeId / irdpTaskId),
 * not by name: renaming a person or a task renames the folder instead of starting a new one,
 * and nothing environment-specific (folder ids) has to be stored in the database.
 */
export const LAYOUT = {
  staging: "00 รอผูกรายการ",
  people: "01 พนักงาน",
  tasks: "02 งาน",
  repairs: "03 แจ้งซ่อม",
  news: "04 ข่าวสาร-ประกาศ",
} as const;

export const PERSON_SUB = {
  worklog: "01 บันทึกเวลาทำงาน",
  checkin: "02 เช็คอิน-นอกสถานที่",
  leave: "03 ลา",
  travel: "04 เบิกค่าเดินทาง",
  assets: "05 อุปกรณ์-ทรัพย์สิน",
  training: "06 อบรม-ใบประกาศ",
  signature: "07 ลายเซ็น-รูปโปรไฟล์",
} as const;
export type PersonSub = keyof typeof PERSON_SUB;

const FOLDER_MIME = "application/vnd.google-apps.folder";

/** "2026-12-23" → พ.ศ. parts used in folder and file names. */
export function beDateParts(isoDate: string): { year: string; month: string; stamp: string } {
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  const be = String(Number(y) + 543);
  return { year: be, month: THAI_MONTHS[Number(m) - 1] ?? m, stamp: `${be}-${m}-${d}` };
}

/** Make text safe as one Drive/Windows name segment (Drive for desktop shows these as folders). */
export function safeName(s: string, max = 80): string {
  const clean = s.replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  return (clean || "ไม่มีชื่อ").slice(0, max).trim();
}

/** `2569-12-23_บันทึกงาน_รูปหน้างาน.jpg` — the template's ปปปป-ดด-วว_ประเภท_เรื่อง rule. */
export function attachmentFileName(isoDate: string, typeLabel: string, original: string): string {
  return `${beDateParts(isoDate).stamp}_${typeLabel}_${safeName(original, 120)}`;
}

export function employeeFolderName(e: { full_name: string; employee_code: string | null }): string {
  const code = e.employee_code?.trim().replace(/[\\/]+/g, "-");
  return safeName(code ? `${e.full_name} (${code})` : e.full_name, 120);
}

const propertyFolderCache = new Map<string, string>();

/** Child folder of `parentId` tagged properties[key] = value; created with `name` if missing,
 * renamed to `name` if it drifted (e.g. the person's name changed). */
async function folderByProperty(parentId: string, key: string, value: string, name: string): Promise<string> {
  const cacheKey = `${parentId}|${key}=${value}|${name}`;
  const cached = propertyFolderCache.get(cacheKey);
  if (cached) return cached;

  const drive = driveClient();
  const { data } = await drive.files.list({
    q: `'${parentId}' in parents and mimeType='${FOLDER_MIME}' and trashed=false and properties has { key='${key}' and value='${value}' }`,
    fields: "files(id, name)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const found = data.files?.[0];
  let id: string;
  if (found?.id) {
    id = found.id;
    if (found.name !== name) {
      await drive.files.update({ fileId: id, requestBody: { name }, supportsAllDrives: true }).catch(() => {});
    }
  } else {
    const created = await drive.files.create({
      requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId], properties: { [key]: value } },
      fields: "id",
      supportsAllDrives: true,
    });
    id = created.data.id!;
  }
  propertyFolderCache.set(cacheKey, id);
  return id;
}

export function stagingFolder(): Promise<string> {
  return getOrCreateSubfolder(LAYOUT.staging);
}

type PersonRef = { id: string; full_name: string; employee_code: string | null };

/** 01 พนักงาน/<ชื่อ สกุล (รหัส)> */
export async function employeeFolder(emp: PersonRef): Promise<string> {
  const people = await getOrCreateSubfolder(LAYOUT.people);
  return folderByProperty(people, "irdpEmployeeId", emp.id, employeeFolderName(emp));
}

/** 01 พนักงาน/<คน>/<หมวด>/<พ.ศ.>[/<เดือน>] */
export async function employeeDatedFolder(emp: PersonRef, sub: PersonSub, isoDate: string, byMonth = true): Promise<string> {
  const { year, month } = beDateParts(isoDate);
  const base = await employeeFolder(emp);
  const subId = await getOrCreateSubfolder(PERSON_SUB[sub], base);
  const yearId = await getOrCreateSubfolder(year, subId);
  return byMonth ? getOrCreateSubfolder(month, yearId) : yearId;
}

/** One folder per task (02 งาน/…) or per IT request (03 แจ้งซ่อม/IT/…). */
export async function taskFolder(
  task: { id: string; kind: string; title: string; plan_name: string | null; created_at: string },
  ctx: { deptName: string | null; requesterName: string | null; createdDate: string }
): Promise<string> {
  const { year, stamp } = beDateParts(ctx.createdDate);
  if (task.kind === "it_request") {
    const root = await getOrCreateSubfolder(LAYOUT.repairs);
    const it = await getOrCreateSubfolder("IT", root);
    const y = await getOrCreateSubfolder(year, it);
    const who = ctx.requesterName ? ` (${ctx.requesterName})` : "";
    return folderByProperty(y, "irdpTaskId", task.id, safeName(`${stamp} ${safeName(task.title, 60)}${who}`, 120));
  }
  const root = await getOrCreateSubfolder(LAYOUT.tasks);
  const dept = await getOrCreateSubfolder(safeName(ctx.deptName ?? "ไม่ระบุฝ่าย"), root);
  const plan = await getOrCreateSubfolder(safeName(task.plan_name || "งานทั่วไป"), dept);
  return folderByProperty(plan, "irdpTaskId", task.id, safeName(`${stamp} ${safeName(task.title, 60)}`, 120));
}

/** 04 ข่าวสาร-ประกาศ/<พ.ศ.>/<2569-12-23 หัวข้อ> — one folder per announcement. */
export async function announcementFolder(a: { id: string; title: string }, createdDate: string): Promise<string> {
  const { year, stamp } = beDateParts(createdDate);
  const root = await getOrCreateSubfolder(LAYOUT.news);
  const y = await getOrCreateSubfolder(year, root);
  return folderByProperty(y, "irdpAnnouncementId", a.id, safeName(`${stamp} ${safeName(a.title, 80)}`, 120));
}
