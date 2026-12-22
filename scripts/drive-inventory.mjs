// READ-ONLY inventory before moving the app's files to a Shared Drive.
// Never creates, moves, shares or deletes anything — only files.list / files.get / drives.list / SELECTs.
//
// Usage (from the repo root):
//   node scripts/drive-inventory.mjs                    -> uses .env.local
//   node scripts/drive-inventory.mjs path/to/other.env  -> e.g. a copy of the PRODUCTION env (irdpofficer token)
//   node scripts/drive-inventory.mjs --as irdp.system@irdp.org
//                                                       -> asks AS the system account (service account + domain-wide
//                                                          delegation): "not-visible" in section 5 =
//                                                          a file the app would lose after DRIVE_AUTH=service_account
//   node scripts/drive-inventory.mjs --as service-account
//                                                       -> asks as the service account ITSELF (no delegation; what
//                                                          production runs with DRIVE_AUTH=service_account and no
//                                                          DRIVE_IMPERSONATE — the account must be a drive member)
//
// Reports
//   1. the main folder (GOOGLE_DRIVE_FOLDER_ID): files / bytes / owners / mime types, walked recursively
//   2. the restricted root "IRDP_QMS_เอกสารจำกัดสิทธิ์" in the token owner's My Drive (or GOOGLE_RESTRICTED_FOLDER_ID)
//   3. every DOC_TEMPLATE_* Google Doc: name, owner, which drive/folder it lives in
//   4. how many rows in each database table point at a Drive file (IDs or drive/docs URLs)
// Which Drive account is asked depends on the token in the env file — local = arnon@irdp.org,
// production = irdpofficer@gmail.com. Run it with both to see everything.
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(process.cwd() + "/package.json");
const { google } = require("googleapis");

// --as user@irdp.org → ask as that Workspace user through the service account's domain-wide delegation
// (what production runs with DRIVE_AUTH=service_account + DRIVE_IMPERSONATE). Without it: the OAuth token.
const asIdx = process.argv.indexOf("--as");
const actAs = asIdx > 0 ? process.argv[asIdx + 1] : null;
const envFile = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--as") ?? ".env.local";
const envLines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
const env = Object.fromEntries(
  envLines
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).split(/\s+#/)[0].trim().replace(/^"(.*)"$/, "$1")];
    })
);

function serviceAccountKey() {
  // The JSON may sit on one line (Vercel) or span several lines (local .env) — read until it parses.
  const at = envLines.findIndex((l) => l.startsWith("GOOGLE_SERVICE_ACCOUNT_JSON="));
  if (at < 0) throw new Error(`--as needs GOOGLE_SERVICE_ACCOUNT_JSON in ${envFile}`);
  let buf = envLines[at].slice("GOOGLE_SERVICE_ACCOUNT_JSON=".length);
  for (let i = at + 1; i <= envLines.length; i++) {
    try {
      return JSON.parse(buf.trim().replace(/^'(.*)'$/s, "$1"));
    } catch {
      buf += "\n" + (envLines[i] ?? "");
    }
  }
  throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON");
}

let auth;
if (actAs) {
  const key = serviceAccountKey();
  auth = new google.auth.JWT({
    email: key.client_email,
    key: key.private_key.replace(/\\n/g, "\n"),
    // The scope the admin authorised for delegation (drive.readonly is not on that list → unauthorized_client).
    // This script still only reads.
    scopes: ["https://www.googleapis.com/auth/drive"],
    // "--as service-account" → the service account itself (direct membership, no delegation)
    subject: actAs === "service-account" ? undefined : actAs,
  });
} else {
  auth = new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
  auth.setCredentials({ refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN });
}
const drive = google.drive({ version: "v3", auth });
const ALL = { supportsAllDrives: true, includeItemsFromAllDrives: true };
const FOLDER = "application/vnd.google-apps.folder";
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

const me = (await drive.about.get({ fields: "user(emailAddress)" })).data.user?.emailAddress;
console.log(`Drive token user: ${me}   (env: ${envFile})`);

