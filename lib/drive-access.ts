import "server-only";
import { driveClient } from "@/lib/google-sa";
import { ISO_DRIVES } from "@/lib/iso-records";

const ROLE_TH: Record<string, string> = {
  organizer: "ผู้จัดการ",
  fileOrganizer: "ผู้จัดการเนื้อหา",
  writer: "ผู้ร่วมให้ข้อมูล (แก้ได้)",
  commenter: "แสดงความคิดเห็น",
  reader: "ดูอย่างเดียว",
};
const RANK = ["reader", "commenter", "writer", "fileOrganizer", "organizer"];

export type DriveAccess = {
  id: string;
  name: string;
  /** null = no access of their own; undefined = the membership couldn't be read. */
  role: string | null | undefined;
  /** Groups that are members: the app can't see who is in a group. */
  groups: string[];
};

/** This person's level on each central (ISO) Shared Drive, from the drive's member list. Read-only. */
export async function driveAccessFor(email: string): Promise<DriveAccess[]> {
  const me = email.toLowerCase();
  const domain = me.split("@")[1];
  return Promise.all(
    ISO_DRIVES.map(async ({ id, name }): Promise<DriveAccess> => {
      try {
        const { data } = await driveClient().permissions.list({
          fileId: id,
          supportsAllDrives: true,
          pageSize: 100,
          fields: "permissions(type, role, emailAddress, domain, deleted)",
        });
        const live = (data.permissions ?? []).filter((p) => !p.deleted);
        const mine = live.filter((p) => (p.type === "user" && p.emailAddress?.toLowerCase() === me) || (p.type === "domain" && p.domain === domain));
        const best = mine.map((p) => p.role ?? "").sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0];
        return { id, name, role: best ? (ROLE_TH[best] ?? best) : null, groups: live.filter((p) => p.type === "group").map((p) => p.emailAddress ?? "") };
      } catch (err) {
        console.error("[drive-access]", name, err);
        return { id, name, role: undefined, groups: [] };
      }
    })
  );
}
