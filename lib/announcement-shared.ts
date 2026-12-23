// Shared by the announcement pages (server) and the admin form (client).
import { bkkTimeHHMM, formatThaiDate } from "@/lib/format-th";

/** "25–26 ก.พ. 2570" / "12 ธ.ค. 2569 08:30–17:00 น." */
export function eventDateLabel(start: string, end: string | null, allDay: boolean): string {
  const s = formatThaiDate(start);
  const e = end ? formatThaiDate(end) : s;
  if (allDay) return s === e ? s : `${s} – ${e}`;
  const st = bkkTimeHHMM(start);
  const et = end ? bkkTimeHHMM(end) : st;
  return s === e ? `${s} ${st}–${et} น.` : `${s} ${st} น. – ${e} ${et} น.`;
}
