// Shared (client + server) wording for the van / room booking approval step — see lib/booking-approval.ts.

export type BookingKind = "van" | "room";

export const BOOKING_KIND_LABEL: Record<BookingKind, string> = {
  van: "รถตู้",
  room: "ห้องประชุม",
};

export const BOOKING_APPROVAL_LABEL = {
  pending: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
  rejected: "ไม่อนุมัติ",
} as const;
