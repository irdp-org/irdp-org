// Shared constants for the TMS contact books (0065_tms_contacts.sql).

export const MAILING_CATEGORIES = [
  { value: "government", label: "ภาครัฐ", badge: "bg-blue-100 text-blue-700" },
  { value: "state_enterprise", label: "รัฐวิสาหกิจ", badge: "bg-amber-100 text-amber-700" },
  { value: "private", label: "เอกชน", badge: "bg-emerald-100 text-emerald-700" },
  { value: "academic", label: "สถาบันการศึกษา", badge: "bg-purple-100 text-purple-700" },
  { value: "international", label: "องค์การระหว่างประเทศ", badge: "bg-cyan-100 text-cyan-700" },
  { value: "other", label: "อื่นๆ", badge: "bg-gray-100 text-gray-600" },
] as const;

export type MailingCategory = (typeof MAILING_CATEGORIES)[number]["value"];

export const MAILING_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  MAILING_CATEGORIES.map((c) => [c.value, c.label])
);

/** Accepts either the code or the Thai label (as typed into an imported CSV). */
export function normalizeMailingCategory(v: string | null | undefined): MailingCategory {
  const s = (v ?? "").trim();
  const hit = MAILING_CATEGORIES.find((c) => c.value === s || c.label === s);
  return hit ? hit.value : "other";
}

// CSV column order for the mailing import template / export.
export const MAILING_CSV_HEADERS = [
  ["category", "ประเภท"],
  ["recipient", "ส่งถึง"],
  ["organization", "หน่วยงาน"],
  ["division", "ส่วนงาน"],
  ["address", "ที่อยู่"],
  ["province", "จังหวัด"],
  ["postal_code", "รหัสไปรษณีย์"],
  ["phone", "เบอร์โทร"],
  ["email", "อีเมล"],
  ["note", "หมายเหตุ"],
] as const;

export const MAILING_CSV_HEADER_KEY: Record<string, string> = Object.fromEntries(
  MAILING_CSV_HEADERS.map(([key, label]) => [label, key])
);

export type MailingContact = {
  id: string;
  category: string;
  recipient: string | null;
  organization: string;
  division: string | null;
  address: string | null;
  province: string | null;
  postal_code: string | null;
  phone: string | null;
  email: string | null;
  note: string | null;
};

export type Speaker = {
  id: string;
  prefix: string | null;
  first_name: string;
  last_name: string | null;
  title: string | null;
  organization: string | null;
  topics: string[];
  phone: string | null;
  email: string | null;
  line_id: string | null;
  secretary_name: string | null;
  secretary_phone: string | null;
  secretary_email: string | null;
  note: string | null;
};

export const speakerFullName = (s: Pick<Speaker, "prefix" | "first_name" | "last_name">) =>
  [s.prefix, s.first_name].filter(Boolean).join("") + (s.last_name ? ` ${s.last_name}` : "");

/** One mailing label block: recipient, division, organization, address. */
export function mailingLabelLines(c: MailingContact): string[] {
  return [
    c.recipient,
    c.division,
    c.organization,
    c.address,
    [c.province, c.postal_code].filter(Boolean).join(" "),
  ].filter((l): l is string => !!l && l.trim() !== "");
}
