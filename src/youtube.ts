// Publisher YouTube (Shorts) lewat YouTube Data API v3, atas nama channel PuncakGoVillas.
// Login sekali pakai /sambungyoutube (OAuth Google client yang sama dengan Drive, project "pgv-bot"),
// refresh token disimpan terpisah di KV "youtube:refresh" (boleh beda akun Google dari Drive).
// Video vertikal <= 3 menit otomatis jadi Shorts; judul dikasih #Shorts biar jelas.
// Catatan: project Google yang belum lolos audit YouTube API, videonya dikunci "Private" sama YouTube.

import { googleToken } from "./drive";
import { ambilMedia, type Draft, type PubEnv } from "./publisher";

const YT = "https://www.googleapis.com/youtube/v3";
const YT_UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";

async function ytApi(env: PubEnv, path: string) {
  const t = await googleToken(env, "youtube");
  const r = await fetch(`${YT}/${path}`, { headers: { authorization: `Bearer ${t}` } });
  const j = await r.json<any>();
  if (j.error) throw new Error(`YouTube: ${j.error.message}`);
  return j;
}

export async function akunYouTube(env: PubEnv): Promise<string> {
  const j = await ytApi(env, "channels?part=snippet&mine=true");
  const c = j.items?.[0];
  if (!c) throw new Error("Akun Google ini belum punya channel YouTube. /sambungyoutube lagi dan pilih channel PuncakGoVillas.");
  return c.snippet.customUrl ? `${c.snippet.title} (${c.snippet.customUrl})` : c.snippet.title;
}

const hashtags = (c: string) => [...c.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]);

/** Judul dari baris pertama caption (tanpa hashtag & emoji berlebih), maks 100 karakter termasuk " #Shorts". */
export function judulYouTube(caption: string) {
  const baris = caption.split("\n").map((b) => b.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "").trim()).find(Boolean) ?? "";
  let j = baris.replace(/[<>]/g, "") || "PuncakGoVillas";
  const max = 100 - " #Shorts".length;
  if (j.length > max) j = j.slice(0, max - 3).trimEnd() + "...";
  return `${j} #Shorts`;
}

export async function postYouTube(env: PubEnv, d: Draft): Promise<string> {
  if (d.kind !== "video") throw new Error("YouTube cuma buat video.");
  const privacy = ["public", "unlisted", "private"].includes(env.YOUTUBE_PRIVACY ?? "") ? env.YOUTUBE_PRIVACY! : "public";
  const media = await ambilMedia(env, d);
  const t = await googleToken(env, "youtube");

  const meta = {
    snippet: {
      title: judulYouTube(d.caption),
      description: d.caption.replace(/[<>]/g, "").slice(0, 5000),
      tags: hashtags(d.caption).slice(0, 15),
      categoryId: "19", // Travel & Events
      defaultLanguage: "id",
    },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: false },
  };
  const init = await fetch(`${YT_UPLOAD}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${t}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": media.mime,
      ...(media.size ? { "x-upload-content-length": String(media.size) } : {}),
    },
    body: JSON.stringify(meta),
  });
  const lokasi = init.headers.get("location");
  if (!init.ok || !lokasi) throw new Error(`YouTube nolak upload (${init.status}): ${(await init.text()).slice(0, 200)}`);

  // Kirim file. Kalau ukuran ketahuan, stream langsung (hemat memori); kalau nggak, baca dulu semuanya.
  let body: ReadableStream | ArrayBuffer;
  if (media.size) {
    const fl = new FixedLengthStream(media.size);
    media.body.pipeTo(fl.writable).catch(console.error);
    body = fl.readable;
  } else body = await new Response(media.body).arrayBuffer();
  const up = await fetch(lokasi, { method: "PUT", headers: { "content-type": media.mime }, body });
  const v = await up.json<any>().catch(() => ({}));
  if (!up.ok || !v.id) throw new Error(`Upload YouTube gagal (${up.status}): ${v.error?.message ?? ""}`.trim());

  const link = `https://youtube.com/shorts/${v.id}`;
  const jadi = v.status?.privacyStatus;
  if (jadi && jadi !== privacy)
    return `${link} (dikunci "${jadi}" sama YouTube: project Google pgv-bot belum lolos audit YouTube API)`;
  return link;
}
