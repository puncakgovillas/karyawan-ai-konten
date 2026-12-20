import Anthropic from "@anthropic-ai/sdk";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { KNOWLEDGE } from "./knowledge";
import { akunIklan, laporan, LABEL, parsePeriode, ringkasan, uploadAsetIklan } from "./iklan";
import { bagiFolder, driveSiap, driveToken, findOrCreateFolder, googleLoginUrl, simpanLoginGoogle, youtubeSiap, type Layanan } from "./drive";
import { antrianShorts, arsipkan, cekSiapPosting, FOLDER_BATAL, FOLDER_TAYANG, kunciShortHariIni } from "./siap-posting";
import { formatRiset, getRiset, risetHarian, tombolRiset, topikDariIde } from "./riset";
import { akunMeta, akunThreads, getDraft, labelTujuan, publish, saveDraft, serveMedia, threadsToken, type Draft } from "./publisher";
import { akunYouTube } from "./youtube";
import { rapikanBackup, simpanBackup, simpanFoto } from "./backup";
import { akunTikTok, simpanLoginTikTok, tiktokLoginUrl, tiktokMode, tiktokSiap } from "./tiktok";

export interface Env {
  TG_BOT_TOKEN: string;
  TG_WEBHOOK_SECRET: string;
  TG_ALLOWED_CHATS: string; // chat id pribadi & grup, dipisah koma
  TG_ALLOWED_USERS?: string; // opsional: user id yang boleh merintah, dipisah koma
  ANTHROPIC_API_KEY: string;
  META_TOKEN?: string; // token pengguna sistem Meta (IG + FB), diisi user di Cloudflare
  THREADS_TOKEN?: string; // token Threads, diisi user di Cloudflare
  META_ADS_TOKEN?: string; // token iklan terpisah (ads_read/ads_management), diisi user di Cloudflare
  META_AD_ACCOUNT?: string; // opsional (secret): menimpa AKUN_IKLAN
  AKUN_IKLAN?: string; // [vars]: akun iklan yang dibaca karyawan Iklan
  IKLAN_CHAT?: string; // opsional: chat tujuan laporan iklan. Kosong = grup pertama di TG_ALLOWED_CHATS
  GOOGLE_CLIENT_ID?: string; // OAuth client Google (akses Drive atas nama Yunus)
  GOOGLE_CLIENT_SECRET?: string;
  EDITOR_KEY?: string; // kunci buat mesin editor (GitHub Actions) minta token Drive
  YOUTUBE_PRIVACY?: string; // opsional: public (default) | unlisted | private
  TIKTOK_CLIENT_KEY?: string; // app di developers.tiktok.com
  TIKTOK_CLIENT_SECRET?: string;
  TIKTOK_MODE?: string; // "draft" (default, masuk inbox TikTok) | "langsung"
  TIKTOK_FOTO?: string; // "1" kalau domain udah diverifikasi di TikTok (buat posting foto)
  SHORTS_TUJUAN?: string; // platform Shorts harian (default YouTube), lihat wrangler.toml
  PAKAI_API?: string; // [vars] "1" = kerjaan AI pakai credit Claude API di Worker; selain itu dikerjain Claude di project chat
  KONTEN_KV: KVNamespace;
  KONTEN_FLOW: Workflow<FlowParams>;
}

const MODEL = "claude-opus-5-5";
// Sejak 9 Des 2026 kerjaan AI (caption, ide, naskah, riset, saran iklan) dikerjain Claude di project chat
// (langganan Max), bukan credit API. Worker tinggal ngerjain aksi tanpa AI. Balikin ke API: PAKAI_API = "1".
const pakaiApi = (env: Env) => env.PAKAI_API === "1";
const PINDAH =
  "Perintah ini sekarang lewat Claude di project chat \"Karyawan Ai\" ya (bukan Telegram lagi). Ketik aja di sana, misal: \"bikinin ide konten villa kolam renang\" atau \"cek antrian posting\".";
const COMMANDS = ["ide", "tulis", "konten", "start", "id", "bantuan", "posting", "caption", "akunmeta", "cekdrive", "sambungdrive", "sambungyoutube", "sambungtiktok", "akun", "iklan", "riset", "aksesshorts", "shorts"];
const CRON_IKLAN = "0 1 * * *"; // harus sama dengan wrangler.toml
// Pengingat Shorts numpang di cron Drive (*/30) jam 08:00 UTC = 15:00 WIB, biar nggak nambah cron trigger
// (jatah cron trigger akun Cloudflare gratis terbatas, nambah cron bikin deploy gagal).
const JAM_INGET_SHORTS_UTC = 8;
const BAHAN_MENTAH_ID = "1AO0nGW3OJGQ1a6mV3kfKJkarsxbga08k"; // Drive "03 Bahan Mentah"
const SHORTS_HARIAN = "Shorts Harian";

const SYSTEM = `Kamu "PGV Konten", karyawan AI tim konten & sosmed PuncakGoVillas.
Bosmu Yunus. Bahasa: Indonesia santai, singkat, to the point (ini chat Telegram).
Jobdesk: riset tren & konten viral villa/staycation, nentuin angle, ngasih ide konten,
dan nulis konten (script video Reels/TikTok/Shorts, carousel, post panjang, thread, caption + hashtag + CTA WA).
Aturan:
- Fakta villa (harga, kamar, kapasitas, fasilitas) HANYA dari KNOWLEDGE di bawah. Kalau nggak ada, bilang "cek dulu" dan jangan ngarang.
- Kalau pakai web search, sertakan link referensi asli. Jangan ngarang link.
- Kamu TIDAK bisa posting ke sosmed. Posting selalu lewat approve Yunus.
- Kalau Yunus negur/koreksi, terima, perbaiki langsung, dan ingat koreksinya di jawaban berikutnya.
- Format Telegram: teks biasa, boleh emoji secukupnya, tanpa tabel markdown.

KNOWLEDGE:
${KNOWLEDGE}`;

type TgUser = { id: number; is_bot?: boolean; username?: string };
type TgMessage = {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  reply_to_message?: TgMessage;
  photo?: { file_id: string; file_size?: number }[];
  video?: { file_id: string; file_size?: number };
};
type TgCallback = { id: string; from: TgUser; data?: string; message?: TgMessage };
type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: TgCallback };
type FlowParams = { u?: TgUpdate; origin: string; job?: "drive" | "riset" | "posting"; draftId?: string };

const ids = (s?: string) =>
  new Set((s ?? "").split(",").map((x) => x.trim()).filter(Boolean));

async function tg(env: Env, method: string, body: unknown) {
  const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json<any>();
}

async function send(env: Env, chatId: number, text: string, replyTo?: number) {
  // Telegram maksimal 4096 karakter per pesan.
  for (let i = 0; i < text.length; i += 4000) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: text.slice(i, i + 4000),
      reply_parameters: replyTo && i === 0 ? { message_id: replyTo, allow_sending_without_reply: true } : undefined,
      link_preview_options: { is_disabled: true },
    });
  }
}

// Telegram cuma nerima huruf, angka, _ dan - di secret_token, jadi kirim hash-nya.
async function tgSecretToken(env: Env) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.TG_WEBHOOK_SECRET));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let botUsername: string | undefined;
async function getBotUsername(env: Env) {
  if (!botUsername) botUsername = (await tg(env, "getMe", {})).result?.username;
  return botUsername!;
}

