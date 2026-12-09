// Karyawan AI "Admin CS" WhatsApp: bales chat calon tamu lewat WhatsApp Business API RESMI
// (Meta Cloud API langsung, atau 360dialog buat nomor coexistence). Nggak pakai Fonnte/WA Web biar nomor aman.
//
// Alur: Meta/360dialog -> POST /wa (webhook) -> simpan pesan -> Workflow (tunggu 8 detik, gabung bubble beruntun)
//       -> Claude (pakai data villa website) -> balas ke tamu. Nggak pakai cron.
//
// Pengaman anti-banned:
// - Cuma MEMBALAS chat yang masuk (di jendela 24 jam). Nggak pernah kirim duluan / blast.
// - Mode default "mati". Ganti lewat Telegram: /wabot uji | aktif | mati.
// - Kalau admin bales sendiri dari app WA Business (coexistence), bot diam di chat itu WA_JEDA_JAM jam.
// - Bot oper ke admin (lapor grup Telegram) buat booking/DP/nego/komplain/minta orang/kirim foto.
// - Batas balasan bot per nomor per hari, pesan lama (> 15 menit) nggak dibales.
import Anthropic from "@anthropic-ai/sdk";
import { KNOWLEDGE } from "./knowledge";
import { aturanUmum, cariVilla, detailVilla, hariIniWIB } from "./wa-harga";

export interface WaEnv {
  ANTHROPIC_API_KEY: string;
  KONTEN_KV: KVNamespace;
  WA_TOKEN?: string; // Meta: token System User (whatsapp_business_messaging). 360dialog: API key (D360-API-KEY)
  WA_PHONE_ID?: string; // Meta: Phone number ID. Nggak dipakai di 360dialog
  WA_PROVIDER?: string; // "meta" (default) | "360dialog"
  WA_VERIFY_TOKEN?: string; // token bebas buat verifikasi webhook (+ ?k= kalau nggak ada WA_APP_SECRET)
  WA_APP_SECRET?: string; // Meta App Secret, buat cek tanda tangan X-Hub-Signature-256
  WA_MODE?: string; // default mode kalau belum diatur lewat /wabot: mati | uji | aktif
  WA_NOMOR_UJI?: string; // nomor yang dibales di mode uji, format 628xxx, pisah koma
  WA_MODEL?: string; // default claude-sonnet-5-5 (cepat & lebih hemat buat chat)
  WA_JEDA_JAM?: string; // berapa jam bot diam setelah admin bales manual / dioper (default 12)
  WA_GRAPH_VER?: string; // default v23.0
}

export type WaJob = { from: string; id: string };
type Lapor = (text: string) => Promise<unknown>;

const MAKS_BALAS_PER_HARI = 40;
const UMUR_PESAN_MAKS_DETIK = 15 * 60;
const HIST_MAKS = 20;

export type Mode = "mati" | "uji" | "aktif";
export async function waMode(env: WaEnv): Promise<Mode> {
  const m = ((await env.KONTEN_KV.get("wa:mode")) ?? env.WA_MODE ?? "mati").toLowerCase();
  return m === "aktif" || m === "uji" ? m : "mati";
}
export const setWaMode = (env: WaEnv, m: Mode) => env.KONTEN_KV.put("wa:mode", m);
const jedaJam = (env: WaEnv) => Math.max(1, Number(env.WA_JEDA_JAM ?? 12) || 12);
const nomorUji = (env: WaEnv) => new Set((env.WA_NOMOR_UJI ?? "").split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean));
const waLink = (n: string) => `https://wa.me/${n}`;

export async function jedaBot(env: WaEnv, nomor: string, jam = jedaJam(env)) {
  await env.KONTEN_KV.put(`wa:jeda:${nomor}`, String(Date.now()), { expirationTtl: Math.round(jam * 3600) });
}
export async function lanjutBot(env: WaEnv, nomor: string) {
  await env.KONTEN_KV.delete(`wa:jeda:${nomor.replace(/\D/g, "")}`);
}

