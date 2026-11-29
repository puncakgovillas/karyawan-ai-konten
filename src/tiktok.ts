// Publisher TikTok lewat TikTok Content Posting API (developers.tiktok.com).
// Login sekali pakai /sambungtiktok -> token disimpan di KV "tiktok:auth" (access 24 jam, diperpanjang otomatis
// pakai refresh token yang berlaku 1 tahun).
//
// Dua mode (secret/var TIKTOK_MODE):
// - "draft" (default): video dikirim ke inbox TikTok akun PGV. Yunus buka notif di app TikTok, tambahin sound
//   kalau mau, terus pencet Posting. Ini jalan walau app belum lolos audit TikTok.
// - "langsung": langsung tayang. Selama app belum lolos audit, TikTok maksa video jadi "Hanya saya" (private).

import { ambilMedia, type Draft, type PubEnv } from "./publisher";

const API = "https://open.tiktokapis.com/v2";
const KV_AUTH = "tiktok:auth";
export const TIKTOK_SCOPE = "user.info.basic,video.upload,video.publish";

type Auth = { access: string; exp: number; refresh: string; refreshExp: number; openId: string };

export const tiktokMode = (env: PubEnv) => (env.TIKTOK_MODE === "langsung" ? "langsung" : "draft");

export async function tiktokSiap(env: PubEnv) {
  return !!(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET && (await env.KONTEN_KV.get(KV_AUTH)));
}

export function tiktokLoginUrl(env: PubEnv, origin: string, state: string) {
  const q = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY ?? "",
    scope: TIKTOK_SCOPE,
    response_type: "code",
    redirect_uri: `${origin}/tiktok/callback`,
    state,
  });
  return `https://www.tiktok.com/v2/auth/authorize/?${q}`;
}

async function tokenReq(env: PubEnv, params: Record<string, string>): Promise<Auth> {
  const r = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY ?? "", client_secret: env.TIKTOK_CLIENT_SECRET ?? "", ...params }),
  });
  const j = await r.json<any>();
  if (!j.access_token) throw new Error(`TikTok nolak login: ${j.error_description ?? j.error ?? r.status}`);
  const now = Date.now();
  const a: Auth = {
    access: j.access_token,
    exp: now + (j.expires_in ?? 86400) * 1000,
    refresh: j.refresh_token,
    refreshExp: now + (j.refresh_expires_in ?? 31536000) * 1000,
    openId: j.open_id,
  };
  await env.KONTEN_KV.put(KV_AUTH, JSON.stringify(a));
  return a;
}

export async function simpanLoginTikTok(env: PubEnv, origin: string, code: string) {
  await tokenReq(env, { grant_type: "authorization_code", code, redirect_uri: `${origin}/tiktok/callback` });
}

async function tiktokToken(env: PubEnv): Promise<string> {
  const a = JSON.parse((await env.KONTEN_KV.get(KV_AUTH)) ?? "null") as Auth | null;
  if (!a || !env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) throw new Error("TikTok belum disambungin. Ketik /sambungtiktok di grup.");
  if (a.exp - Date.now() > 5 * 60_000) return a.access;
  if (a.refreshExp < Date.now()) throw new Error("Login TikTok udah kadaluarsa (1 tahun). Ketik /sambungtiktok lagi.");
  return (await tokenReq(env, { grant_type: "refresh_token", refresh_token: a.refresh })).access;
}