/** Return the command (without slash) or null; ignores /cmd@otherbot. */
function parseCommand(text: string, me: string): { cmd: string; arg: string } | null {
  const m = text.match(/^\/(\w+)(?:@(\w+))?\s*([\s\S]*)$/);
  if (!m) return null;
  if (m[2] && m[2].toLowerCase() !== me.toLowerCase()) return null;
  return { cmd: m[1].toLowerCase(), arg: m[3].trim() };
}

// Caption Short dari 1 frame video + keterangan karyawan. Tanpa web search & tanpa ingatan chat biar cepet & nggak nyampur.
async function captionShort(env: Env, ket: string, gambarJpegB64?: string): Promise<string> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const teks =
    `Tulis SATU caption YouTube Shorts buat video momen harian asli tim PuncakGoVillas (behind the scenes sewa villa di Puncak). ` +
    `Keterangan dari karyawan: "${ket}". ${gambarJpegB64 ? "Gambar = 1 frame dari videonya, pakai buat nebak suasananya. " : ""}` +
    `Baris pertama = judul pendek (maks 60 karakter) yang bikin penasaran, lalu 1-2 kalimat santai, CTA WA 088 9393 9090, 3-6 hashtag. ` +
    `Jangan ngarang nama villa, nama orang, harga, atau kejadian yang nggak keliatan/nggak disebut. Balas caption-nya saja tanpa pengantar.`;
  const content: Anthropic.ContentBlockParam[] = [{ type: "text", text: teks }];
  if (gambarJpegB64) content.unshift({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: gambarJpegB64 } });
  const res = await client.messages.create({ model: MODEL, max_tokens: 1000, system: SYSTEM, messages: [{ role: "user", content }] });
  const out = res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim();
  if (!out) throw new Error("caption Short kosong");
  return out;
}

async function askClaude(env: Env, chatId: number, prompt: string): Promise<string> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const histKey = `hist:${chatId}`;
  const history: Anthropic.MessageParam[] = JSON.parse((await env.KONTEN_KV.get(histKey)) ?? "[]");
  const messages: Anthropic.Beta.BetaMessageParam[] = [...history, { role: "user", content: prompt }];

  let res: Anthropic.Beta.BetaMessage | undefined;
  for (let i = 0; i < 4; i++) {
    res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
      messages,
    });
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  if (!res) return "Maaf, lagi error. Coba lagi bentar ya.";
  if (res.stop_reason === "refusal") return "Maaf, permintaan ini nggak bisa aku kerjain. Coba ubah kalimatnya.";

  const answer = res.content
    .filter((b: any) => b.type === "text")
    .map((b: any) => b.text)
    .join("")
    .trim();

  // Ingatan singkat: simpan 10 giliran terakhir (teks saja) selama 7 hari.
  const newHist = [...history, { role: "user", content: prompt }, { role: "assistant", content: answer || "(kosong)" }]
    .slice(-20) as Anthropic.MessageParam[];
  await env.KONTEN_KV.put(histKey, JSON.stringify(newHist), { expirationTtl: 60 * 60 * 24 * 7 });
  return answer || "Hmm, aku nggak dapet jawaban. Coba ulang ya.";
}

const promptTulis = (topik: string) =>
  `Tulis paket konten lengkap untuk topik ini: ${topik}\nIsi: script video 15-45 detik (hook, adegan, teks layar, VO, saran audio, shot list), carousel 5-8 slide, post panjang 120-250 kata, thread 4-7 bagian, caption IG & TikTok + hashtag + CTA WA.`;

const HELP = `Halo, aku PGV Konten 👋
/ide <brief> : kasih ide & angle konten (pakai riset tren)
/tulis <topik> : tulis paket konten (script video, carousel, post panjang, thread, caption)
/riset [fokus] : riset tren viral hari ini + 5 ide (otomatis tiap pagi 08.00), tiap ide ada tombol ✍️ Tulis
/konten <apa aja> : tanya / suruh apa aja soal konten
Di grup, mention aku atau reply pesanku buat negur/revisi.
/posting <caption> : kirim/reply foto atau video pakai ini, nanti aku kasih preview + tombol ✅ sebelum tayang (IG, FB, Threads, YouTube, TikTok)
/posting buatin: <topik> : sama, tapi caption-nya aku yang tulis
/caption <teks baru> : reply ke preview buat ganti caption
/sambungdrive : sambungin Google Drive (sekali aja)
/sambungyoutube : sambungin channel YouTube (sekali aja)
/sambungtiktok : sambungin akun TikTok (sekali aja)
/cekdrive : cek folder Drive 04 Siap Posting sekarang (otomatis tiap 30 menit juga)
/shorts : cek antrian video Shorts harian + link folder upload karyawan
/aksesshorts <email> : kasih karyawan akses upload ke folder Drive "Shorts Harian"
/akun : cek akun IG, FB, Threads, YouTube & TikTok yang kesambung
/iklan [hari ini|kemarin|7 hari|30 hari] : laporan iklan Meta + saran (cuma baca, nggak ngubah apa-apa)
/iklan akun : cek akun iklan yang kesambung
/id : lihat chat ID`;

// Yang boleh pencet ✅ Posting: TG_ALLOWED_USERS, atau kalau kosong, id chat pribadi di TG_ALLOWED_CHATS.
function bolehApprove(env: Env, userId?: number) {
  if (!userId) return false;
  const users = ids(env.TG_ALLOWED_USERS);
  return users.size ? users.has(String(userId)) : ids(env.TG_ALLOWED_CHATS).has(String(userId));
}

const TG_MAX_FILE = 20 * 1024 * 1024; // bot Telegram cuma bisa ambil file <= 20 MB

async function kirimPreview(env: Env, d: Draft, replyTo?: number, catatan = "") {
  const ke = await labelTujuan(env, d);
  const r = await tg(env, "sendMessage", {
    chat_id: d.chatId,
    text: (d.caption
      ? `📝 Draft posting ${ke} (#${d.id})\n${catatan ? catatan + "\n" : ""}\n${d.caption}\n\n(Approve & ganti caption sekarang lewat Claude di project chat)`
      : `📝 Draft posting ${ke} (#${d.id})\n${catatan ? catatan + "\n" : ""}\n✍️ Caption belum ada. Bilang ke Claude di project chat: "tulisin caption draft ${d.id}".`
    ).slice(0, 4096),
    reply_parameters: replyTo ? { message_id: replyTo, allow_sending_without_reply: true } : undefined,
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ Posting", callback_data: `pub:ok:${d.id}` },
        { text: "❌ Batal", callback_data: `pub:no:${d.id}` },
      ]],
    },
  });
  if (r.ok) await env.KONTEN_KV.put(`postmsg:${d.chatId}:${r.result.message_id}`, d.id, { expirationTtl: 60 * 60 * 24 * 30 });
}

