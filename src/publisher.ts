// Publisher IG + FB lewat Meta Graph API.
// Alur: Yunus kirim foto/video ke bot dengan caption "/posting <caption>" -> bot kirim preview
// + tombol. Cuma user yang diizinkan yang bisa pencet ✅, baru konten diposting.

import { downloadFile, youtubeSiap } from "./drive";
import { postYouTube } from "./youtube";
import { postTikTok, tiktokSiap, tiktokMode } from "./tiktok";

const GRAPH = "https://graph.facebook.com/v23.0";

export interface PubEnv {
  TG_BOT_TOKEN: string;
  TG_WEBHOOK_SECRET: string;
  META_TOKEN?: string;
  THREADS_TOKEN?: string; // token Threads (beda dari META_TOKEN), diperpanjang otomatis & disimpan di KV
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  YOUTUBE_PRIVACY?: string; // public (default) | unlisted | private
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  TIKTOK_MODE?: string; // "draft" (default: masuk inbox TikTok, Yunus tinggal posting di HP) | "langsung"
  TIKTOK_FOTO?: string; // "1" kalau domain konten.puncakgovillas.com udah diverifikasi di TikTok (wajib buat posting foto)
  SHORTS_TUJUAN?: string; // platform buat Shorts harian, dipisah koma: YouTube,TikTok,Instagram,Facebook,Threads (default YouTube)
  KONTEN_KV: KVNamespace;
}

export type Draft = {
  id: string;
  kind: "photo" | "video" | "carousel";
  fileId: string; // carousel: file pertama
  items?: { fileId: string; mime: string }[]; // carousel (Drive): maks 10 foto/video
  caption: string;
  chatId: number;
  status: "menunggu" | "proses" | "tayang" | "batal" | "gagal";
  hasil?: string;
  src?: "tg" | "drive"; // asal media; default Telegram
  mime?: string;
  driveFolderId?: string; // subfolder di 04 Siap Posting
  short?: boolean; // Shorts harian dari video karyawan: tujuannya cuma SHORTS_TUJUAN (default YouTube)
  bahan?: string; // bahan buat nulis caption (keterangan karyawan / nama folder), dipakai Claude di project chat
  thumbId?: string; // file thumb.jpg di Drive (1 frame video Short)
  dibuat?: number; // waktu draft dibikin (ms)
};

export const draftKey = (id: string) => `post:${id}`;

export async function getDraft(env: PubEnv, id: string): Promise<Draft | null> {
  const s = await env.KONTEN_KV.get(draftKey(id));
  return s ? (JSON.parse(s) as Draft) : null;
}

export async function saveDraft(env: PubEnv, d: Draft) {
  await env.KONTEN_KV.put(draftKey(d.id), JSON.stringify(d), { expirationTtl: 60 * 60 * 24 * 30 });
}

// URL media publik buat Meta. Token bot nggak pernah ikut keluar: Worker yang ambil file dari Telegram.
export async function mediaSig(env: PubEnv, id: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.TG_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`media:${id}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export async function serveMedia(env: PubEnv, id: string, sig: string | null, idx = 0): Promise<Response> {
  if (!sig || sig !== (await mediaSig(env, id))) return new Response("forbidden", { status: 403 });
  const d = await getDraft(env, id);
  if (!d) return new Response("not found", { status: 404 });
  try {
    const m = await ambilMedia(env, d, idx);
    return new Response(m.body, { headers: { "content-type": m.mime, "cache-control": "no-store" } });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "gagal", { status: 502 });
  }
}

/** Ambil isi file draft langsung (dipakai juga buat upload ke YouTube & TikTok). size = null kalau nggak ketahuan. */
export async function ambilMedia(env: PubEnv, d: Draft, idx = 0): Promise<{ body: ReadableStream; mime: string; size: number | null }> {
  let r: Response;
  let mime: string;
  if (d.src === "drive") {
    const it = d.items?.[idx] ?? { fileId: d.fileId, mime: d.mime ?? (d.kind === "photo" ? "image/jpeg" : "video/mp4") };
    r = await downloadFile(env, it.fileId);
    mime = it.mime;
  } else {
    const f = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getFile`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file_id: d.fileId }),
    }).then((r) => r.json<any>());
    if (!f.ok) throw new Error("file gagal diambil dari Telegram");
    r = await fetch(`https://api.telegram.org/file/bot${env.TG_BOT_TOKEN}/${f.result.file_path}`);
    mime = d.kind === "photo" ? "image/jpeg" : "video/mp4";
  }
  if (!r.ok || !r.body) throw new Error(`file gagal diambil (${r.status})`);
  const len = Number(r.headers.get("content-length"));
  return { body: r.body, mime, size: len > 0 ? len : null };
}

