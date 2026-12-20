// Akses Google Drive atas nama akun Google Yunus (OAuth).
// Kenapa bukan service account: akun robot nggak punya kuota penyimpanan, jadi nggak bisa upload
// hasil edit ke "My Drive" biasa. Refresh token disimpan di KV lewat /sambungdrive (lihat index.ts).
// Secret: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (OAuth client tipe Web application).

export interface DriveEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  KONTEN_KV: KVNamespace;
}

export type DriveFile = { id: string; name: string; mimeType: string; size?: string; parents?: string[] };

const DRIVE = "https://www.googleapis.com/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const KV_REFRESH = "google:refresh";

export async function driveSiap(env: DriveEnv) {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && (await env.KONTEN_KV.get(KV_REFRESH)));
}

// YouTube boleh beda akun Google dari Drive, jadi refresh token-nya disimpan terpisah.
export const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
export type Layanan = "drive" | "youtube";
const KV_REFRESH_OF: Record<Layanan, string> = { drive: KV_REFRESH, youtube: "youtube:refresh" };
const KV_TOKEN_OF: Record<Layanan, string> = { drive: "drive:token", youtube: "youtube:token" };

export function googleLoginUrl(env: DriveEnv, origin: string, state: string, layanan: Layanan = "drive") {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: `${origin}/google/callback`,
    response_type: "code",
    scope: layanan === "youtube" ? YOUTUBE_SCOPE : DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenReq(env: DriveEnv, params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID ?? "", client_secret: env.GOOGLE_CLIENT_SECRET ?? "", ...params }),
  });
  const j = await r.json<any>();
  if (!j.access_token) throw new Error(`Google nolak: ${j.error_description ?? j.error ?? r.status}`);
  return j as { access_token: string; refresh_token?: string; expires_in: number };
}

/** Tuker kode login jadi refresh token, simpan di KV. */
export async function simpanLoginGoogle(env: DriveEnv, origin: string, code: string, layanan: Layanan = "drive") {
  const j = await tokenReq(env, { grant_type: "authorization_code", code, redirect_uri: `${origin}/google/callback` });
  if (!j.refresh_token)
    throw new Error(`Google nggak ngasih refresh token. Hapus akses PGV Bot di akun Google kamu, terus /sambung${layanan} lagi.`);
  await env.KONTEN_KV.put(KV_REFRESH_OF[layanan], j.refresh_token);
  await env.KONTEN_KV.put(KV_TOKEN_OF[layanan], j.access_token, { expirationTtl: 50 * 60 });
}

/** Access token (berlaku 1 jam), di-cache di KV 50 menit. */
export async function googleToken(env: DriveEnv, layanan: Layanan): Promise<string> {
  const cached = await env.KONTEN_KV.get(KV_TOKEN_OF[layanan]);
  if (cached) return cached;
  const refresh = await env.KONTEN_KV.get(KV_REFRESH_OF[layanan]);
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !refresh)
    throw new Error(`${layanan === "drive" ? "Drive" : "YouTube"} belum disambungin. Ketik /sambung${layanan} di grup.`);
  const j = await tokenReq(env, { grant_type: "refresh_token", refresh_token: refresh });
  await env.KONTEN_KV.put(KV_TOKEN_OF[layanan], j.access_token, { expirationTtl: 50 * 60 });
  return j.access_token;
}

export const driveToken = (env: DriveEnv) => googleToken(env, "drive");

export async function youtubeSiap(env: DriveEnv) {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && (await env.KONTEN_KV.get(KV_REFRESH_OF.youtube)));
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

/** Kasih akses edit folder ke email (karyawan yang upload video). Google kirim email undangan. */
export async function bagiFolder(env: DriveEnv, folderId: string, email: string) {
  await api(env, `files/${folderId}/permissions?sendNotificationEmail=true&supportsAllDrives=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: "writer", type: "user", emailAddress: email }),
  });
}

/** Upload file (multipart, buat file kecil-sedang) ke folder. cekDobel: kalau nama sama udah ada di folder itu, isinya diganti. */
export async function uploadFile(env: DriveEnv, folderId: string, name: string, mime: string, data: ArrayBuffer, cekDobel = true) {
  const ada = cekDobel ? (await listChildren(env, folderId)).find((f) => f.name === name && !isFolder(f)) : undefined;
  const meta = ada ? { name } : { name, parents: [folderId] };
  const b = "pgv" + crypto.randomUUID().replace(/-/g, "");
  const body = new Blob([
    `--${b}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\ncontent-type: ${mime}\r\n\r\n`,
    data,
    `\r\n--${b}--`,
  ]);
  const t = await driveToken(env);
  const r = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files${ada ? `/${ada.id}` : ""}?uploadType=multipart&supportsAllDrives=true`,
    { method: ada ? "PATCH" : "POST", headers: { authorization: `Bearer ${t}`, "content-type": `multipart/related; boundary=${b}` }, body },
  );
  if (!r.ok) throw new Error(`Drive upload ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json<any>()).id as string;
}

/** Pindahin file/folder ke Sampah Drive (masih bisa dibalikin 30 hari). */
export async function trashFile(env: DriveEnv, fileId: string) {
  await api(env, `files/${fileId}?supportsAllDrives=true`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });
}