async function tt(env: PubEnv, path: string, body?: unknown, method = "POST") {
  const t = await tiktokToken(env);
  const r = await fetch(`${API}/${path}`, {
    method,
    headers: { authorization: `Bearer ${t}`, "content-type": "application/json; charset=UTF-8" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json<any>().catch(() => ({}));
  if (j.error?.code && j.error.code !== "ok") throw new Error(`TikTok: ${j.error.message || j.error.code}`);
  if (!r.ok) throw new Error(`TikTok ${r.status}`);
  return j.data ?? {};
}

export async function akunTikTok(env: PubEnv): Promise<string> {
  const u = await tt(env, "user/info/?fields=display_name", undefined, "GET");
  let s = u.user?.display_name ?? "(nama nggak kebaca)";
  if (tiktokMode(env) === "langsung") {
    const c = await tt(env, "post/publish/creator_info/query/", {});
    const opsi: string[] = c.privacy_level_options ?? [];
    s += opsi.includes("PUBLIC_TO_EVERYONE") ? " (bisa posting publik)" : ` (cuma boleh: ${opsi.join(", ") || "-"}; app belum lolos audit)`;
  } else s += " (mode draft: video masuk inbox TikTok, kamu yang pencet Posting di app)";
  return s;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;
const CHUNK = 10 * MB; // TikTok: chunk 5-64 MB, chunk terakhir boleh sampai 128 MB

/** Baca stream jadi potongan-potongan dengan ukuran persis. */
async function* potong(stream: ReadableStream<Uint8Array>, ukuran: number[]) {
  const rd = stream.getReader();
  let sisa: Uint8Array = new Uint8Array(0);
  for (const n of ukuran) {
    const buf = new Uint8Array(n);
    let isi = 0;
    while (isi < n) {
      if (!sisa.length) {
        const { done, value } = await rd.read();
        if (done) throw new Error("File video kepotong pas didownload.");
        sisa = value;
      }
      const ambil = Math.min(n - isi, sisa.length);
      buf.set(sisa.subarray(0, ambil), isi);
      sisa = sisa.subarray(ambil);
      isi += ambil;
    }
    yield buf;
  }
  rd.releaseLock();
}

async function tungguStatus(env: PubEnv, publishId: string, draft: boolean) {
  for (let i = 0; i < 60; i++) {
    const s = await tt(env, "post/publish/status/fetch/", { publish_id: publishId });
    if (s.status === "FAILED") throw new Error(`TikTok gagal proses (${s.fail_reason ?? "tanpa alasan"}).`);
    if (s.status === "PUBLISH_COMPLETE") return s;
    if (draft && s.status === "SEND_TO_USER_INBOX") return s;
    await sleep(5_000);
  }
  throw new Error("TikTok kelamaan proses. Cek app TikTok, mungkin nyusul.");
}

/** Caption TikTok maks 2200 karakter (sama kayak IG). */
const captionTikTok = (c: string) => c.slice(0, 2200);

async function privasi(env: PubEnv) {
  const c = await tt(env, "post/publish/creator_info/query/", {});
  const opsi: string[] = c.privacy_level_options ?? [];
  return opsi.includes("PUBLIC_TO_EVERYONE") ? "PUBLIC_TO_EVERYONE" : opsi.includes("SELF_ONLY") ? "SELF_ONLY" : opsi[0];
}

const HASIL_DRAFT = "masuk inbox TikTok 📥 Buka app TikTok > notifikasi, tambah sound kalau mau, terus Posting.";

async function postVideo(env: PubEnv, d: Draft): Promise<string> {
  const draft = tiktokMode(env) === "draft";
  const m = await ambilMedia(env, d);
  let body: ReadableStream<Uint8Array> = m.body;
  let size = m.size;
  if (!size) {
    const ab = await new Response(m.body).arrayBuffer();
    size = ab.byteLength;
    body = new Response(ab).body!;
  }
  const count = Math.max(1, Math.floor(size / CHUNK));
  const chunkSize = count === 1 ? size : CHUNK;
  const ukuran = Array.from({ length: count }, (_, i) => (i < count - 1 ? CHUNK : size! - CHUNK * (count - 1)));
  const source_info = { source: "FILE_UPLOAD", video_size: size, chunk_size: chunkSize, total_chunk_count: count };

  let lvl = "";
  const init = draft
    ? await tt(env, "post/publish/inbox/video/init/", { source_info })
    : await tt(env, "post/publish/video/init/", {
        post_info: { title: captionTikTok(d.caption), privacy_level: (lvl = await privasi(env)), disable_comment: false, disable_duet: false, disable_stitch: false },
        source_info,
      });

  let mulai = 0;
  for await (const buf of potong(body, ukuran)) {
    const r = await fetch(init.upload_url, {
      method: "PUT",
      headers: { "content-type": m.mime, "content-range": `bytes ${mulai}-${mulai + buf.length - 1}/${size}` },
      body: buf,
    });
    if (!r.ok) throw new Error(`Upload TikTok gagal di byte ${mulai} (${r.status}).`);
    mulai += buf.length;
  }
  const s = await tungguStatus(env, init.publish_id, draft);
  if (draft) return HASIL_DRAFT;
  const id = s.publicaly_available_post_id?.[0];
  const link = id ? `https://www.tiktok.com/video/${id}` : "tayang (link muncul di profil TikTok)";
  return lvl === "SELF_ONLY" ? `${link} (dikunci "Hanya saya": app TikTok belum lolos audit)` : link;
}

/** Foto/carousel: TikTok cuma mau narik dari URL yang domain-nya udah diverifikasi (TIKTOK_FOTO=1). */
async function postFoto(env: PubEnv, d: Draft, urls: string[]): Promise<string> {
  const draft = tiktokMode(env) === "draft";
  const judul = d.caption.split("\n").find((b) => b.trim())?.trim().slice(0, 90) ?? "";
  const post_info: Record<string, unknown> = { title: judul, description: d.caption.slice(0, 4000), auto_add_music: true };
  let lvl = "";
  if (!draft) Object.assign(post_info, { privacy_level: (lvl = await privasi(env)), disable_comment: false });
  const init = await tt(env, "post/publish/content/init/", {
    post_info,
    source_info: { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: urls.slice(0, 35) },
    post_mode: draft ? "MEDIA_UPLOAD" : "DIRECT_POST",
    media_type: "PHOTO",
  });
  await tungguStatus(env, init.publish_id, draft);
  if (draft) return HASIL_DRAFT;
  return lvl === "SELF_ONLY" ? `tayang tapi dikunci "Hanya saya" (app TikTok belum lolos audit)` : "tayang (cek profil TikTok)";
}

export async function postTikTok(env: PubEnv, d: Draft, urls: string[]): Promise<string> {
  return d.kind === "video" ? postVideo(env, d) : postFoto(env, d, urls);
}