async function graph(path: string, params: Record<string, string>, method = "POST") {
  const body = new URLSearchParams(params);
  const r =
    method === "GET"
      ? await fetch(`${GRAPH}/${path}?${body}`)
      : await fetch(`${GRAPH}/${path}`, { method, body });
  const j = await r.json<any>();
  if (j.error) throw new Error(`Meta: ${j.error.message}`);
  return j;
}

type Akun = { pageId: string; pageName: string; pageToken: string; igId?: string; igUser?: string };

export async function akunMeta(env: PubEnv): Promise<Akun> {
  if (!env.META_TOKEN) throw new Error("META_TOKEN belum diisi di Cloudflare.");
  const t = env.META_TOKEN;
  const fields = "id,name,access_token,instagram_business_account{id,username}";
  let p = (await graph("me/accounts", { fields, access_token: t }, "GET")).data?.[0];

  // Cadangan buat pengguna sistem: kadang me/accounts kosong walau Halaman udah ditetapkan.
  if (!p) {
    const me = await graph("me", { fields: "id", access_token: t }, "GET");
    const ap = await graph(`${me.id}/assigned_pages`, { fields: "id,name", access_token: t }, "GET").catch(() => null);
    const pg = ap?.data?.[0];
    if (pg) p = await graph(pg.id, { fields, access_token: t }, "GET");
  }

  if (!p) {
    // Diagnosa: izin apa aja yang beneran ada di token (nama izin doang, bukan rahasia).
    const perms = await graph("me/permissions", { access_token: t }, "GET").catch(() => null);
    const ok = (perms?.data ?? []).filter((x: any) => x.status === "granted").map((x: any) => x.permission);
    throw new Error(
      `Token nggak bisa lihat Halaman FB mana pun.\nIzin di token ini: ${ok.length ? ok.join(", ") : "(nggak kebaca)"}\n` +
        "Pastiin token-nya yang buat konten (ada pages_show_list), bukan token iklan.",
    );
  }
  if (!p.access_token) throw new Error(`Halaman ${p.name} ketemu, tapi token Halaman nggak keluar. Cek izin pages_manage_posts.`);
  return {
    pageId: p.id,
    pageName: p.name,
    pageToken: p.access_token,
    igId: p.instagram_business_account?.id,
    igUser: p.instagram_business_account?.username,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isVid = (mime: string) => mime.startsWith("video/");

async function tungguIG(a: Akun, id: string) {
  for (let i = 0; i < 48; i++) {
    const s = await graph(id, { fields: "status_code", access_token: a.pageToken }, "GET");
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`IG nolak media (${s.status_code}).`);
    await sleep(10_000);
  }
  throw new Error("IG kelamaan proses media.");
}

async function postIG(a: Akun, d: Draft, mediaUrl: string, urls: string[] = []) {
  if (!a.igId) throw new Error("IG belum kesambung ke Halaman FB ini.");
  if (d.kind === "carousel") {
    const anak: string[] = [];
    for (const [i, it] of (d.items ?? []).entries()) {
      const p: Record<string, string> = { is_carousel_item: "true", access_token: a.pageToken };
      if (isVid(it.mime)) Object.assign(p, { media_type: "VIDEO", video_url: urls[i] });
      else p.image_url = urls[i];
      const c = await graph(`${a.igId}/media`, p);
      await tungguIG(a, c.id);
      anak.push(c.id);
    }
    const c = await graph(`${a.igId}/media`, { media_type: "CAROUSEL", children: anak.join(","), caption: d.caption, access_token: a.pageToken });
    await tungguIG(a, c.id);
    const p = await graph(`${a.igId}/media_publish`, { creation_id: c.id, access_token: a.pageToken });
    const link = await graph(p.id, { fields: "permalink", access_token: a.pageToken }, "GET").catch(() => ({}));
    return (link as any).permalink ?? `IG post id ${p.id}`;
  }
  const params: Record<string, string> = { caption: d.caption, access_token: a.pageToken };
  if (d.kind === "photo") params.image_url = mediaUrl;
  else Object.assign(params, { media_type: "REELS", video_url: mediaUrl, share_to_feed: "true" });
  const c = await graph(`${a.igId}/media`, params);

  // Video perlu diproses Meta dulu; tunggu sampai FINISHED (maks ~8 menit).
  for (let i = 0; d.kind === "video" && i < 48; i++) {
    const s = await graph(c.id, { fields: "status_code", access_token: a.pageToken }, "GET");
    if (s.status_code === "FINISHED") break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`IG nolak video (${s.status_code}).`);
    await sleep(10_000);
  }
  const p = await graph(`${a.igId}/media_publish`, { creation_id: c.id, access_token: a.pageToken });
  const link = await graph(p.id, { fields: "permalink", access_token: a.pageToken }, "GET").catch(() => ({}));
  return (link as any).permalink ?? `IG post id ${p.id}`;
}

