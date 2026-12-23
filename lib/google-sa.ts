import "server-only";
import { google } from "googleapis";

/**
 * Shared auth for Drive / Docs / Sheets (Calendar and Gmail keep their own tokens).
 *
 * Two modes, picked by DRIVE_AUTH so the switch is one env change and reversible:
 *
 *  • "oauth" (default — what production runs today): delegates as a real user
 *    (irdpofficer@gmail.com) through GOOGLE_CLIENT_ID/SECRET + GOOGLE_DRIVE_REFRESH_TOKEN.
 *    Needed while the files live in a My Drive folder: service accounts have zero
 *    personal storage quota and can't create or copy files there.
 *
 *  • "service_account": the key in GOOGLE_SERVICE_ACCOUNT_JSON. Only for when every
 *    folder the app writes to is inside a Workspace Shared Drive (files there are owned
 *    by the drive, so the quota rule doesn't apply) and the service account is a
 *    "Content manager" of that drive. GOOGLE_DRIVE_FOLDER_ID and
 *    GOOGLE_RESTRICTED_FOLDER_ID must then point into Shared Drives, and the
 *    DOC_TEMPLATE_* Docs must be readable by the service account.
 */
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/spreadsheets",
];

export function usingServiceAccount(): boolean {
  return process.env.DRIVE_AUTH === "service_account";
}

type DriveAuth = InstanceType<typeof google.auth.OAuth2> | InstanceType<typeof google.auth.JWT>;
let cachedServiceAccount: InstanceType<typeof google.auth.JWT> | null = null;

function driveAuth(): DriveAuth {
  if (usingServiceAccount()) {
    // One JWT client per server instance: it caches its access token until expiry.
    if (!cachedServiceAccount) {
      const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
      if (!raw) throw new Error("DRIVE_AUTH=service_account but GOOGLE_SERVICE_ACCOUNT_JSON is not set");
      const key = JSON.parse(raw) as { client_email: string; private_key: string };
      cachedServiceAccount = new google.auth.JWT({
        email: key.client_email,
        // Keys pasted into env editors often carry literal "\n" instead of newlines.
        key: key.private_key.replace(/\\n/g, "\n"),
        scopes: GOOGLE_SCOPES,
        // Production leaves DRIVE_IMPERSONATE UNSET (decided 2026-12-22): the service account acts as
        // itself and is a direct member of exactly what the app needs (Content manager of the 2 web
        // Shared Drives, editor of IRDP_APP and IRDP_QMS_เอกสารจำกัดสิทธิ์). Domain-wide delegation was
        // revoked because it lets whoever holds this key act as ANY irdp.org user.
        // Set it only if delegation is deliberately re-authorised for a drive that blocks outside accounts.
        subject: process.env.DRIVE_IMPERSONATE || undefined,
      });
    }
    return cachedServiceAccount;
  }

  const oauth2Client = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  const refreshToken = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  if (!refreshToken) throw new Error("GOOGLE_DRIVE_REFRESH_TOKEN is not set");
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  return oauth2Client;
}

export function driveClient() {
  return google.drive({ version: "v3", auth: driveAuth() });
}

/** Bearer token of the app's Drive account — for raw REST calls the client library doesn't
 * cover well (resumable upload sessions, authenticated thumbnail fetches). */
export async function driveAccessToken(): Promise<string> {
  const { token } = await driveAuth().getAccessToken();
  if (!token) throw new Error("could not get a Google access token");
  return token;
}

export function docsClient() {
  return google.docs({ version: "v1", auth: driveAuth() });
}

export function sheetsClient() {
  return google.sheets({ version: "v4", auth: driveAuth() });
}
