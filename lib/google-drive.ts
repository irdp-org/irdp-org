import "server-only";
import { Readable } from "node:stream";
import { driveClient, usingServiceAccount } from "./google-sa";

/** Drive folder that holds uploaded document images (shared with the SA). */
export const DRIVE_FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID || "1IaHDxj525JaiMJ2GtOJ9WXu-1fe0qQbi";

export type DriveUpload = {
  id: string;
  webViewLink: string;
  webContentLink: string;
  /** Link access actually set on the file (may be narrower than asked — see shareByLink). */
  sharing: "anyone" | "domain" | "none";
};

/** Inline-renderable thumbnail URL for a Drive image (works in <img>). */
export function driveThumbUrl(fileId: string, size = 1000): string {
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${size}`;
}

const subfolderCache = new Map<string, string>();

/** Find (or create) a subfolder by name under `parentId` (defaults to the
 * shared root folder). Cached per parent+name so same-named folders nested
 * under different parents (e.g. "01-มกราคม" under different years) don't clash. */
export async function getOrCreateSubfolder(name: string, parentId: string = DRIVE_FOLDER_ID): Promise<string> {
  const cacheKey = `${parentId}/${name}`;
  const cached = subfolderCache.get(cacheKey);
  if (cached) return cached;

  const drive = driveClient();
  const safe = name.replace(/'/g, "\\'");
  const { data } = await drive.files.list({
    q: `name='${safe}' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`,
    fields: "files(id)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  let id = data.files?.[0]?.id;
  if (!id) {
    const created = await drive.files.create({
      requestBody: { name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] },
      fields: "id",
      supportsAllDrives: true,
    });
    id = created.data.id!;
  }
  subfolderCache.set(cacheKey, id);
  return id;
}

/** Find (or create) a nested chain of subfolders under the shared root folder,
 * e.g. getOrCreatePath(["เบิกค่าเดินทาง", "2026", "06-มิถุนายน", "สมชาย ใจดี"])
 * → .../เบิกค่าเดินทาง/2026/06-มิถุนายน/สมชาย ใจดี. Returns the leaf folder id. */
export async function getOrCreatePath(segments: string[]): Promise<string> {
  let parentId = DRIVE_FOLDER_ID;
  for (const segment of segments) {
    parentId = await getOrCreateSubfolder(segment, parentId);
  }
  return parentId;
}

/** Top-level folder for restricted QMS files. Created at the root of the Drive
 * account's own "My Drive", deliberately OUTSIDE the shared DRIVE_FOLDER_ID
 * tree: files created inside that tree inherit its (domain/user) sharing, and
 * inherited sharing can't be stripped from a child. Outside it, only the owner
 * account can open them, so they're reachable solely through the app's
 * RLS-checked routes. */
export const RESTRICTED_ROOT_FOLDER = "IRDP_QMS_เอกสารจำกัดสิทธิ์";

/** Where restricted files go once they live in a Shared Drive: the id of the restricted
 * drive (or a folder in it) whose members are only the app's own account and the
 * people who administer it. Unset = the old behaviour, the RESTRICTED_ROOT_FOLDER in
 * the token owner's My Drive — "root" is a per-account alias, so it can never point
 * into a Shared Drive, and for a service account it would be the account's own
 * quota-less My Drive. Must be deployed BEFORE that folder is moved. */
const RESTRICTED_FOLDER_ID = process.env.GOOGLE_RESTRICTED_FOLDER_ID || "";

async function restrictedRootId(): Promise<string> {
  if (RESTRICTED_FOLDER_ID) return RESTRICTED_FOLDER_ID;
  if (usingServiceAccount()) {
    throw new Error("DRIVE_AUTH=service_account needs GOOGLE_RESTRICTED_FOLDER_ID (a folder in the restricted Shared Drive)");
  }
  return getOrCreateSubfolder(RESTRICTED_ROOT_FOLDER, "root");
}

/** Like getOrCreatePath, but under the restricted root (see above). */
export async function getOrCreateRestrictedPath(segments: string[]): Promise<string> {
  let parentId = await restrictedRootId();
  for (const segment of segments) {
    parentId = await getOrCreateSubfolder(segment, parentId);
  }
  return parentId;
}

export const THAI_MONTHS = [
  "01-มกราคม", "02-กุมภาพันธ์", "03-มีนาคม", "04-เมษายน",
  "05-พฤษภาคม", "06-มิถุนายน", "07-กรกฎาคม", "08-สิงหาคม",
  "09-กันยายน", "10-ตุลาคม", "11-พฤศจิกายน", "12-ธันวาคม",
];

/** Folder path for a document dated `isoDate` (yyyy-MM-dd), organized by
 * category → year → month → person, so old records stay easy to browse and
 * archive long-term (e.g. "เบิกค่าเดินทาง/2026/06-มิถุนายน/สมชาย ใจดี"). */
export async function getOrCreateDatedFolder(
  category: string,
  isoDate: string,
  personName: string
): Promise<string> {
  const [year, month] = isoDate.split("-");
  const monthLabel = THAI_MONTHS[Number(month) - 1] ?? month;
  return getOrCreatePath([category, year, monthLabel, personName]);
}

export type LinkSharing = "anyone" | "domain" | "none";

/**
 * Gives a new file its "open by link" access. DRIVE_LINK_SHARING picks the widest level
 * to try — "anyone" (default, today's behaviour), "domain" (only signed-in
 * @DRIVE_SHARE_DOMAIN accounts, default irdp.org) or "none" — and each level that
 * Google refuses falls back to the next narrower one instead of throwing.
 *
 * Why it never throws: a Shared Drive (or the Workspace admin) can forbid sharing
 * outside the organisation. Before this, that refusal came AFTER files.create, so the
 * upload failed, the caller saved nothing, and the file was left orphaned in Drive.
 * Now the file is kept and stays reachable by Shared Drive members and through the
 * app's own authenticated routes; the returned level says what was actually set.
 *
 * Note what still depends on "anyone": driveThumbUrl images in <img> tags and print
 * pages, and images that Google Docs fetches by URL (signatures/evidence stamped into
 * generated Docs). See docs/forms-and-documents-plan.md §3.1 before narrowing it.
 */
export async function shareByLink(fileId: string, role: "reader" | "writer" = "reader"): Promise<LinkSharing> {
  const wanted = (process.env.DRIVE_LINK_SHARING as LinkSharing | undefined) ?? "anyone";
  const domain = process.env.DRIVE_SHARE_DOMAIN || "irdp.org";
  const levels: LinkSharing[] = wanted === "none" ? [] : wanted === "domain" ? ["domain"] : ["anyone", "domain"];
  const drive = driveClient();
  for (const level of levels) {
    try {
      await drive.permissions.create({
        fileId,
        requestBody: level === "anyone" ? { role, type: "anyone" } : { role, type: "domain", domain },
        supportsAllDrives: true,
      });
      return level;
    } catch (err) {
      console.warn(`[google-drive] "${level}" link sharing refused for ${fileId} — trying narrower`, err instanceof Error ? err.message : err);
    }
  }
  return "none";
}

/** Upload a binary file to the shared Drive folder (or a subfolder) and make it
 * viewable by link (see shareByLink). Returns the file id + links. */
export async function uploadToDrive(
  buffer: Buffer,
  filename: string,
  mimeType: string,
  parentId: string = DRIVE_FOLDER_ID,
  opts: { publicLink?: boolean } = {}
): Promise<DriveUpload> {
  const drive = driveClient();

  const res = await drive.files.create({
    requestBody: { name: filename, parents: [parentId] },
    media: { mimeType, body: Readable.from(buffer) },
    fields: "id, webViewLink, webContentLink",
    supportsAllDrives: true,
  });

  const id = res.data.id!;
  // Viewable by link (images are non-sensitive envelopes). Pass publicLink:false for
  // files that must only be served through the app (e.g. editable QMS Word/Excel
  // sources). Never throws — see shareByLink.
  const sharing: LinkSharing = opts.publicLink !== false ? await shareByLink(id, "reader") : "none";

  return {
    id,
    webViewLink: res.data.webViewLink ?? `https://drive.google.com/file/d/${id}/view`,
    webContentLink: res.data.webContentLink ?? `https://drive.google.com/uc?id=${id}`,
    sharing,
  };
}

