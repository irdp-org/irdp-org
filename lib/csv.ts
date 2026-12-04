/** Minimal RFC4180-ish CSV parser — quoted fields, embedded commas/newlines,
 * escaped "" for a literal quote. Good enough for files round-tripped through
 * the templates this app generates (and Excel/Sheets exports, which follow
 * the same quoting rules). Safe on both client and server. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\r") {
      // skip — \n (below) terminates the row
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Parse a CSV whose first row is a header, mapping header labels (e.g. Thai
 * column names) to object keys. Unknown headers keep their own text as key. */
export function csvToObjects(text: string, headerKey: Record<string, string>): Record<string, string>[] {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const keys = rows[0].map((h) => headerKey[h.trim()] ?? h.trim());
  return rows.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    keys.forEach((key, i) => { obj[key] = (cells[i] ?? "").trim(); });
    return obj;
  });
}

function escapeCell(v: string | number | null | undefined): string {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Build a CSV string (with BOM, CRLF) that Excel opens with Thai intact. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return "﻿" + rows.map((r) => r.map(escapeCell).join(",")).join("\r\n") + "\r\n";
}
