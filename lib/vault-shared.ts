/** What one safe entry holds. It is only ever stored encrypted. */
export type VaultEntry = { label: string; username: string; secret: string; note: string };

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 8;
/** Encrypted with the owner's key, to tell a wrong passphrase from a right one. */
export const VERIFIER_TEXT = "irdp-vault";

export const cleanEntry = (e: Partial<VaultEntry> | null | undefined): VaultEntry => ({
  label: String(e?.label ?? "").trim().slice(0, 100),
  username: String(e?.username ?? "").trim().slice(0, 200),
  secret: String(e?.secret ?? "").slice(0, 500),
  note: String(e?.note ?? "").trim().slice(0, 1000),
});
