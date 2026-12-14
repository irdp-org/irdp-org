import type { PresenceStatusT } from "@/lib/database.types";

// Statuses a person can set from the avatar menu (employee_presence.status).
// Shared by the server presence helper and the client menu.
export const PRESENCE_OPTIONS: { value: PresenceStatusT; label: string; dot: string }[] = [
  { value: "available", label: "ว่าง", dot: "bg-success" },
  { value: "busy", label: "ไม่ว่าง", dot: "bg-danger" },
  { value: "meeting", label: "ประชุม", dot: "bg-amber-500" },
  { value: "away", label: "ไม่อยู่โต๊ะ", dot: "bg-muted-foreground/50" },
];

export const presenceLabel = (status: PresenceStatusT | null | undefined) =>
  PRESENCE_OPTIONS.find((o) => o.value === status)?.label ?? null;
