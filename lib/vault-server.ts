import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Encryption for the entries an owner lets the admin see. Needs VAULT_KEY (any long random string).
const key = () => {
  const secret = process.env.VAULT_KEY;
  return secret && secret.length >= 32 ? createHash("sha256").update(secret).digest() : null;
};

export const sharedVaultReady = () => !!key();

export function sealShared(text: string): string {
  const k = key();
  if (!k) throw new Error("VAULT_KEY is not set");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final(), c.getAuthTag()]);
  return `${iv.toString("base64")}.${data.toString("base64")}`;
}

/** null when it can't be opened (no key, or the key changed since it was saved). */
export function openShared(payload: string): string | null {
  const k = key();
  if (!k) return null;
  try {
    const [iv, data] = payload.split(".").map((p) => Buffer.from(p, "base64"));
    const d = createDecipheriv("aes-256-gcm", k, iv);
    d.setAuthTag(data.subarray(data.length - 16));
    return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