/** Download a Drive file's raw bytes (e.g. to merge/transform before re-upload). */
export async function downloadFromDrive(fileId: string): Promise<Buffer> {
  const drive = driveClient();
  const res = await drive.files.get(
    { fileId, alt: "media", supportsAllDrives: true },
    { responseType: "arraybuffer" }
  );
  return Buffer.from(res.data as ArrayBuffer);
}

/**
 * Moves a file to the Drive trash (best-effort, never throws). Trash rather than delete because
 * the app's account is a "Content manager" of the Shared Drives — that role may trash but not
 * permanently delete (files.delete → 403, tested 2026-12-22), which used to fail silently and
 * leave the file behind. Trash empties itself after 30 days and can be undone meanwhile.
 */
async function trashFile(fileId: string): Promise<void> {
  await driveClient().files.update({ fileId, requestBody: { trashed: true }, supportsAllDrives: true });
}

export async function deleteFromDrive(fileId: string): Promise<void> {
  try {
    await trashFile(fileId);
  } catch (err) {
    console.warn(`[google-drive] could not trash ${fileId}`, err instanceof Error ? err.message : err);
  }
}

// ── Staff-facing shortcut tree ───────────────────────────────────────────────
// "เอกสารสำหรับพนักงาน/<ฝ่าย>/" mirrors the internal "01_ระบบ" storage with
// Drive shortcuts, not copies — browsing it directly in Drive always points
// at the file the app currently considers current, with zero extra storage.
const STAFF_ROOT = "เอกสารสำหรับพนักงาน";
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