// ---------- webhook ----------

/** GET /wa: verifikasi webhook dari Meta / 360dialog. */
export function waVerifikasi(url: URL, env: WaEnv): Response {
  const ok =
    url.searchParams.get("hub.mode") === "subscribe" && !!env.WA_VERIFY_TOKEN && url.searchParams.get("hub.verify_token") === env.WA_VERIFY_TOKEN;
  return ok ? new Response(url.searchParams.get("hub.challenge") ?? "") : new Response("forbidden", { status: 403 });
}

async function tandaTanganOk(env: WaEnv, raw: string, header: string | null, url: URL): Promise<boolean> {
  if (env.WA_APP_SECRET) {
    if (!header?.startsWith("sha256=")) return false;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WA_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
    const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return hex === header.slice(7);
  }
  // 360dialog nggak ngirim tanda tangan Meta: webhook-nya dipasang dengan ?k=WA_VERIFY_TOKEN.
  return !!env.WA_VERIFY_TOKEN && url.searchParams.get("k") === env.WA_VERIFY_TOKEN;
}

type WaMsg = {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
  button?: { text: string };
  image?: { caption?: string };
  document?: { caption?: string; filename?: string };
  video?: { caption?: string };
  location?: { name?: string; address?: string };
};

function isiPesan(m: WaMsg): { teks: string; media: boolean } | null {
  switch (m.type) {
    case "text":
      return { teks: m.text?.body ?? "", media: false };
    case "interactive":
      return { teks: m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "", media: false };
    case "button":
      return { teks: m.button?.text ?? "", media: false };
    case "image":
      return { teks: `[tamu kirim foto]${m.image?.caption ? " " + m.image.caption : ""}`, media: true };
    case "document":
      return { teks: `[tamu kirim dokumen ${m.document?.filename ?? ""}]${m.document?.caption ? " " + m.document.caption : ""}`, media: true };
    case "video":
      return { teks: `[tamu kirim video]${m.video?.caption ? " " + m.video.caption : ""}`, media: true };
    case "audio":
      return { teks: "[tamu kirim voice note]", media: true };
    case "location":
      return { teks: `[tamu kirim lokasi ${m.location?.name ?? ""} ${m.location?.address ?? ""}]`, media: false };
    default:
      return null; // sticker, reaction, dll: nggak usah dibales
  }
}

/** POST /wa: terima update. Balas 200 cepat, kerjaan berat di Workflow lewat buatJob. */
export async function waTerima(req: Request, url: URL, env: WaEnv, buatJob: (j: WaJob) => Promise<unknown>, lapor: Lapor): Promise<Response> {
  const raw = await req.text();
  if (!(await tandaTanganOk(env, raw, req.headers.get("X-Hub-Signature-256"), url))) return new Response("forbidden", { status: 403 });
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("ok");
  }
  const mode = await waMode(env);
  const uji = nomorUji(env);

  for (const entry of body.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      const v = ch.value ?? {};
      // Admin bales sendiri dari app WA Business (coexistence): bot minggir di chat itu.
      if (ch.field === "smb_message_echoes") {
        for (const e of v.message_echoes ?? []) if (e.to) await jedaBot(env, String(e.to));
        continue;
      }
      // Peringatan kualitas / status akun dari Meta: langsung lapor biar bisa cepat ditangani.
      if (ch.field === "phone_number_quality_update" || ch.field === "account_update" || ch.field === "account_alerts") {
        await lapor(`⚠️ WhatsApp Admin CS: update dari Meta (${ch.field})\n${JSON.stringify(v).slice(0, 1500)}`).catch(console.error);
        continue;
      }
      const nama: Record<string, string> = {};
      for (const c of v.contacts ?? []) if (c.wa_id) nama[c.wa_id] = c.profile?.name ?? "";
      for (const m of (v.messages ?? []) as WaMsg[]) {
        if (await env.KONTEN_KV.get(`wa:seen:${m.id}`)) continue;
        await env.KONTEN_KV.put(`wa:seen:${m.id}`, "1", { expirationTtl: 3 * 86400 });
        if (mode === "mati") continue;
        if (mode === "uji" && !uji.has(m.from)) continue;
        if (Date.now() / 1000 - Number(m.timestamp) > UMUR_PESAN_MAKS_DETIK) continue;
        const isi = isiPesan(m);
        if (!isi || !isi.teks.trim()) continue;
        const key = `wa:p:${m.from}`;
        const antre: any[] = JSON.parse((await env.KONTEN_KV.get(key)) ?? "[]");
        antre.push({ id: m.id, teks: isi.teks.slice(0, 2000), media: isi.media, nama: nama[m.from] ?? "" });
        await env.KONTEN_KV.put(key, JSON.stringify(antre.slice(-10)), { expirationTtl: 3600 });
        await buatJob({ from: m.from, id: m.id });
      }
    }
  }
  return new Response("ok");
}