async function postFB(a: Akun, d: Draft, mediaUrl: string, urls: string[] = []) {
  if (d.kind === "carousel") {
    // FB multi-foto: upload foto tanpa tayang, lalu 1 post yang nempelin semuanya. Video di carousel dilewatin.
    const ids: string[] = [];
    for (const [i, it] of (d.items ?? []).entries()) {
      if (isVid(it.mime)) continue;
      ids.push((await graph(`${a.pageId}/photos`, { url: urls[i], published: "false", access_token: a.pageToken })).id);
    }
    const p: Record<string, string> = { message: d.caption, access_token: a.pageToken };
    ids.forEach((id, i) => (p[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
    const r = await graph(`${a.pageId}/feed`, p);
    return `https://www.facebook.com/${r.id}`;
  }
  const r =
    d.kind === "photo"
      ? await graph(`${a.pageId}/photos`, { url: mediaUrl, message: d.caption, access_token: a.pageToken })
      : await graph(`${a.pageId}/videos`, { file_url: mediaUrl, description: d.caption, access_token: a.pageToken });
  return `https://www.facebook.com/${r.post_id ?? r.id}`;
}

// ---------- Threads ----------
const THREADS = "https://graph.threads.net/v1.0";

async function threadsApi(path: string, params: Record<string, string>, method = "POST") {
  const q = new URLSearchParams(params);
  const base = path === "refresh_access_token" ? "https://graph.threads.net" : THREADS;
  const r = method === "GET" ? await fetch(`${base}/${path}?${q}`) : await fetch(`${base}/${path}`, { method, body: q });
  const j = await r.json<any>();
  if (j.error) throw new Error(`Threads: ${j.error.message}`);
  return j;
}

async function hash12(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].slice(0, 6).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Token Threads cuma berlaku 60 hari. Simpan versi terbaru di KV dan perpanjang kalau umurnya > 7 hari.
 * Kalau user ganti secret THREADS_TOKEN, versi di KV dibuang.
 */
export async function threadsToken(env: PubEnv, paksaRefresh = false): Promise<string> {
  if (!env.THREADS_TOKEN) throw new Error("THREADS_TOKEN belum diisi di Cloudflare.");
  const src = await hash12(env.THREADS_TOKEN);
  const saved = JSON.parse((await env.KONTEN_KV.get("threads:token")) ?? "null") as { token: string; at: number; src: string } | null;
  let cur = saved && saved.src === src ? saved : { token: env.THREADS_TOKEN, at: 0, src };
  if (paksaRefresh || Date.now() - cur.at > 7 * 864e5) {
    try {
      const r = await threadsApi("refresh_access_token", { grant_type: "th_refresh_token", access_token: cur.token }, "GET");
      cur = { token: r.access_token, at: Date.now(), src };
      await env.KONTEN_KV.put("threads:token", JSON.stringify(cur));
    } catch (e) {
      console.error("refresh token Threads gagal", e); // token lama mungkin masih berlaku
    }
  }
  return cur.token;
}

export async function akunThreads(env: PubEnv) {
  const t = await threadsToken(env);
  return (await threadsApi("me", { fields: "username", access_token: t }, "GET")).username as string;
}

// Threads maks 500 karakter & cuma 1 tag; buang hashtag lalu potong.
function captionThreads(c: string) {
  const bersih = c.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "").replace(/\n{3,}/g, "\n\n").trim();
  return bersih.length > 500 ? bersih.slice(0, 497).trimEnd() + "..." : bersih;
}

async function tungguThreads(t: string, id: string, video: boolean) {
  for (let i = 0; i < 48; i++) {
    const s = await threadsApi(id, { fields: "status,error_message", access_token: t }, "GET");
    if (s.status === "FINISHED") return;
    if (s.status === "ERROR" || s.status === "EXPIRED") throw new Error(`Threads nolak media (${s.error_message ?? s.status}).`);
    await sleep(video ? 10_000 : 3_000);
  }
  throw new Error("Threads kelamaan proses media.");
}

async function postThreads(env: PubEnv, d: Draft, mediaUrl: string, urls: string[] = []) {
  const t = await threadsToken(env);
  const params: Record<string, string> = { text: captionThreads(d.caption), access_token: t };
  if (d.kind === "carousel") {
    const anak: string[] = [];
    for (const [i, it] of (d.items ?? []).entries()) {
      const p: Record<string, string> = { is_carousel_item: "true", access_token: t };
      Object.assign(p, isVid(it.mime) ? { media_type: "VIDEO", video_url: urls[i] } : { media_type: "IMAGE", image_url: urls[i] });
      const c = await threadsApi("me/threads", p);
      await tungguThreads(t, c.id, isVid(it.mime));
      anak.push(c.id);
    }
    Object.assign(params, { media_type: "CAROUSEL", children: anak.join(",") });
  } else if (d.kind === "photo") Object.assign(params, { media_type: "IMAGE", image_url: mediaUrl });
  else Object.assign(params, { media_type: "VIDEO", video_url: mediaUrl });
  const c = await threadsApi("me/threads", params);
  await tungguThreads(t, c.id, d.kind === "video");
  const p = await threadsApi("me/threads_publish", { creation_id: c.id, access_token: t });
  const link = await threadsApi(p.id, { fields: "permalink", access_token: t }, "GET").catch(() => ({}));
  return (link as any).permalink ?? `Threads post id ${p.id}`;
}

type Tujuan = { nama: string; label: string; jalan: (mediaUrl: string, urls: string[]) => Promise<string> };

/** Platform yang bakal dipakai buat draft ini (dipakai juga di teks preview, biar Yunus tahu sebelum ✅). */
export async function daftarTujuan(env: PubEnv, d: Draft): Promise<Tujuan[]> {
  let akun: Promise<Akun> | undefined;
  const meta = () => (akun ??= akunMeta(env));
  const t: Tujuan[] = [
    { nama: "Instagram", label: "IG", jalan: async (u, us) => postIG(await meta(), d, u, us) },
    { nama: "Facebook", label: "FB", jalan: async (u, us) => postFB(await meta(), d, u, us) },
  ];
  if (env.THREADS_TOKEN) t.push({ nama: "Threads", label: "Threads", jalan: (u, us) => postThreads(env, d, u, us) });
  // YouTube cuma video (Shorts kalau vertikal & <= 3 menit).
  if (d.kind === "video" && (await youtubeSiap(env))) t.push({ nama: "YouTube", label: "YouTube", jalan: () => postYouTube(env, d) });
  const fotoTikTok = d.kind !== "video" && env.TIKTOK_FOTO === "1" && (d.kind === "photo" || !(d.items ?? []).some((i) => isVid(i.mime)));
  if ((d.kind === "video" || fotoTikTok) && (await tiktokSiap(env)))
    t.push({
      nama: "TikTok",
      label: tiktokMode(env) === "draft" ? "TikTok (draft)" : "TikTok",
      jalan: (u, us) => postTikTok(env, d, d.kind === "carousel" ? us : [u]),
    });
  if (d.short) {
    const boleh = (env.SHORTS_TUJUAN || "YouTube").toLowerCase().split(",").map((x) => x.trim());
    return t.filter((x) => boleh.includes(x.nama.toLowerCase()));
  }
  return t;
}

export async function labelTujuan(env: PubEnv, d: Draft) {
  return (await daftarTujuan(env, d)).map((t) => t.label).join(" + ");
}

/** Posting ke semua platform. Hasil tiap platform dilaporin terpisah biar satu gagal nggak ngebatalin yang lain. */
export async function publish(env: PubEnv, d: Draft, origin: string): Promise<string> {
  const mediaUrl = `${origin}/media/${d.id}?sig=${await mediaSig(env, d.id)}`;
  const urls = (d.items ?? []).map((_, i) => `${mediaUrl}&i=${i}`);
  const out: string[] = [];
  for (const t of await daftarTujuan(env, d)) {
    try {
      out.push(`✅ ${t.nama}: ${await t.jalan(mediaUrl, urls)}`);
    } catch (e) {
      out.push(`❌ ${t.nama}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
    }
  }
  return out.join("\n");
}
