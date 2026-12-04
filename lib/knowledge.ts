import type { KbImage } from "@/lib/database.types";

// คลังความรู้ (0067_knowledge.sql)

export const KB_CATEGORIES = [
  { value: "it", label: "IT / คอมพิวเตอร์", badge: "bg-blue-100 text-blue-700" },
  { value: "system", label: "การใช้งานระบบ IRDP", badge: "bg-indigo-100 text-indigo-700" },
  { value: "document", label: "เอกสาร / ธุรการ", badge: "bg-amber-100 text-amber-700" },
  { value: "finance", label: "การเงิน / เบิกจ่าย", badge: "bg-emerald-100 text-emerald-700" },
  { value: "hr", label: "บุคคล / สวัสดิการ", badge: "bg-pink-100 text-pink-700" },
  { value: "general", label: "ทั่วไป", badge: "bg-gray-100 text-gray-600" },
] as const;

export const kbCategory = (v: string) => KB_CATEGORIES.find((c) => c.value === v) ?? KB_CATEGORIES[KB_CATEGORIES.length - 1];

export type KbArticle = {
  id: string;
  title: string;
  category: string;
  tags: string[];
  problem: string | null;
  solution: string | null;
  images: KbImage[];
  author_name: string | null;
  source_task_id: string | null;
  view_count: number;
  updated_at: string;
};

/** Prefill for "บันทึกเป็นความรู้" from a finished IT request. */
export type KbPrefill = { title: string; category: string; problem: string; solution: string; tags: string[]; source_task_id: string };
