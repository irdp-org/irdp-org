/** What someone pasted → what we keep: their LINE link, or their LINE ID. null = neither. */
export function parseLineContact(value: string): string | null {
  const v = value.trim();
  // "Copy link" from LINE can arrive with words around it; only LINE's own hosts are accepted.
  const url = v.match(/https:\/\/(?:line\.me|lin\.ee)\/[^\s"'<>]+/i)?.[0];
  if (url) return url;
  const id = v.replace(/^~/, "");
  return /^[A-Za-z0-9._-]{2,30}$/.test(id) ? id : null;
}

/** The link that opens this person in LINE. */
export function lineHref(stored: string | null | undefined): string | null {
  const v = stored ? parseLineContact(stored) : null;
  if (!v) return null;
  return v.startsWith("https://") ? v : `https://line.me/ti/p/~${encodeURIComponent(v)}`;
}