async function findDeptShortcuts(deptFolderId: string, docCode: string) {
  const safe = docCode.replace(/'/g, "\\'");
  const drive = driveClient();
  const { data } = await drive.files.list({
    q: `'${deptFolderId}' in parents and trashed=false and name contains '${safe} '`,
    fields: "files(id)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  return data.files ?? [];
}

/** Create/replace a published document's shortcut under
 * เอกสารสำหรับพนักงาน/<deptName>/ so it always points at the current
 * revision — matched by a `"<docCode> "` name prefix since the title can
 * change between revisions of the same doc_code. Best-effort: a Drive
 * hiccup here must never block the publish itself, so every failure is
 * caught and logged rather than thrown. */
export async function upsertStaffShortcut(
  deptName: string,
  docCode: string,
  title: string,
  targetFileId: string
): Promise<void> {
  try {
    const drive = driveClient();
    const staffRoot = await getOrCreateSubfolder(STAFF_ROOT);
    const deptFolder = await getOrCreateSubfolder(deptName, staffRoot);

    for (const f of await findDeptShortcuts(deptFolder, docCode)) {
      await trashFile(f.id!).catch(() => {});
    }

    await drive.files.create({
      requestBody: {
        name: `${docCode} ${title}`,
        mimeType: SHORTCUT_MIME,
        parents: [deptFolder],
        shortcutDetails: { targetId: targetFileId },
      },
      fields: "id",
      supportsAllDrives: true,
    });
  } catch (err) {
    console.error("[google-drive] upsertStaffShortcut failed", err);
  }
}

/** Remove a doc_code's shortcut from the staff-facing tree — e.g. when a
 * document is cancelled/made obsolete. Same best-effort reasoning as
 * upsertStaffShortcut. */
export async function removeStaffShortcut(deptName: string, docCode: string): Promise<void> {
  try {
    const staffRoot = await getOrCreateSubfolder(STAFF_ROOT);
    const deptFolder = await getOrCreateSubfolder(deptName, staffRoot);
    for (const f of await findDeptShortcuts(deptFolder, docCode)) {
      await trashFile(f.id!).catch(() => {});
    }
  } catch (err) {
    console.error("[google-drive] removeStaffShortcut failed", err);
  }
}
