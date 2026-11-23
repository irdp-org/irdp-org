const TZ = "Asia/Bangkok";

/** YYYY-MM-DD of an instant as seen in Bangkok (for <input type="date">). */
export function toDateInput(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
}

/** HH:MM (24h) of an instant as seen in Bangkok (for the time input). */
export function toTimeInput(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: TZ,
  });
}
