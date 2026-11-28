// Akses Google Drive pakai service account ("akun robot").
// Secret GOOGLE_SA_JSON = isi file kunci JSON service account. Folder Drive harus di-share ke email robot itu.

export interface DriveEnv {
  GOOGLE_SA_JSON?: string;
  KONTEN_KV: KVNamespace;
}

export type DriveFile = { id: string; name: string; mimeType: string; size?: string; parents?: string[] };

const DRIVE = "https://www.googleapis.com/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";

const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

function pemToDer(pem: string) {
  const b = atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Access token OAuth (berlaku 1 jam), di-cache di KV 50 menit. */
export async function driveToken(env: DriveEnv): Promise<string> {
  if (!env.GOOGLE_SA_JSON) throw new Error("GOOGLE_SA_JSON belum diisi di Cloudflare.");
  const cached = await env.KONTEN_KV.get("drive:token");
  if (cached) return cached;

  const sa = JSON.parse(env.GOOGLE_SA_JSON) as { client_email: string; private_key: string };
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/drive",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${claim}`));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${head}.${claim}.${b64url(sig)}`,
    }),
  });
  const j = await r.json<any>();
  if (!j.access_token) throw new Error(`Google nolak akun robot: ${j.error_description ?? j.error ?? r.status}`);
  await env.KONTEN_KV.put("drive:token", j.access_token, { expirationTtl: 50 * 60 });
  return j.access_token;
}

async function api(env: DriveEnv, path: string, init: RequestInit = {}) {
  const t = await driveToken(env);
  const r = await fetch(`${DRIVE}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${t}`, ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}

export async function listChildren(env: DriveEnv, folderId: string): Promise<DriveFile[]> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const out: DriveFile[] = [];
  let page = "";
  do {
    const r = await api(
      env,
      `files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size,parents)&pageSize=200&orderBy=name` +
        `&supportsAllDrives=true&includeItemsFromAllDrives=true${page ? `&pageToken=${page}` : ""}`,
    );
    const j = await r.json<any>();
    out.push(...j.files);
    page = j.nextPageToken ?? "";
  } while (page);
  return out;
}

export const isFolder = (f: DriveFile) => f.mimeType === FOLDER;

/** Stream isi file (dipakai buat ngirim media ke Meta/Threads tanpa batas 20 MB Telegram). */
export async function downloadFile(env: DriveEnv, fileId: string): Promise<Response> {
  return api(env, `files/${fileId}?alt=media&supportsAllDrives=true`);
}

export async function readText(env: DriveEnv, f: DriveFile): Promise<string> {
  // Google Docs harus di-export; file .txt biasa langsung didownload.
  const r = f.mimeType === "application/vnd.google-apps.document"
    ? await api(env, `files/${f.id}/export?mimeType=text/plain`)
    : await downloadFile(env, f.id);
  return (await r.text()).trim();
}

export async function findOrCreateFolder(env: DriveEnv, parentId: string, name: string): Promise<string> {
  const ada = (await listChildren(env, parentId)).find((f) => isFolder(f) && f.name === name);
  if (ada) return ada.id;
  const r = await api(env, "files?supportsAllDrives=true", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }),
  });
  return (await r.json<any>()).id;
}

export async function moveFile(env: DriveEnv, f: DriveFile, toFolderId: string) {
  const from = (f.parents ?? []).join(",");
  await api(env, `files/${f.id}?addParents=${toFolderId}&removeParents=${from}&supportsAllDrives=true`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}