async function listChildren(folderId) {
  const out = [];
  let pageToken;
  do {
    const r = await drive.files.list({
      q: `'${folderId}' in parents and trashed=false`,
      fields: "nextPageToken, files(id,name,mimeType,size,quotaBytesUsed,owners(emailAddress),driveId)",
      pageSize: 1000,
      pageToken,
      ...ALL,
    });
    out.push(...(r.data.files ?? []));
    pageToken = r.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

/** Walks a folder tree; returns totals and per-top-level-subfolder totals. */
async function walk(rootId) {
  const totals = { files: 0, folders: 0, bytes: 0, owners: new Map(), mimes: new Map(), top: new Map() };
  const queue = [{ id: rootId, top: null }];
  while (queue.length) {
    const { id, top } = queue.shift();
    for (const f of await listChildren(id)) {
      const topName = top ?? f.name;
      if (f.mimeType === FOLDER) {
        totals.folders++;
        queue.push({ id: f.id, top: topName });
        continue;
      }
      const size = Number(f.size ?? f.quotaBytesUsed ?? 0);
      totals.files++;
      totals.bytes += size;
      const owner = f.owners?.[0]?.emailAddress ?? (f.driveId ? "(shared drive)" : "(unknown)");
      totals.owners.set(owner, (totals.owners.get(owner) ?? 0) + 1);
      const kind = f.mimeType.replace("application/vnd.google-apps.", "google-");
      totals.mimes.set(kind, (totals.mimes.get(kind) ?? 0) + 1);
      const t = totals.top.get(topName) ?? { files: 0, bytes: 0 };
      t.files++;
      t.bytes += size;
      totals.top.set(topName, t);
    }
  }
  return totals;
}

function printWalk(label, t) {
  console.log(`\n== ${label}: ${t.files} files, ${t.folders} folders, ${mb(t.bytes)} (Google Docs count as 0 bytes)`);
  console.log("   owners:", [...t.owners].map(([k, v]) => `${k}=${v}`).join(", ") || "-");
  console.log("   types: ", [...t.mimes].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}=${v}`).join(", ") || "-");
  for (const [name, v] of [...t.top].sort((a, b) => b[1].files - a[1].files)) {
    console.log(`   - ${name}: ${v.files} files, ${mb(v.bytes)}`);
  }
}

// 1. main folder
try {
  const root = await drive.files.get({ fileId: env.GOOGLE_DRIVE_FOLDER_ID, fields: "id,name,owners(emailAddress),driveId", supportsAllDrives: true });
  console.log(`\nMain folder: "${root.data.name}" owner=${root.data.owners?.[0]?.emailAddress ?? "-"} driveId=${root.data.driveId ?? "(My Drive)"}`);
  printWalk("main folder (GOOGLE_DRIVE_FOLDER_ID)", await walk(env.GOOGLE_DRIVE_FOLDER_ID));
} catch (e) {
  console.log("\nMain folder: cannot read —", e.message);
}

// 2. restricted root
try {
  if (env.GOOGLE_RESTRICTED_FOLDER_ID) {
    printWalk(`restricted root GOOGLE_RESTRICTED_FOLDER_ID`, await walk(env.GOOGLE_RESTRICTED_FOLDER_ID));
  } else {
    // Token owner: the folder in their own My Drive. --as: every copy shared with that user
    // (arnon@irdp.org's local one and irdpofficer@gmail.com's production one have the same name).
    const r = await drive.files.list({
      q: `name='IRDP_QMS_เอกสารจำกัดสิทธิ์' and mimeType='${FOLDER}'${actAs ? "" : " and 'root' in parents"} and trashed=false`,
      fields: "files(id,owners(emailAddress))",
      ...ALL,
    });
    for (const f of r.data.files ?? []) printWalk(`restricted root ${f.id} (owner ${f.owners?.[0]?.emailAddress ?? "-"})`, await walk(f.id));
    if (!r.data.files?.length) console.log(`\n== restricted root: not visible to ${me} (it lives in the production token's My Drive)`);
  }
} catch (e) {
  console.log("\nRestricted root: cannot read —", e.message);
}

// 3. Google Docs templates
console.log("\n== DOC_TEMPLATE_* (Google Docs the app copies)");
for (const [key, id] of Object.entries(env).filter(([k]) => k.startsWith("DOC_TEMPLATE_"))) {
  try {
    const f = await drive.files.get({ fileId: id, fields: "name,owners(emailAddress),driveId,parents", supportsAllDrives: true });
    let where = f.data.driveId ? `shared drive ${f.data.driveId}` : "My Drive";
    if (f.data.parents?.[0]) {
      try {
        const p = await drive.files.get({ fileId: f.data.parents[0], fields: "name", supportsAllDrives: true });
        where += ` / folder "${p.data.name}"`;
      } catch {
        where += " / folder (not visible to this token)";
      }
    }
    console.log(`   ${key}: "${f.data.name}" owner=${f.data.owners?.[0]?.emailAddress ?? "-"} — ${where}`);
  } catch (e) {
    console.log(`   ${key}: not visible to ${me} (${e.code ?? e.message})`);
  }
}

// 4. database references
const base = `${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1`;
const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, Prefer: "count=exact", Range: "0-0" };
async function count(table, filter) {
  const r = await fetch(`${base}/${table}?select=*&${filter}`, { headers: H });
  if (!r.ok) return `n/a (${(await r.json()).message?.slice(0, 60) ?? r.status})`;
  return Number((r.headers.get("content-range") ?? "/0").split("/")[1]);
}
// [table, column, kind]: id = Drive file id column; url = text URL (counted if it points at Google); arr/json = list of URLs
const REFS = [
  ["qms_documents", "google_file_id", "id"],
  ["qms_document_files", "google_file_id", "id"],
  ["qms_dar", "source_google_file_id", "id"],
  ["org_documents", "google_file_id", "id"],
  ["employees", "signature_drive_id", "id"],
  ["employees", "signature_url", "url"],
  ["employees", "avatar_url", "url"],
  ["received_documents", "image_drive_id", "id"],
  ["document_numbers", "attachment_drive_id", "id"],
  ["stock_transactions", "attachment_drive_id", "id"],
  ["work_logs", "attachment_drive_id", "id"],
  ["task_files", "drive_file_id", "id"],
  ["tasks", "drive_folder_id", "id"],
  ["attendance_checkins", "selfie_url", "url"],
  ["attendance_checkins", "photo_url", "url"],
  ["training_courses", "logo_url", "url"],
  ["training_participants", "photo_url", "url"],
  ["announcements", "cover_url", "url"],
  ["leave_requests", "cert_url", "url"],
  ["leave_requests", "generated_doc_url", "url"],
  ["van_bookings", "generated_doc_url", "url"],
  ["room_bookings", "generated_doc_url", "url"],
  ["travel_expense_claims", "generated_doc_url", "url"],
  ["asset_assignments", "generated_doc_url", "url"],
  ["travel_expense_claims", "attachment_urls", "arr"],
  ["field_requests", "attachments", "json"],
];
console.log("\n== Database rows that point at Drive (table.column: rows)");
for (const [table, col, kind] of REFS) {
  let n;
  if (kind === "id") n = await count(table, `${col}=not.is.null`);
  else if (kind === "url") n = await count(table, `or=(${col}.ilike.*drive.google.com*,${col}.ilike.*docs.google.com*)`);
  else if (kind === "arr") n = await count(table, `${col}=not.eq.{}`);
  else n = await count(table, `${col}=not.eq.[]`);
  console.log(`   ${table}.${col}: ${n}`);
}
// 5. who owns each file the database points at — decides "move" (ID kept) vs "copy" (new ID, DB rewrite).
//    Google: files owned by users outside the organization can't be moved into its shared drive.
const ORG_DOMAIN = env.DRIVE_SHARE_DOMAIN || "irdp.org";
const idOf = (v) => {
  if (!v) return null;
  const s = String(v);
  return s.match(/[?&]id=([\w-]{20,})/)?.[1] ?? s.match(/\/d\/([\w-]{20,})/)?.[1] ?? (/^[\w-]{20,}$/.test(s) ? s : null);
};
async function rows(table, col) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${base}/${table}?select=${col}&${col}=not.is.null`, { headers: { ...H, Prefer: "", Range: `${from}-${from + 999}` } });
    if (!r.ok) return null;
    const page = await r.json();
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
const ownerCache = new Map();
async function ownerOf(id) {
  if (!ownerCache.has(id)) {
    try {
      const f = await drive.files.get({ fileId: id, fields: "owners(emailAddress),driveId", supportsAllDrives: true });
      const email = f.data.owners?.[0]?.emailAddress;
      ownerCache.set(id, f.data.driveId ? "shared-drive" : email?.endsWith(`@${ORG_DOMAIN}`) ? "internal" : `external`);
    } catch (e) {
      ownerCache.set(id, "not-visible");
      notVisible.push({ id, code: e.code ?? e.message });
    }
  }
  return ownerCache.get(id);
}
const notVisible = [];
console.log(`\n== Owner of the files the database points at (internal = @${ORG_DOMAIN}, movable; external = must be copied)`);
for (const [table, col, kind] of REFS) {
  const list = await rows(table, col);
  if (!list) continue;
  const ids = new Set();
  for (const r of list) {
    const v = r[col];
    if (kind === "arr") for (const x of v ?? []) { const id = idOf(x); if (id) ids.add(id); }
    else if (kind === "json") for (const x of v ?? []) { const id = idOf(x?.url); if (id) ids.add(id); }
    else { const id = idOf(v); if (id) ids.add(id); }
  }
  if (!ids.size) continue;
  const tally = {};
  const before = notVisible.length;
  for (const id of ids) { const o = await ownerOf(id); tally[o] = (tally[o] ?? 0) + 1; }
  console.log(`   ${table}.${col}: ${ids.size} files —`, Object.entries(tally).map(([k, v]) => `${k}=${v}`).join(", "));
  for (const n of notVisible.slice(before, before + 5)) console.log(`      not visible: ${n.id} (${n.code})`);
}

console.log("\nDone (read-only).");
