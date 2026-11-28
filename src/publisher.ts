// Publisher IG + FB lewat Meta Graph API.
// Alur: Yunus kirim foto/video ke bot dengan caption "/posting <caption>" -> bot kirim preview
// + tombol. Cuma user yang diizinkan yang bisa pencet ✅, baru konten diposting.

const GRAPH = "https://graph.facebook.com/v23.0";

export interface PubEnv {
  TG_BOT_TOKEN: string;
  TG_WEBHOOK_SECRET: string;
  META_TOKEN?: string;
  KONTEN_KV: KVNamespace;
}

export type Draft = {
  id: string;
  kind: "photo" | "video";
  fileId: string;
  caption: string;
  chatId: number;
  status: "menunggu" | "proses" | "tayang" | "batal" | "gagal";
  hasil?: string;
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

export async function serveMedia(env: PubEnv, id: string, sig: string | null): Promise<Response> {
  if (!sig || sig !== (await mediaSig(env, id))) return new Response("forbidden", { status: 403 });
  const d = await getDraft(env, id);
  if (!d) return new Response("not found", { status: 404 });
  const f = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getFile`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file_id: d.fileId }),
  }).then((r) => r.json<any>());
  if (!f.ok) return new Response("file gagal diambil", { status: 502 });
  const r = await fetch(`https://api.telegram.org/file/bot${env.TG_BOT_TOKEN}/${f.result.file_path}`);
  const type = d.kind === "photo" ? "image/jpeg" : "video/mp4";
  return new Response(r.body, { headers: { "content-type": type, "cache-control": "no-store" } });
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
  const j = await graph(
    "me/accounts",
    { fields: "id,name,access_token,instagram_business_account{id,username}", access_token: env.META_TOKEN },
    "GET",
  );
  const p = j.data?.[0];
  if (!p) throw new Error("Token nggak punya akses ke Halaman FB mana pun. Cek langkah Tetapkan Aset.");
  return {
    pageId: p.id,
    pageName: p.name,
    pageToken: p.access_token,
    igId: p.instagram_business_account?.id,
    igUser: p.instagram_business_account?.username,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postIG(a: Akun, d: Draft, mediaUrl: string) {
  if (!a.igId) throw new Error("IG belum kesambung ke Halaman FB ini.");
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

async function postFB(a: Akun, d: Draft, mediaUrl: string) {
  const r =
    d.kind === "photo"
      ? await graph(`${a.pageId}/photos`, { url: mediaUrl, message: d.caption, access_token: a.pageToken })
      : await graph(`${a.pageId}/videos`, { file_url: mediaUrl, description: d.caption, access_token: a.pageToken });
  return `https://www.facebook.com/${r.post_id ?? r.id}`;
}

/** Posting ke IG & FB. Hasil tiap platform dilaporin terpisah biar satu gagal nggak ngebatalin yang lain. */
export async function publish(env: PubEnv, d: Draft, origin: string): Promise<string> {
  const a = await akunMeta(env);
  const mediaUrl = `${origin}/media/${d.id}?sig=${await mediaSig(env, d.id)}`;
  const out: string[] = [];
  for (const [nama, fn] of [["Instagram", postIG], ["Facebook", postFB]] as const) {
    try {
      out.push(`✅ ${nama}: ${await fn(a, d, mediaUrl)}`);
    } catch (e) {
      out.push(`❌ ${nama}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
    }
  }
  return out.join("\n");
}