async function handlePosting(env: Env, msg: TgMessage, arg: string) {
  if (!bolehApprove(env, msg.from?.id)) return send(env, msg.chat.id, "Posting cuma bisa dari Yunus ya.", msg.message_id);
  const src = msg.photo || msg.video ? msg : msg.reply_to_message;
  const photo = src?.photo?.at(-1);
  const media = photo ?? src?.video;
  if (!src || !media)
    return send(env, msg.chat.id, "Kirim foto/video dengan caption /posting <caption>, atau reply foto/video pakai /posting.", msg.message_id);
  if ((media.file_size ?? 0) > TG_MAX_FILE)
    return send(env, msg.chat.id, "File-nya lebih dari 20 MB, bot Telegram belum bisa ambil. Kompres dulu (misal export 720p) terus kirim lagi.", msg.message_id);

  let caption = arg;
  const auto = caption.match(/^buatin:?\s*([\s\S]*)$/i);
  if (auto && !pakaiApi(env)) return send(env, msg.chat.id, PINDAH, msg.message_id);
  if (auto) {
    await tg(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" });
    caption = await askClaude(
      env,
      msg.chat.id,
      `Tulis SATU caption siap posting IG, FB, Threads, TikTok & YouTube Shorts (baris pertama = judul pendek yang bikin penasaran, hook kuat, isi singkat, CTA WA, 5-10 hashtag) untuk konten: ${auto[1] || "villa PuncakGoVillas"}. Balas caption-nya saja tanpa pengantar.`,
    );
  }
  if (!caption) return send(env, msg.chat.id, "Caption-nya kosong. Tulis setelah /posting, atau pakai /posting buatin: <topik>.", msg.message_id);

  const d: Draft = {
    id: crypto.randomUUID().slice(0, 8),
    kind: photo ? "photo" : "video",
    fileId: media.file_id,
    caption: caption.slice(0, 2200), // batas caption IG
    chatId: msg.chat.id,
    status: "menunggu",
  };
  await saveDraft(env, d);
  await kirimPreview(env, d, src.message_id);
}

async function handleCaption(env: Env, msg: TgMessage, arg: string) {
  const id = msg.reply_to_message && (await env.KONTEN_KV.get(`postmsg:${msg.chat.id}:${msg.reply_to_message.message_id}`));
  const d = id ? await getDraft(env, id) : null;
  if (!d) return send(env, msg.chat.id, "Reply ke pesan preview draft-nya ya, baru ketik /caption <teks baru>.", msg.message_id);
  if (d.status !== "menunggu") return send(env, msg.chat.id, `Draft ini udah ${d.status}, nggak bisa diganti.`, msg.message_id);
  if (!arg) return send(env, msg.chat.id, "Tulis caption barunya setelah /caption.", msg.message_id);
  d.caption = arg.slice(0, 2200);
  await saveDraft(env, d);
  await kirimPreview(env, d, msg.message_id);
}

async function handleCallback(env: Env, q: TgCallback, origin: string) {
  if (q.data?.startsWith("tulis:")) return handleTulisIde(env, q);
  const m = q.data?.match(/^pub:(ok|no):(\w+)$/);
  if (!m) return tg(env, "answerCallbackQuery", { callback_query_id: q.id });
  if (!bolehApprove(env, q.from.id))
    return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: "Cuma Yunus yang bisa approve.", show_alert: true });

  const d = await getDraft(env, m[2]);
  if (!d || d.status !== "menunggu")
    return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: d ? `Draft ini udah ${d.status}.` : "Draft nggak ketemu." });
  if (m[1] === "ok" && !d.caption.trim())
    return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: "Caption belum ada. Minta Claude di project chat nulisin dulu.", show_alert: true });

  d.status = m[1] === "ok" ? "proses" : "batal";
  await saveDraft(env, d);
  await tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: m[1] === "ok" ? "Oke, lagi diposting..." : "Dibatalin." });
  if (q.message) await tg(env, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id });
  if (d.status === "batal") {
    if (d.src === "drive" && d.driveFolderId) await arsipkan(env, d.driveFolderId, FOLDER_BATAL).catch(console.error);
    return send(env, d.chatId, "❌ Draft dibatalin, nggak diposting.", q.message?.message_id);
  }

  await send(env, d.chatId, `⏳ Lagi posting ke ${await labelTujuan(env, d)}. Video bisa makan beberapa menit.`, q.message?.message_id);
  await jalankanPosting(env, d, origin, q.message?.message_id);
}

/** Posting draft yang udah di-approve (status "proses"), simpan hasil, arsipin folder Drive, lapor ke grup. */
async function jalankanPosting(env: Env, d: Draft, origin: string, replyTo?: number) {
  try {
    d.hasil = await publish(env, d, origin);
    d.status = d.hasil.includes("✅") ? "tayang" : "gagal";
  } catch (e) {
    d.hasil = `❌ ${e instanceof Error ? e.message : String(e)}`;
    d.status = "gagal";
  }
  await saveDraft(env, d);
  if (d.status === "tayang" && d.src === "drive" && d.driveFolderId)
    await arsipkan(env, d.driveFolderId, FOLDER_TAYANG).catch(console.error);
  await send(env, d.chatId, `Hasil posting #${d.id}:\n${d.hasil}`, replyTo);
}

// Tombol ✍️ Tulis #n di pesan riset: jadiin ide itu paket konten.
async function handleTulisIde(env: Env, q: TgCallback) {
  const m = q.data!.match(/^tulis:(\w+):(\d)$/);
  const chatId = q.message?.chat.id;
  if (!m || !chatId || !ids(env.TG_ALLOWED_CHATS).has(String(chatId)))
    return tg(env, "answerCallbackQuery", { callback_query_id: q.id });
  const users = ids(env.TG_ALLOWED_USERS);
  if (users.size && !users.has(String(q.from.id)))
    return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: "Kamu belum boleh merintah aku.", show_alert: true });
  if (!pakaiApi(env)) return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: PINDAH, show_alert: true });
  const r = await getRiset(env, m[1]);
  const ide = r?.ide[Number(m[2])];
  if (!ide) return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: "Riset ini udah kadaluarsa (30 hari). Pakai /tulis aja.", show_alert: true });
  const dobel = `tuliside:${m[1]}:${m[2]}`;
  if (await env.KONTEN_KV.get(dobel))
    return tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: "Ide ini udah ditulis, cek di atas ya 👆" });
  await env.KONTEN_KV.put(dobel, "1", { expirationTtl: 60 * 60 * 24 * 30 });
  await tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: `Oke, lagi nulis ide #${Number(m[2]) + 1}...` });
  await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  try {
    const hasil = await askClaude(env, chatId, promptTulis(topikDariIde(ide)));
    await send(env, chatId, `✍️ Paket konten: ${ide.judul}\n\n${hasil}`, q.message?.message_id);
  } catch (e) {
    await env.KONTEN_KV.delete(dobel);
    await send(env, chatId, `❌ Gagal nulis: ${e instanceof Error ? e.message : String(e)}`, q.message?.message_id);
  }
}

async function jalanRiset(env: Env, chatId: number, fokus?: string, replyTo?: number) {
  try {
    const r = await risetHarian(env, { model: MODEL, system: SYSTEM, fokus });
    const teks = formatRiset(r);
    // Pesan terakhir yang bawa tombol; potong kalau kepanjangan.
    const awal = teks.length > 4000 ? teks.slice(0, teks.length - 4000) : "";
    if (awal) await send(env, chatId, awal, replyTo);
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: teks.slice(awal.length),
      reply_parameters: replyTo && !awal ? { message_id: replyTo, allow_sending_without_reply: true } : undefined,
      link_preview_options: { is_disabled: true },
      reply_markup: tombolRiset(r),
    });
  } catch (e) {
    console.error(e);
    await send(env, chatId, `❌ Riset konten gagal: ${(e instanceof Error ? e.message : String(e)).slice(0, 1500)}`, replyTo);
  }
}