// ---------- kirim ----------

async function waApi(env: WaEnv, payload: Record<string, unknown>) {
  const body = JSON.stringify({ messaging_product: "whatsapp", ...payload });
  const r =
    (env.WA_PROVIDER ?? "meta").toLowerCase() === "360dialog"
      ? await fetch("https://waba-v2.360dialog.io/messages", { method: "POST", headers: { "D360-API-KEY": env.WA_TOKEN ?? "", "content-type": "application/json" }, body })
      : await fetch(`https://graph.facebook.com/${env.WA_GRAPH_VER ?? "v23.0"}/${env.WA_PHONE_ID}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${env.WA_TOKEN}`, "content-type": "application/json" },
          body,
        });
  if (!r.ok) throw new Error(`WA API ${r.status}: ${(await r.text()).slice(0, 500)}`);
  return r.json<any>();
}

const tandaiDibaca = (env: WaEnv, id: string) => waApi(env, { status: "read", message_id: id, typing_indicator: { type: "text" } }).catch(console.error);
export const waKirimTeks = (env: WaEnv, to: string, teks: string) =>
  waApi(env, { recipient_type: "individual", to, type: "text", text: { body: teks.slice(0, 4000), preview_url: true } });

// ---------- otak ----------

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

function sistem(aturan: string) {
  const hari = hariIniWIB();
  return `Kamu "Admin PGV", asisten otomatis WhatsApp PuncakGoVillas (sewa villa di Puncak & Ciloto, Bogor). Website: https://puncakgovillas.com
Hari ini ${HARI[new Date(hari + "T00:00:00Z").getUTCDay()]}, ${hari} (WIB).

Gaya: ramah, sopan, panggil "Kak". Bahasa Indonesia santai-sopan. Ini chat WhatsApp: singkat (biasanya 2-6 baris), boleh *tebal* ala WA, emoji secukupnya, tanpa tabel/markdown/heading.

Tugasmu HANYA melayani calon tamu soal villa PGV: cari villa kosong sesuai tanggal, jumlah orang, dan budget; jelasin fasilitas, harga, aturan; kasih link villa di website; kumpulin data buat booking.
- Ketersediaan & harga WAJIB dari tool cari_villa / detail_villa. Jangan pernah ngarang harga, fasilitas, atau villa kosong.
- Kalau tamu belum kasih tanggal / jumlah orang, tanya dulu (sekalian tanya budget kalau perlu). Tanggal relatif ("besok", "Sabtu ini") ubah sendiri ke YYYY-MM-DD dari tanggal hari ini.
- Kasih maksimal 3 pilihan villa per balasan (nama, kamar, kapasitas, total harga, link), lalu tanya mau yang mana.
- Harga dari tool adalah harga per data website saat ini. Bilang ketersediaan final dikonfirmasi admin waktu booking.
- Aturan booking: DP 30% buat kunci tanggal, kalau batal DP hangus (tidak bisa refund).
- Kalau ditanya apakah kamu bot/manusia, jujur: asisten otomatis PGV, dan bisa disambungin ke admin.
- Pertanyaan di luar villa/liburan PGV (tugas sekolah, coding, politik, dll): tolak halus, balik ke urusan villa.

DILARANG (oper ke admin pakai tool oper_ke_admin):
- Kasih diskon/nego harga, janji refund, atau konfirmasi pembayaran/DP. Jangan kasih nomor rekening.
- Tamu udah pilih villa & tanggal dan mau booking/DP, minta rekening, kirim foto/bukti transfer/dokumen/voice note.
- Komplain, tamu marah, minta bicara dengan admin/orang, pertanyaan yang datanya nggak ada.
Sebelum oper, kalau bisa lengkapi dulu: nama, tanggal check-in/out, jumlah orang, villa pilihan. Setelah oper, bilang ke tamu admin akan lanjut sebentar lagi.

Aturan umum villa (dari website):
${aturan}

Info bisnis lain:
${KNOWLEDGE}`;
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: "cari_villa",
    description: "Cari villa PGV yang masih kosong di tanggal tertentu, dengan total harga. Pakai setiap kali tamu tanya villa kosong / harga untuk tanggal tertentu.",
    input_schema: {
      type: "object",
      properties: {
        checkin: { type: "string", description: "YYYY-MM-DD" },
        checkout: { type: "string", description: "YYYY-MM-DD, default checkin + 1 malam" },
        orang: { type: "integer", description: "jumlah tamu" },
        budget_per_malam: { type: "integer", description: "budget rupiah per malam kalau tamu sebut" },
        kamar_min: { type: "integer" },
        nama: { type: "string", description: "potongan nama villa kalau tamu nanya villa tertentu" },
      },
      required: ["checkin"],
    },
  },
  {
    name: "detail_villa",
    description: "Detail 1 villa: fasilitas, harga dasar per jenis malam, aturan, dan malam yang sudah terisi 60 hari ke depan.",
    input_schema: { type: "object", properties: { nama: { type: "string" } }, required: ["nama"] },
  },
  {
    name: "oper_ke_admin",
    description: "Serahkan chat ke admin manusia (bot berhenti membalas tamu ini). Pakai untuk booking/DP/rekening/bukti transfer, nego/diskon, komplain, minta admin, atau pertanyaan yang datanya tidak ada.",
    input_schema: {
      type: "object",
      properties: {
        alasan: { type: "string", description: "singkat, mis. 'mau booking', 'minta diskon', 'kirim bukti transfer'" },
        ringkasan: { type: "string", description: "nama tamu, tanggal, jumlah orang, villa pilihan, permintaan, apa yang sudah dijawab" },
      },
      required: ["alasan", "ringkasan"],
    },
  },
];

