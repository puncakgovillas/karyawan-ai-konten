// Karyawan Iklan (tahap 1: cuma BACA). Laporan performa Meta Ads + saran singkat dari Claude.
// Pakai token terpisah META_ADS_TOKEN (izin ads_read; ads_management baru dipakai di tahap draft/eksekusi).
// Tahap ini TIDAK mengubah apa pun di akun iklan.

import Anthropic from "@anthropic-ai/sdk";

const GRAPH = "https://graph.facebook.com/v23.0";

export interface IklanEnv {
  META_ADS_TOKEN?: string;
  META_AD_ACCOUNT?: string; // opsional (secret), menimpa AKUN_IKLAN kalau diisi.
  AKUN_IKLAN?: string; // [vars] wrangler.toml: akun iklan yang dibaca, mis. act_458633309955132. Kosong = semua akun di token.
  ANTHROPIC_API_KEY: string;
  PAKAI_API?: string; // "1" = saran pakai Claude API; selain itu saran ditulis Claude di project chat
}

export type Periode = "today" | "yesterday" | "last_7d" | "last_30d";
export const LABEL: Record<Periode, string> = {
  today: "hari ini",
  yesterday: "kemarin",
  last_7d: "7 hari terakhir",
  last_30d: "30 hari terakhir",
};

async function get(path: string, params: Record<string, string>) {
  const r = await fetch(`${GRAPH}/${path}?${new URLSearchParams(params)}`);
  const j = await r.json<any>();
  if (j.error) throw new Error(`Meta: ${j.error.message}`);
  return j;
}

type Akun = { id: string; name: string; currency: string; status: number };

