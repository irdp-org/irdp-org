import type { TaskKindT, TaskPriorityT, TaskStatusT } from "@/lib/database.types";

// Labels / colors for the task + IT-request module (0066_tasks.sql).

export const TASK_STATUS: { value: TaskStatusT; label: string; itLabel: string; badge: string }[] = [
  { value: "todo", label: "ยังไม่เริ่ม", itLabel: "รอรับเรื่อง", badge: "bg-gray-100 text-gray-700" },
  { value: "in_progress", label: "กำลังทำ", itLabel: "กำลังดำเนินการ", badge: "bg-blue-100 text-blue-700" },
  { value: "waiting", label: "รอข้อมูล", itLabel: "รออะไหล่/ภายนอก", badge: "bg-amber-100 text-amber-700" },
  { value: "done", label: "เสร็จแล้ว", itLabel: "เสร็จสิ้น", badge: "bg-green-100 text-green-700" },
  { value: "cancelled", label: "ยกเลิก", itLabel: "ยกเลิก", badge: "bg-red-100 text-red-600" },
];

export const statusLabel = (s: string, kind: TaskKindT = "task") => {
  const hit = TASK_STATUS.find((x) => x.value === s);
  return hit ? (kind === "it_request" ? hit.itLabel : hit.label) : s;
};
export const statusBadge = (s: string) => TASK_STATUS.find((x) => x.value === s)?.badge ?? "bg-gray-100 text-gray-700";

export const TASK_PRIORITY: { value: TaskPriorityT; label: string; badge: string }[] = [
  { value: "low", label: "ต่ำ", badge: "bg-gray-100 text-gray-500" },
  { value: "normal", label: "ปกติ", badge: "bg-gray-100 text-gray-700" },
  { value: "high", label: "สูง", badge: "bg-orange-100 text-orange-700" },
  { value: "urgent", label: "ด่วน", badge: "bg-red-100 text-red-700" },
];
export const priorityOf = (p: string) => TASK_PRIORITY.find((x) => x.value === p) ?? TASK_PRIORITY[1];

export const IT_CATEGORIES = ["คอมพิวเตอร์/โน้ตบุ๊ก", "อินเทอร์เน็ต/เครือข่าย", "ปริ้นเตอร์/สแกนเนอร์", "ซอฟต์แวร์/โปรแกรม", "อีเมล/บัญชีผู้ใช้", "ระบบ IRDP", "อุปกรณ์ห้องประชุม", "อื่นๆ"];

export const OPEN_STATUSES: TaskStatusT[] = ["todo", "in_progress", "waiting"];

export type TaskRow = {
  id: string;
  kind: TaskKindT;
  title: string;
  detail: string | null;
  plan_name: string | null;
  department_id: string | null;
  created_by: string;
  assignee_id: string | null;
  due_date: string | null;
  priority: TaskPriorityT;
  status: TaskStatusT;
  it_category: string | null;
  location: string | null;
  result_note: string | null;
  completed_at: string | null;
  drive_folder_id: string | null;
  created_at: string;
  updated_at: string;
  creator_name: string;
  assignee_name: string | null;
  department_name: string | null;
  file_count: number;
};

export type TaskFile = { id: string; name: string; web_view_link: string; mime_type: string | null; uploader_name: string; created_at: string };
export type TaskUpdate = { id: string; actor_name: string; body: string | null; from_status: string | null; to_status: string | null; created_at: string };