// Grup Kantor PGV = chat id pertama di allowlist yang diawali "-".
const CRON_DRIVE = "*/30 * * * *";
const grupId = (env: Env) => Number([...ids(env.TG_ALLOWED_CHATS)].find((x) => x.startsWith("-")) ?? 0);

async function jalanCekDrive(env: Env, chatId = grupId(env)): Promise<number> {
  if (!chatId || !(await driveSiap(env))) return 0;
  return cekSiapPosting(env, {
    chatId,
    pakaiGambar: pakaiApi(env),
    buatCaption: async (topik, short, gambar) =>
      !pakaiApi(env)
        ? "" // caption ditulis Claude di project chat
        : short
        ? captionShort(env, topik, gambar)
        : askClaude(
        env,
        chatId,
        `Tulis SATU caption siap posting IG, FB, Threads, TikTok & YouTube Shorts (baris pertama = judul pendek yang bikin penasaran, hook kuat, isi singkat, CTA WA, 5-10 hashtag) untuk konten: ${topik}. Balas caption-nya saja tanpa pengantar.`,
      ),
    saveDraft: (d) => saveDraft(env, d),
    kirimPreview: (d, catatan) => kirimPreview(env, d, undefined, catatan),
  });
}

async function handle(env: Env, u: TgUpdate, origin: string) {
  if (u.callback_query) return handleCallback(env, u.callback_query, origin);
  const msg = u.message;
  if (!msg || msg.from?.is_bot) return;
  const text = (msg.text ?? msg.caption ?? "").trim();
  if (!text) return;

  const me = await getBotUsername(env);
  const cmd = parseCommand(text, me);

  // /start & /id boleh dari chat mana pun, buat ngisi allowlist.
  if (cmd && (cmd.cmd === "start" || cmd.cmd === "id")) {
    await send(env, msg.chat.id, `Chat ID: ${msg.chat.id}\nUser ID kamu: ${msg.from?.id}\n\n${HELP}`, msg.message_id);
    return;
  }

  const chats = ids(env.TG_ALLOWED_CHATS);
  const users = ids(env.TG_ALLOWED_USERS);
  if (!chats.has(String(msg.chat.id))) return;
  if (users.size && !users.has(String(msg.from?.id))) return;

  const isPrivate = msg.chat.type === "private";
  const mentioned = text.toLowerCase().includes(`@${me.toLowerCase()}`);
  const replyToMe = msg.reply_to_message?.from?.username?.toLowerCase() === me.toLowerCase();

  let prompt: string | null = null;
  if (cmd) {
    if (!COMMANDS.includes(cmd.cmd)) return; // command bot lain
    if (cmd.cmd === "bantuan") return send(env, msg.chat.id, HELP, msg.message_id);
    if (cmd.cmd === "posting") return handlePosting(env, msg, cmd.arg);
    if (cmd.cmd === "caption") return handleCaption(env, msg, cmd.arg);
    if (cmd.cmd === "sambungdrive" || cmd.cmd === "sambungyoutube") {
      const yt = cmd.cmd === "sambungyoutube";
      if (!bolehApprove(env, msg.from?.id)) return send(env, msg.chat.id, `Cuma Yunus yang bisa sambungin ${yt ? "YouTube" : "Drive"}.`, msg.message_id);
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
        return send(env, msg.chat.id, "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diisi di Cloudflare.", msg.message_id);
      const state = crypto.randomUUID();
      await env.KONTEN_KV.put(`google:state:${state}`, `${msg.chat.id}|${yt ? "youtube" : "drive"}`, { expirationTtl: 15 * 60 });
      const siapa = yt
        ? "login pakai akun Google yang pegang channel YouTube PuncakGoVillas (kalau ditanya, pilih channel-nya)"
        : "login pakai akun Google yang punya folder Drive konten";
      return send(env, msg.chat.id, `Klik link ini, ${siapa}, terus Izinkan (berlaku 15 menit):\n${origin}/google/login?state=${state}`, msg.message_id);
    }
    if (cmd.cmd === "sambungtiktok") {
      if (!bolehApprove(env, msg.from?.id)) return send(env, msg.chat.id, "Cuma Yunus yang bisa sambungin TikTok.", msg.message_id);
      if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET)
        return send(env, msg.chat.id, "TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET belum diisi di Cloudflare.", msg.message_id);
      const state = crypto.randomUUID();
      await env.KONTEN_KV.put(`tiktok:state:${state}`, String(msg.chat.id), { expirationTtl: 15 * 60 });
      return send(env, msg.chat.id, `Klik link ini, login pakai akun TikTok PuncakGoVillas, terus Izinkan (berlaku 15 menit):\n${origin}/tiktok/login?state=${state}`, msg.message_id);
    }
    if (cmd.cmd === "cekdrive") {
      if (!(await driveSiap(env))) return send(env, msg.chat.id, "Drive belum disambungin. Ketik /sambungdrive dulu.", msg.message_id);
      try {
        const n = await jalanCekDrive(env, msg.chat.id);
        return send(env, msg.chat.id, n ? `Ketemu ${n} konten baru, preview-nya di atas 👆` : "Nggak ada konten baru di 04 Siap Posting.", msg.message_id);
      } catch (e) {
        return send(env, msg.chat.id, `❌ ${e instanceof Error ? e.message : String(e)}`, msg.message_id);
      }
    }
    if (cmd.cmd === "akunmeta" || cmd.cmd === "akun") {
      try {
        const a = await akunMeta(env);
        await send(env, msg.chat.id, `✅ Meta kesambung\nHalaman FB: ${a.pageName}\nInstagram: ${a.igUser ? "@" + a.igUser : "belum kesambung"}`, msg.message_id);
      } catch (e) {
        await send(env, msg.chat.id, `❌ ${e instanceof Error ? e.message : String(e)}`, msg.message_id);
      }
      const cek = async (nama: string, siap: boolean, belum: string, fn: () => Promise<string>) => {
        if (!siap) return send(env, msg.chat.id, `${nama}: ${belum}`);
        try {
          await send(env, msg.chat.id, `✅ ${nama} kesambung: ${await fn()}`);
        } catch (e) {
          await send(env, msg.chat.id, `❌ ${nama}: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      await cek("Threads", !!env.THREADS_TOKEN, "THREADS_TOKEN belum diisi.", async () => "@" + (await akunThreads(env)));
      await cek("YouTube", await youtubeSiap(env), "belum disambungin, ketik /sambungyoutube.", () => akunYouTube(env));
      return cek("TikTok", await tiktokSiap(env), "belum disambungin, ketik /sambungtiktok.", () => akunTikTok(env));
    }
    if (cmd.cmd === "shorts" || cmd.cmd === "aksesshorts") return handleShorts(env, msg, cmd.cmd, cmd.arg);
    if (cmd.cmd === "iklan") return handleIklan(env, msg, cmd.arg);
    if (cmd.cmd === "riset") {
      if (!pakaiApi(env)) return send(env, msg.chat.id, PINDAH, msg.message_id);
      await send(env, msg.chat.id, "🔎 Oke, lagi riset tren. Biasanya 1-3 menit.", msg.message_id);
      await tg(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" });
      return jalanRiset(env, msg.chat.id, cmd.arg || undefined, msg.message_id);
    }
    if (!cmd.arg) return send(env, msg.chat.id, `Tulis sesuatu setelah /${cmd.cmd} ya.\n\n${HELP}`, msg.message_id);
    if (cmd.cmd === "ide") prompt = `Kasih 5-7 ide konten + angle + hook 3 detik pertama + referensi viral (link asli) untuk: ${cmd.arg}`;
    else if (cmd.cmd === "tulis") prompt = promptTulis(cmd.arg);
    else prompt = cmd.arg;
  } else if (isPrivate || mentioned || replyToMe) {
    prompt = text.replace(new RegExp(`@${me}`, "ig"), "").trim();
    if (replyToMe && msg.reply_to_message?.text) {
      prompt = `Ini balasan/teguran Yunus atas pesanmu sebelumnya:\n"""${msg.reply_to_message.text.slice(0, 3000)}"""\n\nPesan Yunus: ${prompt}`;
    }
  }
  if (!prompt) return;
  if (!pakaiApi(env)) return send(env, msg.chat.id, PINDAH, msg.message_id);

  await tg(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" });
  try {
    await send(env, msg.chat.id, await askClaude(env, msg.chat.id, prompt), msg.message_id);
  } catch (e) {
    console.error(e);
    const detail = e instanceof Anthropic.APIError ? `${e.status ?? ""} ${e.message}` : String(e);
    await send(env, msg.chat.id, `Maaf, lagi error nyambung ke AI. Coba lagi bentar ya.\n\nDetail: ${detail.slice(0, 300)}`, msg.message_id);
  }
}

// Shorts harian: karyawan upload video mentah ke Drive "03 Bahan Mentah/Shorts Harian".
async function handleShorts(env: Env, msg: TgMessage, cmd: string, arg: string) {
  if (!(await driveSiap(env))) return send(env, msg.chat.id, "Drive belum disambungin. Ketik /sambungdrive dulu.", msg.message_id);
  try {
    const folderId = await findOrCreateFolder(env, BAHAN_MENTAH_ID, SHORTS_HARIAN);
    const link = `https://drive.google.com/drive/folders/${folderId}`;
    if (cmd === "aksesshorts") {
      if (!bolehApprove(env, msg.from?.id)) return send(env, msg.chat.id, "Cuma Yunus yang bisa ngasih akses folder.", msg.message_id);
      const email = arg.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(env, msg.chat.id, "Tulis email Google karyawannya, misal: /aksesshorts budi@gmail.com", msg.message_id);
      await bagiFolder(env, folderId, email);
      return send(env, msg.chat.id, `✅ ${email} sekarang bisa upload ke folder Shorts Harian (dia dapet email undangan dari Google Drive).\n${link}\n\n${CARA_UPLOAD}`, msg.message_id);
    }
    const q = await antrianShorts(env, BAHAN_MENTAH_ID);
    const hariIni = (await env.KONTEN_KV.get(kunciShortHariIni())) ? "✅ udah ada" : "belum ada";
    return send(
      env,
      msg.chat.id,
      `📹 Shorts harian\nHari ini: ${hariIni}\nVideo mentah nunggu diedit: ${q.mentah}\nUdah diedit, antri preview: ${q.siap}\n\nFolder upload karyawan:\n${link}\n\n${CARA_UPLOAD}`,
      msg.message_id,
    );
  } catch (e) {
    return send(env, msg.chat.id, `❌ ${e instanceof Error ? e.message : String(e)}`, msg.message_id);
  }
}

const CARA_UPLOAD = `Cara upload (dari HP):
1. Buka app Google Drive > folder "Shorts Harian"
2. Pencet + > Upload > pilih video
3. Biar caption-nya pas, ganti nama file jadi keterangannya, misal "survei villa CH 107" atau "tamu dateng ke kantor" (opsional)
1 video = 1 Short. Robot edit tiap 2 jam (9:16, logo, maks 60 detik), preview masuk grup, tayang setelah Yunus pencet ✅. Maks 1 Short per hari, sisanya antri buat besok.`;

// 15:00 WIB: kalau hari ini belum ada Short yang dipreview, ingetin grup.
async function ingetinShorts(env: Env) {
  const chat = grupId(env);
  if (!chat || !(await driveSiap(env)) || (await env.KONTEN_KV.get(kunciShortHariIni()))) return;
  const q = await antrianShorts(env, BAHAN_MENTAH_ID);
  if (q.mentah || q.siap) return; // ada yang lagi diedit / antri, nanti juga nongol
  const folderId = await findOrCreateFolder(env, BAHAN_MENTAH_ID, SHORTS_HARIAN);
  await send(
    env,
    chat,
    `📹 Hari ini belum ada video buat YouTube Shorts. Ada momen apa hari ini? (orang survei villa, tamu dateng ke kantor, beres-beres villa...)\nUpload video mentahnya ke folder Shorts Harian ya:\nhttps://drive.google.com/drive/folders/${folderId}`,
  );
}

async function handleIklan(env: Env, msg: TgMessage, arg: string) {
  try {
    if (/akun/i.test(arg)) {
      const list = await akunIklan(env);
      return send(env, msg.chat.id, `✅ Akun iklan kesambung:\n${list.map((a) => `• ${a.name} (${a.id}, ${a.currency})`).join("\n")}`, msg.message_id);
    }
    const p = parsePeriode(arg);
    await tg(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" });
    await send(env, msg.chat.id, await laporan(env, p), msg.message_id);
  } catch (e) {
    await send(env, msg.chat.id, `❌ ${e instanceof Error ? e.message : String(e)}`, msg.message_id);
  }
}

function chatLaporan(env: Env): number | null {
  if (env.IKLAN_CHAT) return Number(env.IKLAN_CHAT);
  const all = [...ids(env.TG_ALLOWED_CHATS)];
  const c = all.find((x) => x.startsWith("-")) ?? all[0];
  return c ? Number(c) : null;
}

async function laporanIklanTerjadwal(env: Env, senin: boolean) {
  const chat = chatLaporan(env);
  if (!chat || !env.META_ADS_TOKEN) return;
  for (const p of senin ? (["yesterday", "last_7d"] as const) : (["yesterday"] as const)) {
    try {
      await send(env, chat, `🗞 Laporan iklan ${LABEL[p]}\n\n${await laporan(env, p)}`);
    } catch (e) {
      await send(env, chat, `❌ Laporan iklan ${LABEL[p]} gagal: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// ===== Perintah dari Claude di project chat =====
// Dipanggil lewat GitHub Actions "perintah.yml" (workflow_dispatch) -> POST /api/perintah.
// Posting tetap cuma jalan kalau Yunus udah bilang oke di chat; Claude yang manggil aksi "posting".
const AKSI = {
  antrian: "draft posting yang nunggu approve + antrian Shorts",
  cekdrive: "cek folder Drive 04 Siap Posting sekarang (bikin draft baru, caption kosong kalau nggak ada file caption)",
  draft: "{id} detail 1 draft",
  caption: "{id, caption} ganti caption draft",
  posting: "{id, caption?} POSTING draft (cuma setelah Yunus oke di chat)",
  batal: "{id} batalin draft (folder Drive pindah ke Batal)",
  shorts: "status Shorts harian + link folder upload",
  aksesshorts: "{email} kasih karyawan akses upload folder Shorts Harian",
  akun: "cek akun IG/FB/Threads/YouTube/TikTok",
  iklan: "{periode: today|yesterday|last_7d|last_30d} angka iklan Meta (mentah, saran ditulis Claude)",
  iklanakun: "akun iklan yang kesambung",
  iklanaset: "upload gambar/video dari repo ke library akun iklan Meta (cuma library, nggak bikin iklan): {\"urls\":[...]}",
  kirimgrup: "{text} kirim pesan ke grup Telegram Kantor PGV",
};

const pesanError = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function ringkasDraft(env: Env, d: Draft) {
  return {
    id: d.id,
    status: d.status,
    jenis: d.short ? `short (${d.kind})` : d.kind,
    tujuan: await labelTujuan(env, d).catch(() => "?"),
    caption: d.caption,
    bahan: d.bahan,
    folder: d.driveFolderId ? `https://drive.google.com/drive/folders/${d.driveFolderId}` : undefined,
    file: d.src === "drive" ? `https://drive.google.com/file/d/${d.fileId}/view` : undefined,
    thumb: d.thumbId ? `https://drive.google.com/file/d/${d.thumbId}/view` : undefined,
    dibuat: d.dibuat ? new Date(d.dibuat).toISOString() : undefined,
    hasil: d.hasil,
  };
}

async function semuaDraft(env: Env): Promise<Draft[]> {
  const out: Draft[] = [];
  let cursor: string | undefined;
  do {
    const l = await env.KONTEN_KV.list({ prefix: "post:", cursor });
    for (const k of l.keys) {
      const v = await env.KONTEN_KV.get(k.name);
      if (v) out.push(JSON.parse(v) as Draft);
    }
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  return out;
}

async function ambilDraft(env: Env, id: unknown) {
  const d = typeof id === "string" && id ? await getDraft(env, id.replace(/^#/, "")) : null;
  if (!d) throw new Error(`draft "${id}" nggak ketemu`);
  return d;
}

async function perintah(env: Env, b: Record<string, unknown>, origin: string): Promise<unknown> {
  const aksi = String(b.aksi ?? "bantuan");
  switch (aksi) {
    case "antrian":
    case "cekdrive": {
      const baru = aksi === "cekdrive" && (await driveSiap(env)) ? await jalanCekDrive(env) : 0;
      const semua = await semuaDraft(env);
      const nunggu = semua.filter((d) => d.status === "menunggu" || d.status === "proses").sort((a, z) => (a.dibuat ?? 0) - (z.dibuat ?? 0));
      const shorts = (await driveSiap(env)) ? await antrianShorts(env, BAHAN_MENTAH_ID).catch((e) => ({ error: pesanError(e) })) : "Drive belum nyambung";
      return {
        ok: true,
        ...(aksi === "cekdrive" ? { draft_baru: baru } : {}),
        menunggu: await Promise.all(nunggu.map((d) => ringkasDraft(env, d))),
        shorts,
        short_hari_ini: Boolean(await env.KONTEN_KV.get(kunciShortHariIni())),
      };
    }
    case "draft":
    case "status":
      return { ok: true, draft: await ringkasDraft(env, await ambilDraft(env, b.id)) };
    case "caption": {
      const d = await ambilDraft(env, b.id);
      if (d.status !== "menunggu") throw new Error(`draft ini udah ${d.status}`);
      const c = String(b.caption ?? "").trim();
      if (!c) throw new Error("caption kosong");
      d.caption = c.slice(0, 2200);
      await saveDraft(env, d);
      return { ok: true, draft: await ringkasDraft(env, d) };
    }
    case "posting": {
      const d = await ambilDraft(env, b.id);
      if (d.status !== "menunggu") throw new Error(`draft ini udah ${d.status}`);
      if (typeof b.caption === "string" && b.caption.trim()) d.caption = b.caption.trim().slice(0, 2200);
      if (!d.caption.trim()) throw new Error("caption masih kosong, isi dulu");
      d.status = "proses";
      await saveDraft(env, d);
      await env.KONTEN_FLOW.create({ id: `posting-${d.id}-${Date.now()}`, params: { job: "posting", draftId: d.id, origin } });
      return { ok: true, pesan: `Lagi posting ke ${await labelTujuan(env, d)}. Cek hasilnya pakai aksi "status" 1-5 menit lagi.` };
    }
    case "batal": {
      const d = await ambilDraft(env, b.id);
      if (d.status !== "menunggu") throw new Error(`draft ini udah ${d.status}`);
      d.status = "batal";
      await saveDraft(env, d);
      if (d.src === "drive" && d.driveFolderId) await arsipkan(env, d.driveFolderId, FOLDER_BATAL).catch(console.error);
      return { ok: true, pesan: "Draft dibatalin." };
    }
    case "shorts":
    case "aksesshorts": {
      if (!(await driveSiap(env))) throw new Error("Drive belum disambungin (/sambungdrive di Telegram)");
      const folderId = await findOrCreateFolder(env, BAHAN_MENTAH_ID, SHORTS_HARIAN);
      const link = `https://drive.google.com/drive/folders/${folderId}`;
      if (aksi === "aksesshorts") {
        const email = String(b.email ?? "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("email nggak valid");
        await bagiFolder(env, folderId, email);
        return { ok: true, pesan: `${email} sekarang bisa upload ke folder Shorts Harian`, link };
      }
      return { ok: true, antrian: await antrianShorts(env, BAHAN_MENTAH_ID), short_hari_ini: Boolean(await env.KONTEN_KV.get(kunciShortHariIni())), link };
    }
    case "akun": {
      const cek = async (siap: boolean, fn: () => Promise<string>) => {
        if (!siap) return "belum disambungin";
        try {
          return `✅ ${await fn()}`;
        } catch (e) {
          return `❌ ${pesanError(e)}`;
        }
      };
      return {
        ok: true,
        meta: await cek(true, async () => {
          const a = await akunMeta(env);
          return `FB ${a.pageName}, IG ${a.igUser ? "@" + a.igUser : "belum kesambung"}`;
        }),
        threads: await cek(!!env.THREADS_TOKEN, async () => "@" + (await akunThreads(env))),
        youtube: await cek(await youtubeSiap(env), () => akunYouTube(env)),
        tiktok: await cek(await tiktokSiap(env), () => akunTikTok(env)),
        drive: (await driveSiap(env)) ? "✅" : "belum disambungin",
      };
    }
    case "iklan": {
      const p = String(b.periode ?? "yesterday");
      const periode = (["today", "yesterday", "last_7d", "last_30d"].includes(p) ? p : parsePeriode(p)) as Parameters<typeof ringkasan>[1];
      return { ok: true, periode, ...(await ringkasan(env, periode)) };
    }
    case "iklanakun":
      return { ok: true, akun: await akunIklan(env) };
    case "iklanaset": {
      // {"urls":["https://raw.githubusercontent.com/puncakgovillas/karyawan-ai-konten/..."]} -> upload ke library akun iklan
      const urls: string[] = Array.isArray(b.urls) ? b.urls.map(String) : [String(b.url ?? "")];
      const hasil = [];
      for (const u of urls.slice(0, 10)) {
        try {
          hasil.push({ url: u, ok: true, ...(await uploadAsetIklan(env, u)) });
        } catch (e) {
          hasil.push({ url: u, ok: false, error: pesanError(e) });
        }
      }
      return { ok: hasil.every((h) => h.ok), hasil };
    }
    case "kirimgrup": {
      const chat = grupId(env);
      const text = String(b.text ?? "").trim();
      if (!chat || !text) throw new Error("grup belum diatur / teks kosong");
      await send(env, chat, text.slice(0, 12000));
      return { ok: true };
    }
    default:
      return { ok: aksi === "bantuan", aksi: AKSI };
  }
}

const halaman = (t: string) =>
  new Response(`<meta charset=utf-8><meta name=viewport content="width=device-width"><h2>${t}</h2>`, { headers: { "content-type": "text/html; charset=utf-8" } });

export default {
  async scheduled(c: ScheduledController, env: Env) {
    // Tiap 30 menit: cek folder Drive 04 Siap Posting (di Workflow karena nulis caption pakai AI bisa lama).
    if (c.cron === CRON_DRIVE) {
      const jam = new Date(c.scheduledTime);
      if (jam.getUTCHours() === JAM_INGET_SHORTS_UTC && jam.getUTCMinutes() < 30) await ingetinShorts(env).catch(console.error);
      if (await driveSiap(env))
        await env.KONTEN_FLOW.create({ id: `drive-${c.scheduledTime}`, params: { job: "drive", origin: "https://konten.puncakgovillas.com" } });
      return;
    }
    // Tiap hari 08:00 WIB: riset konten harian (di Workflow karena web search bisa lama),
    // lalu laporan iklan kemarin (Senin ditambah rekap 7 hari).
    if (c.cron === CRON_IKLAN) {
      if (grupId(env) && pakaiApi(env))
        await env.KONTEN_FLOW.create({ id: `riset-${c.scheduledTime}`, params: { job: "riset", origin: "https://konten.puncakgovillas.com" } }).catch(console.error);
      return laporanIklanTerjadwal(env, new Date(c.scheduledTime).getUTCDay() === 1);
    }
    // Senin 08:00 WIB: perpanjang token Threads biar nggak kadaluarsa (berlaku 60 hari).
    if (env.THREADS_TOKEN) await threadsToken(env, true).catch(console.error);
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    // Laporan Karyawan AI PDF Villa -> grup Kantor PGV. Cuma bisa dipanggil lewat service binding dari Worker
    // website (puncakgovillas.com/api/bot/lapor, dijaga BOT_KEY): host "lapor.internal" nggak bisa dicapai dari internet.
    if (req.method === "POST" && url.hostname === "lapor.internal" && url.pathname === "/lapor") {
      const chat = grupId(env);
      if (!chat) return Response.json({ error: "grup belum diatur" }, { status: 503 });
      const b = await req.json<{ text?: string }>().catch(() => ({ text: "" }));
      const text = String(b.text ?? "").trim().slice(0, 8000);
      if (!text) return Response.json({ error: "laporan kosong" }, { status: 400 });
      await send(env, chat, text);
      return Response.json({ ok: true });
    }

    // Cadangan harian dari Worker website (cron 03:00 WIB) -> Google Drive "Backup PGV/<tanggal>". Cuma lewat service binding.
    if (req.method === "POST" && url.hostname === "lapor.internal" && url.pathname === "/backup") {
      try {
        const id = await simpanBackup(env, url.searchParams.get("tgl") ?? "", url.searchParams.get("nama") ?? "", await req.arrayBuffer());
        return Response.json({ ok: true, id });
      } catch (e) {
        return Response.json({ error: String((e as Error)?.message ?? e) }, { status: 500 });
      }
    }
    if (req.method === "POST" && url.hostname === "lapor.internal" && url.pathname === "/backup/foto") {
      try {
        return Response.json({ ok: true, id: await simpanFoto(env, url.searchParams.get("nama") ?? "", await req.arrayBuffer()) });
      } catch (e) {
        return Response.json({ error: String((e as Error)?.message ?? e) }, { status: 500 });
      }
    }
    if (req.method === "POST" && url.hostname === "lapor.internal" && url.pathname === "/backup/selesai") {
      const b = await req.json<{ tgl?: string; ok?: string[]; gagal?: string[] }>().catch(() => ({}) as { tgl?: string; ok?: string[]; gagal?: string[] });
      const tgl = String(b.tgl ?? "");
      let dibuang = 0, err = "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(tgl)) dibuang = await rapikanBackup(env, tgl).catch((e) => { err = String(e?.message ?? e); return 0; });
      const gagal = (b.gagal ?? []).concat(err ? ["rapikan: " + err] : []);
      await env.KONTEN_KV.put("backup:terakhir", JSON.stringify({ tgl, ok: b.ok ?? [], gagal, dibuang, at: new Date().toISOString() }));
      // Cuma lapor ke grup kalau ada yang gagal (biar nggak berisik tiap hari).
      const chat = grupId(env);
      if (gagal.length && chat) await send(env, chat, `⚠️ Backup harian ${tgl} ada yang gagal:\n- ${gagal.join("\n- ")}`.slice(0, 4000)).catch(() => {});
      return Response.json({ ok: true, dibuang });
    }

    // Perintah dari Claude di project chat (lewat GitHub Actions "perintah.yml"), dijaga EDITOR_KEY.
    if (req.method === "POST" && url.pathname === "/api/perintah") {
      if (!env.EDITOR_KEY || req.headers.get("x-editor-key") !== env.EDITOR_KEY) return new Response("forbidden", { status: 403 });
      const b = await req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
      try {
        return Response.json(await perintah(env, b, url.origin));
      } catch (e) {
        return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
      }
    }

    if (req.method === "GET" && url.pathname === "/tg/setup") {
      if (url.searchParams.get("key") !== env.TG_WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      const r = await tg(env, "setWebhook", {
        url: `${url.origin}/tg`,
        secret_token: await tgSecretToken(env),
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: true,
      });
      return Response.json(r);
    }

    if (req.method === "POST" && url.pathname === "/tg") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await tgSecretToken(env)))
        return new Response("forbidden", { status: 403 });
      const u = (await req.json()) as TgUpdate;
      const seenKey = `upd:${u.update_id}`;
      if (await env.KONTEN_KV.get(seenKey)) return new Response("ok");
      await env.KONTEN_KV.put(seenKey, "1", { expirationTtl: 60 * 60 * 24 });
      // Jawaban AI bisa > 30 detik (batas waitUntil), jadi dikerjain di Workflow.
      await env.KONTEN_FLOW.create({ id: `upd-${u.update_id}`, params: { u, origin: url.origin } });
      return new Response("ok");
    }

    if (req.method === "GET" && url.pathname === "/google/login") {
      const state = url.searchParams.get("state") ?? "";
      if (!(await env.KONTEN_KV.get(`google:state:${state}`))) return new Response("Link kadaluarsa, ketik /sambungdrive lagi.", { status: 403 });
      const lay = (await env.KONTEN_KV.get(`google:state:${state}`))?.split("|")[1];
      return Response.redirect(googleLoginUrl(env, url.origin, state, lay === "youtube" ? "youtube" : "drive"), 302);
    }

    if (req.method === "GET" && url.pathname === "/google/callback") {
      const state = url.searchParams.get("state") ?? "";
      const isi = await env.KONTEN_KV.get(`google:state:${state}`);
      if (!isi) return new Response("Link kadaluarsa, ketik /sambungdrive lagi.", { status: 403 });
      await env.KONTEN_KV.delete(`google:state:${state}`);
      const [chat, lay] = isi.split("|");
      const layanan: Layanan = lay === "youtube" ? "youtube" : "drive";
      try {
        await simpanLoginGoogle(env, url.origin, url.searchParams.get("code") ?? "", layanan);
      } catch (e) {
        return halaman(`❌ ${e instanceof Error ? e.message : String(e)}`);
      }
      if (layanan === "youtube") {
        const ch = await akunYouTube(env).catch((e) => `(channel nggak kebaca: ${e instanceof Error ? e.message : e})`);
        ctx.waitUntil(send(env, Number(chat), `✅ YouTube udah nyambung: ${ch}. Video yang di-✅ bakal ikut tayang di YouTube Shorts.`));
        return halaman("✅ YouTube udah nyambung ke PGV Konten. Tab ini boleh ditutup.");
      }
      ctx.waitUntil(send(env, Number(chat), "✅ Google Drive udah nyambung. Coba /cekdrive."));
      return halaman("✅ Google Drive udah nyambung ke PGV Konten. Tab ini boleh ditutup.");
    }

    if (req.method === "GET" && url.pathname === "/tiktok/login") {
      const state = url.searchParams.get("state") ?? "";
      if (!(await env.KONTEN_KV.get(`tiktok:state:${state}`))) return new Response("Link kadaluarsa, ketik /sambungtiktok lagi.", { status: 403 });
      return Response.redirect(tiktokLoginUrl(env, url.origin, state), 302);
    }

    if (req.method === "GET" && url.pathname === "/tiktok/callback") {
      const state = url.searchParams.get("state") ?? "";
      const chat = await env.KONTEN_KV.get(`tiktok:state:${state}`);
      if (!chat) return new Response("Link kadaluarsa, ketik /sambungtiktok lagi.", { status: 403 });
      await env.KONTEN_KV.delete(`tiktok:state:${state}`);
      if (url.searchParams.get("error")) return halaman(`❌ TikTok: ${url.searchParams.get("error_description") ?? url.searchParams.get("error")}`);
      try {
        await simpanLoginTikTok(env, url.origin, url.searchParams.get("code") ?? "");
      } catch (e) {
        return halaman(`❌ ${e instanceof Error ? e.message : String(e)}`);
      }
      const akun = await akunTikTok(env).catch(() => "");
      ctx.waitUntil(send(env, Number(chat), `✅ TikTok udah nyambung${akun ? ": " + akun : ""}.`));
      return halaman("✅ TikTok udah nyambung ke PGV Konten. Tab ini boleh ditutup.");
    }

    // Mesin editor (GitHub Actions) minta access token Drive. Dilindungi EDITOR_KEY.
    if (req.method === "POST" && url.pathname === "/google/token") {
      const key = req.headers.get("x-editor-key") ?? "";
      if (!env.EDITOR_KEY || key !== env.EDITOR_KEY) return new Response("forbidden", { status: 403 });
      try {
        return Response.json({ access_token: await driveToken(env) });
      } catch (e) {
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 503 });
      }
    }

    if (req.method === "GET" && url.pathname.startsWith("/media/"))
      return serveMedia(env, url.pathname.slice(7), url.searchParams.get("sig"), Number(url.searchParams.get("i") ?? 0));

    if (req.method === "GET" && url.pathname === "/privacy")
      return new Response(
        `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Kebijakan Privasi PGV Bot</title>
<body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.6">
<h1>Kebijakan Privasi PGV Bot</h1>
<p>PGV Bot adalah alat internal PuncakGoVillas untuk mengelola konten media sosial milik PuncakGoVillas sendiri.</p>
<p>Akses Google Drive dipakai hanya untuk membaca bahan foto/video di folder konten PuncakGoVillas, menyimpan hasil edit, dan memindahkan file yang sudah diproses. Data tidak dijual, tidak dibagikan ke pihak ketiga, dan tidak dipakai untuk iklan.</p>
<p>Akses YouTube dan TikTok dipakai hanya untuk mengunggah video milik PuncakGoVillas ke akun PuncakGoVillas sendiri, setelah disetujui pemilik akun, dan membaca nama akun untuk pengecekan. PGV Bot tidak membaca data penonton, pesan, atau akun orang lain.</p>
<p>Token akses disimpan terenkripsi di infrastruktur Cloudflare milik PuncakGoVillas dan bisa dicabut kapan saja lewat myaccount.google.com/permissions (Google/YouTube) atau pengaturan Keamanan > Aplikasi di TikTok.</p>
<p>Kontak: WhatsApp 088 9393 9090 / Instagram @puncakgovillas.</p></body>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );

    if (req.method === "GET" && url.pathname === "/terms")
      return new Response(
        `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Ketentuan Layanan PGV Bot</title>
<body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.6">
<h1>Ketentuan Layanan PGV Bot</h1>
<p>PGV Bot adalah alat internal PuncakGoVillas, bukan layanan publik. Hanya tim PuncakGoVillas yang memakainya untuk mengunggah konten ke akun media sosial PuncakGoVillas sendiri.</p>
<p>Setiap unggahan wajib disetujui pemilik akun sebelum dikirim. Konten yang diunggah adalah milik PuncakGoVillas dan mengikuti ketentuan masing-masing platform (Instagram, Facebook, Threads, YouTube, TikTok).</p>
<p>Akses bisa dicabut kapan saja oleh pemilik akun. Lihat juga <a href="/privacy">Kebijakan Privasi</a>.</p>
<p>Kontak: WhatsApp 088 9393 9090 / Instagram @puncakgovillas.</p></body>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );

    return new Response("PGV Konten aktif");
  },
};

export class KontenFlow extends WorkflowEntrypoint<Env, FlowParams> {
  async run(event: WorkflowEvent<FlowParams>, step: WorkflowStep) {
    await step.do("jawab", { retries: { limit: 0, delay: 1000 }, timeout: "15 minutes" }, async () => {
      if (event.payload.job === "riset") {
        await jalanRiset(this.env, grupId(this.env));
        return "ok";
      }
      if (event.payload.job === "posting" && event.payload.draftId) {
        const d = await getDraft(this.env, event.payload.draftId);
        if (d?.status === "proses") await jalankanPosting(this.env, d, event.payload.origin);
        return "ok";
      }
      if (event.payload.job === "drive") {
        await jalanCekDrive(this.env);
        return "ok";
      }
      if (event.payload.u) await handle(this.env, event.payload.u, event.payload.origin ?? "https://konten.puncakgovillas.com");
      return "ok";
    });
  }
}