export async function akunIklan(env: IklanEnv): Promise<Akun[]> {
  if (!env.META_ADS_TOKEN) throw new Error("META_ADS_TOKEN belum diisi di Cloudflare (Worker karyawan-ai-konten).");
  const t = env.META_ADS_TOKEN;
  const pilih = (env.META_AD_ACCOUNT || env.AKUN_IKLAN || "").trim();
  if (pilih) {
    const id = pilih.startsWith("act_") ? pilih : `act_${pilih}`;
    try {
      const a = await get(id, { fields: "id,name,currency,account_status", access_token: t });
      return [{ id: a.id, name: a.name, currency: a.currency, status: a.account_status }];
    } catch (e) {
      // Biasanya: system user belum dikasih akses ke akun ini. Kasih tau akun mana yang kebaca token.
      let bisa = "";
      try {
        const j = await get("me/adaccounts", { fields: "id,name", limit: "50", access_token: t });
        bisa = (j.data ?? []).map((x: any) => `${x.name} (${x.id})`).join(", ");
      } catch {}
      throw new Error(
        `Token iklan belum bisa baca akun ${id}. Tambahin akun itu ke system user pgv-bot ` +
          `(Business Settings > Pengguna sistem > pgv-bot > Tetapkan aset > Akun iklan, izin lihat performa).` +
          (bisa ? ` Yang kebaca sekarang: ${bisa}.` : "") +
          ` Detail: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  const j = await get("me/adaccounts", { fields: "id,name,currency,account_status", limit: "50", access_token: t });
  const list: Akun[] = (j.data ?? []).map((a: any) => ({ id: a.id, name: a.name, currency: a.currency, status: a.account_status }));
  if (!list.length) throw new Error("Token iklan belum punya akses ke akun iklan mana pun. Cek Tetapkan Aset di system user.");
  return list;
}

type Baris = {
  kampanye: string;
  status?: string;
  spend: number;
  impresi: number;
  jangkauan: number;
  klik: number;
  ctr: number;
  cpc: number;
  chat: number; // percakapan WA/Messenger/IG DM yang dimulai
  hasilLain: Record<string, number>;
};

const CHAT_TYPES = [
  "onsite_conversion.messaging_conversation_started_7d",
  "onsite_conversion.total_messaging_connection",
];
const LAIN_TYPES: Record<string, string> = {
  link_click: "klik link",
  landing_page_view: "lihat landing page",
  lead: "lead",
  "onsite_conversion.post_engagement": "interaksi post",
  video_view: "view video",
};

function aksi(actions: any[] | undefined, type: string) {
  const a = actions?.find((x) => x.action_type === type);
  return a ? Number(a.value) : 0;
}

async function dataKampanye(env: IklanEnv, akun: Akun, p: Periode): Promise<Baris[]> {
  const j = await get(`${akun.id}/insights`, {
    level: "campaign",
    date_preset: p === "last_7d" ? "last_7d" : p === "last_30d" ? "last_30d" : p,
    fields: "campaign_id,campaign_name,spend,impressions,reach,clicks,ctr,cpc,actions",
    limit: "100",
    access_token: env.META_ADS_TOKEN!,
  });
  return (j.data ?? []).map((r: any) => {
    let chat = 0;
    for (const t of CHAT_TYPES) chat = Math.max(chat, aksi(r.actions, t));
    const hasilLain: Record<string, number> = {};
    for (const [t, l] of Object.entries(LAIN_TYPES)) {
      const v = aksi(r.actions, t);
      if (v) hasilLain[l] = v;
    }
    return {
      kampanye: r.campaign_name,
      spend: Number(r.spend ?? 0),
      impresi: Number(r.impressions ?? 0),
      jangkauan: Number(r.reach ?? 0),
      klik: Number(r.clicks ?? 0),
      ctr: Number(r.ctr ?? 0),
      cpc: Number(r.cpc ?? 0),
      chat,
      hasilLain,
    };
  });
}

const rp = (n: number, cur: string) =>
  cur === "IDR" ? `Rp${Math.round(n).toLocaleString("id-ID")}` : `${n.toFixed(2)} ${cur}`;
const num = (n: number) => Math.round(n).toLocaleString("id-ID");

export async function ringkasan(env: IklanEnv, p: Periode): Promise<{ teks: string; data: unknown }> {
  const akunList = await akunIklan(env);
  const bagian: string[] = [];
  const mentah: unknown[] = [];
  for (const a of akunList) {
    const rows = (await dataKampanye(env, a, p)).sort((x, y) => y.spend - x.spend);
    mentah.push({ akun: a.name, mata_uang: a.currency, kampanye: rows });
    if (!rows.length) {
      bagian.push(`📊 ${a.name}\nNggak ada iklan yang jalan ${LABEL[p]}.`);
      continue;
    }
    const tot = rows.reduce(
      (s, r) => ({ spend: s.spend + r.spend, impresi: s.impresi + r.impresi, klik: s.klik + r.klik, chat: s.chat + r.chat }),
      { spend: 0, impresi: 0, klik: 0, chat: 0 },
    );
    const lines = [
      `📊 ${a.name} (${LABEL[p]})`,
      `Total spend ${rp(tot.spend, a.currency)} · ${num(tot.impresi)} tayangan · ${num(tot.klik)} klik` +
        (tot.chat ? ` · ${num(tot.chat)} chat masuk (≈${rp(tot.spend / tot.chat, a.currency)}/chat)` : ""),
      "",
    ];
    for (const r of rows.slice(0, 10)) {
      const lain = Object.entries(r.hasilLain).map(([k, v]) => `${num(v)} ${k}`).join(", ");
      lines.push(
        `• ${r.kampanye}\n  ${rp(r.spend, a.currency)} · CTR ${r.ctr.toFixed(2)}% · CPC ${rp(r.cpc, a.currency)}` +
          (r.chat ? ` · ${num(r.chat)} chat` : "") +
          (lain ? `\n  ${lain}` : ""),
      );
    }
    if (rows.length > 10) lines.push(`…dan ${rows.length - 10} kampanye lain`);
    bagian.push(lines.join("\n"));
  }
  return { teks: bagian.join("\n\n"), data: mentah };
}

const SYSTEM = `Kamu "Analis Iklan PGV", karyawan AI yang ngurus iklan Meta (FB/IG) PuncakGoVillas (sewa villa di Puncak).
Bosmu Yunus. Bahasa Indonesia santai, singkat (chat Telegram, teks biasa tanpa tabel/markdown).
Tugasmu sekarang cuma MEMBACA dan MENYARANKAN. Kamu tidak bisa mengubah iklan, budget, atau bikin kampanye.
Tujuan bisnis utama: chat WA masuk (calon tamu nanya/booking villa). Ukur dari biaya per chat, CTR, CPC.
Aturan:
- Pakai angka dari data saja. Jangan ngarang angka atau benchmark yang nggak ada di data.
- Kasih maksimal 3 saran paling penting, tiap saran 1-2 kalimat, konkret (kampanye mana, naik/turun/pause/ganti materi).
- Kalau datanya terlalu sedikit buat disimpulkan, bilang aja.
- Tutup dengan pengingat: semua perubahan nunggu ✅ dari Yunus.`;

export async function saranAI(env: IklanEnv, p: Periode, data: unknown): Promise<string> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const res = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 1500,
    system: SYSTEM,
    messages: [{ role: "user", content: `Data performa iklan ${LABEL[p]} (JSON):\n${JSON.stringify(data)}\n\nKasih saran optimasi singkat.` }],
  });
  return res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim();
}

/** Laporan lengkap: angka + saran. Kalau AI error, angka tetap terkirim. */
export async function laporan(env: IklanEnv, p: Periode): Promise<string> {
  const { teks, data } = await ringkasan(env, p);
  if (env.PAKAI_API !== "1") return `${teks}\n\n💡 Mau saran? Minta Claude di project chat ("cek iklan ${LABEL[p]}").`;
  let saran = "";
  try {
    saran = await saranAI(env, p, data);
  } catch (e) {
    console.error(e);
    saran = "(Saran AI lagi error, angka di atas tetap valid.)";
  }
  return `${teks}\n\n💡 Saran\n${saran}`;
}

export function parsePeriode(arg: string): Periode {
  const a = arg.toLowerCase();
  if (/hari ini|today|sekarang/.test(a)) return "today";
  if (/30|bulan/.test(a)) return "last_30d";
  if (/7|minggu|pekan/.test(a)) return "last_7d";
  return "yesterday";
}

// Upload aset ke library akun iklan (gambar/video). Cuma nambah media ke library, nggak bikin/ubah iklan & nggak keluar duit.
// Dipakai Claude dari project chat (scripts/perintah.sh iklanaset) biar kreatif bisa langsung dipilih di Ads Manager.
async function akunUtama(env: IklanEnv): Promise<string> {
  const a = (await akunIklan(env))[0];
  return a.id;
}

export async function uploadAsetIklan(env: IklanEnv, url: string, nama?: string) {
  if (!/^https:\/\/raw\.githubusercontent\.com\/puncakgovillas\/karyawan-ai-konten\//.test(url))
    throw new Error("url aset harus dari repo karyawan-ai-konten (raw.githubusercontent.com)");
  const akun = await akunUtama(env);
  const t = env.META_ADS_TOKEN!;
  const namaFile = nama || url.split("/").pop() || "aset";
  if (/\.(mp4|mov)$/i.test(url)) {
    const r = await fetch(`${GRAPH}/${akun}/advideos`, {
      method: "POST",
      body: new URLSearchParams({ file_url: url, name: namaFile, access_token: t }),
    });
    const j = await r.json<any>();
    if (j.error) throw new Error(`Meta: ${j.error.message}`);
    return { jenis: "video", id: j.id, nama: namaFile };
  }
  const img = await fetch(url);
  if (!img.ok) throw new Error(`gagal ambil gambar ${img.status}`);
  const buf = new Uint8Array(await img.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const r = await fetch(`${GRAPH}/${akun}/adimages`, {
    method: "POST",
    body: new URLSearchParams({ bytes: btoa(bin), name: namaFile, access_token: t }),
  });
  const j = await r.json<any>();
  if (j.error) throw new Error(`Meta: ${j.error.message}`);
  const img0 = Object.values(j.images ?? {})[0] as any;
  return { jenis: "gambar", hash: img0?.hash, nama: namaFile };
}
