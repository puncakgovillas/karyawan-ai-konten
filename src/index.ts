import Anthropic from "@anthropic-ai/sdk";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { KNOWLEDGE } from "./knowledge";

export interface Env {
  TG_BOT_TOKEN: string;
  TG_WEBHOOK_SECRET: string;
  TG_ALLOWED_CHATS: string; // chat id pribadi & grup, dipisah koma
  TG_ALLOWED_USERS?: string; // opsional: user id yang boleh merintah, dipisah koma
  ANTHROPIC_API_KEY: string;
  KONTEN_KV: KVNamespace;
  KONTEN_FLOW: Workflow<{ u: TgUpdate }>;
}

const MODEL = "claude-opus-5-5";
const COMMANDS = ["ide", "tulis", "konten", "start", "id", "bantuan"];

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
};
type TgUpdate = { update_id: number; message?: TgMessage };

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

const HELP = `Halo, aku PGV Konten 👋
/ide <brief> : kasih ide & angle konten (pakai riset tren)
/tulis <topik> : tulis paket konten (script video, carousel, post panjang, thread, caption)
/konten <apa aja> : tanya / suruh apa aja soal konten
Di grup, mention aku atau reply pesanku buat negur/revisi.
/id : lihat chat ID`;

async function handle(env: Env, u: TgUpdate) {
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
    if (!cmd.arg) return send(env, msg.chat.id, `Tulis sesuatu setelah /${cmd.cmd} ya.\n\n${HELP}`, msg.message_id);
    if (cmd.cmd === "ide") prompt = `Kasih 5-7 ide konten + angle + hook 3 detik pertama + referensi viral (link asli) untuk: ${cmd.arg}`;
    else if (cmd.cmd === "tulis") prompt = `Tulis paket konten lengkap untuk topik ini: ${cmd.arg}\nIsi: script video 15-45 detik (hook, adegan, teks layar, VO, saran audio, shot list), carousel 5-8 slide, post panjang 120-250 kata, thread 4-7 bagian, caption IG & TikTok + hashtag + CTA WA.`;
    else prompt = cmd.arg;
  } else if (isPrivate || mentioned || replyToMe) {
    prompt = text.replace(new RegExp(`@${me}`, "ig"), "").trim();
    if (replyToMe && msg.reply_to_message?.text) {
      prompt = `Ini balasan/teguran Yunus atas pesanmu sebelumnya:\n"""${msg.reply_to_message.text.slice(0, 3000)}"""\n\nPesan Yunus: ${prompt}`;
    }
  }
  if (!prompt) return;

  await tg(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" });
  try {
    await send(env, msg.chat.id, await askClaude(env, msg.chat.id, prompt), msg.message_id);
  } catch (e) {
    console.error(e);
    const detail = e instanceof Anthropic.APIError ? `${e.status ?? ""} ${e.message}` : String(e);
    await send(env, msg.chat.id, `Maaf, lagi error nyambung ke AI. Coba lagi bentar ya.\n\nDetail: ${detail.slice(0, 300)}`, msg.message_id);
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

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
      await env.KONTEN_FLOW.create({ id: `upd-${u.update_id}`, params: { u } });
      return new Response("ok");
    }

    return new Response("PGV Konten aktif");
  },
};

export class KontenFlow extends WorkflowEntrypoint<Env, { u: TgUpdate }> {
  async run(event: WorkflowEvent<{ u: TgUpdate }>, step: WorkflowStep) {
    await step.do("jawab", { retries: { limit: 0, delay: 1000 }, timeout: "10 minutes" }, async () => {
      await handle(this.env, event.payload.u);
      return "ok";
    });
  }
}