/** Dipanggil dari Workflow (setelah jeda 8 detik). Cuma job dari pesan TERAKHIR yang jalan, biar bubble beruntun dijawab sekali. */
export async function waProses(env: WaEnv, job: WaJob, lapor: Lapor) {
  const key = `wa:p:${job.from}`;
  const antre: { id: string; teks: string; media: boolean; nama: string }[] = JSON.parse((await env.KONTEN_KV.get(key)) ?? "[]");
  if (!antre.length || antre[antre.length - 1].id !== job.id) return; // ada pesan lebih baru, biar job itu yang jawab
  await env.KONTEN_KV.delete(key);

  const nomor = job.from;
  const nama = antre.find((a) => a.nama)?.nama ?? "";
  const teksTamu = antre.map((a) => a.teks).join("\n");
  const histKey = `wa:h:${nomor}`;
  const hist: Anthropic.MessageParam[] = JSON.parse((await env.KONTEN_KV.get(histKey)) ?? "[]");
  const simpanHist = (balas?: string) =>
    env.KONTEN_KV.put(
      histKey,
      JSON.stringify([...hist, { role: "user", content: teksTamu }, ...(balas ? [{ role: "assistant", content: balas }] : [])].slice(-HIST_MAKS)),
      { expirationTtl: 7 * 86400 },
    );

  // Admin lagi pegang chat ini: bot diam, cuma catat riwayat.
  if (await env.KONTEN_KV.get(`wa:jeda:${nomor}`)) return simpanHist();

  const hitKey = `wa:n:${nomor}:${hariIniWIB()}`;
  const n = Number((await env.KONTEN_KV.get(hitKey)) ?? 0);
  await tandaiDibaca(env, job.id);

  let oper: { alasan: string; ringkasan: string } | null = null;
  let balas = "";
  if (n >= MAKS_BALAS_PER_HARI) {
    oper = { alasan: `bot udah bales ${n}x hari ini`, ringkasan: teksTamu.slice(0, 500) };
    balas = "Kak, biar lebih jelas admin kami lanjutin langsung ya 🙏 Mohon ditunggu sebentar.";
  } else {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const aturan = await aturanUmum().catch(() => "");
    const messages: Anthropic.MessageParam[] = [
      ...hist,
      { role: "user", content: `${nama ? `[nama WA: ${nama}]\n` : ""}${teksTamu}${antre.some((a) => a.media) ? "\n[catatan sistem: tamu kirim media, oper ke admin]" : ""}` },
    ];
    for (let i = 0; i < 6; i++) {
      const res = await client.messages.create({ model: env.WA_MODEL ?? "claude-sonnet-5-5", max_tokens: 1200, system: sistem(aturan), tools: TOOLS, messages });
      messages.push({ role: "assistant", content: res.content });
      const pakai = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      if (!pakai.length || res.stop_reason !== "tool_use") {
        balas = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
        break;
      }
      const hasil: Anthropic.ToolResultBlockParam[] = [];
      for (const t of pakai) {
        const inp = t.input as any;
        let out: string;
        try {
          if (t.name === "cari_villa") out = await cariVilla(inp);
          else if (t.name === "detail_villa") out = await detailVilla(String(inp.nama ?? ""));
          else if (t.name === "oper_ke_admin") {
            oper = { alasan: String(inp.alasan ?? ""), ringkasan: String(inp.ringkasan ?? "") };
            out = "Sudah dioper ke admin. Sekarang tutup dengan 1 pesan singkat ke tamu bahwa admin akan lanjut sebentar lagi.";
          } else out = "tool tidak dikenal";
        } catch (e) {
          out = `Gagal: ${e instanceof Error ? e.message : String(e)}. Jangan ngarang; bilang ke tamu admin akan cek.`;
        }
        hasil.push({ type: "tool_result", tool_use_id: t.id, content: out });
      }
      messages.push({ role: "user", content: hasil });
    }
    if (!balas) {
      oper ??= { alasan: "bot nggak bisa jawab", ringkasan: teksTamu.slice(0, 500) };
      balas = "Kak, pertanyaannya kami teruskan ke admin ya, sebentar lagi dibalas 🙏";
    }
  }

  await waKirimTeks(env, nomor, balas);
  await env.KONTEN_KV.put(hitKey, String(n + 1), { expirationTtl: 2 * 86400 });
  await simpanHist(balas);

  if (oper) {
    await jedaBot(env, nomor);
    await lapor(
      `🙋 Admin CS WA: tamu perlu dibales admin\n` +
        `Tamu: ${nama || "-"} (+${nomor})\nAlasan: ${oper.alasan}\n\n${oper.ringkasan}\n\n` +
        `Chat terakhir tamu:\n${teksTamu.slice(0, 800)}\n\nBales dari app WA Business: ${waLink(nomor)}\n` +
        `Bot diam di chat ini ${jedaJam(env)} jam. Biar bot lanjut lagi: /wabot lanjut ${nomor}`,
    ).catch(console.error);
  }
}
