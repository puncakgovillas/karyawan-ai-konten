// Karyawan Riset Konten: tiap pagi nyari tren & konten villa/liburan yang lagi viral (IG/TikTok/YT),
// terus kirim 5 ide + angle + hook + referensi ke grup. Tiap ide ada tombol "✍️ Tulis" yang langsung
// dijadiin paket konten (sama kayak /tulis).
// Beda sama Periset Mingguan (scheduled task Senin, bikin Kalender Konten di Drive): yang ini harian & cepat,
// fokus ke apa yang lagi rame hari itu.

import Anthropic from "@anthropic-ai/sdk";

export interface RisetEnv {
  ANTHROPIC_API_KEY: string;
  KONTEN_KV: KVNamespace;
}

export type Ide = {
  judul: string;
  angle: string;
  hook: string;
  format: string; // mis. "Reels/TikTok 20 detik", "Carousel 6 slide"
  platform: string;
  villa?: string;
  kenapa: string;
  referensi: { judul: string; url: string }[];
};

export type Riset = { id: string; tanggal: string; tren: string[]; ide: Ide[] };

const TTL = 60 * 60 * 24 * 30;
const KEY_RECENT = "riset:recent"; // judul ide 14 hari terakhir, biar nggak berulang

const tanggalWIB = (d = new Date()) =>
  new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export async function getRiset(env: RisetEnv, id: string): Promise<Riset | null> {
  return env.KONTEN_KV.get<Riset>(`riset:${id}`, "json");
}

function ambilJson(text: string): any {
  const blok = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const kandidat = blok ? blok[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return JSON.parse(kandidat);
}

/** Riset web + bikin ide. Hasil disimpan di KV biar tombol Tulis bisa ambil detailnya. */
export async function risetHarian(
  env: RisetEnv,
  opts: { model: string; system: string; fokus?: string },
): Promise<Riset> {
  const recent: string[] = (await env.KONTEN_KV.get<string[]>(KEY_RECENT, "json")) ?? [];
  const hari = tanggalWIB();
  const prompt = `Hari ini ${hari} (WIB). Kamu lagi kerja sebagai Periset Konten harian.
Riset web SEKARANG: konten villa / staycation / liburan keluarga / healing Puncak-Bogor-Jabodetabek yang lagi viral atau rame
di TikTok, Instagram Reels, YouTube Shorts beberapa hari terakhir; format, audio, hook, atau tren yang lagi naik;
apa yang dibikin kompetitor sewa villa Puncak; momen dekat (libur sekolah, long weekend, tanggal merah, Nataru, Ramadan, gajian, cuaca).
${opts.fokus ? `Fokus tambahan dari Yunus: ${opts.fokus}\n` : ""}${recent.length ? `JANGAN ulang ide yang mirip ini (udah dikasih minggu ini): ${recent.slice(-40).join(" | ")}\n` : ""}
Lalu bikin tepat 5 ide konten buat PuncakGoVillas yang bisa direkam Yunus sendiri pakai HP di villa.
Referensi HARUS link asli dari hasil search (jangan ngarang link; kalau nggak ada, kosongin array-nya).
Villa cuma boleh nyebut villa yang ada di KNOWLEDGE. Jangan ngarang harga/fasilitas.

Balas HANYA JSON (tanpa teks lain) dengan bentuk:
{"tren":["3-5 poin singkat tren yang kamu temuin hari ini"],
 "ide":[{"judul":"...","angle":"...","hook":"kalimat/visual 3 detik pertama","format":"mis. Reels/TikTok 20 detik","platform":"IG, TikTok","villa":"opsional","kenapa":"1 kalimat kenapa bakal jalan","referensi":[{"judul":"...","url":"https://..."}]}]}`;

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  let res: Anthropic.Beta.BetaMessage | undefined;
  for (let i = 0; i < 5; i++) {
    res = await client.beta.messages.create({
      model: opts.model,
      max_tokens: 8000,
      system: opts.system,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 8 }],
      messages,
    });
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  if (!res) throw new Error("AI nggak jawab");
  const text = res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");

  let data: any;
  try {
    data = ambilJson(text);
  } catch {
    throw new Error(`Hasil riset nggak kebaca:\n${text.slice(0, 1500)}`);
  }
  const ide: Ide[] = (Array.isArray(data.ide) ? data.ide : [])
    .slice(0, 5)
    .map((x: any) => ({
      judul: String(x.judul ?? "").trim(),
      angle: String(x.angle ?? "").trim(),
      hook: String(x.hook ?? "").trim(),
      format: String(x.format ?? "").trim(),
      platform: String(x.platform ?? "").trim(),
      villa: x.villa ? String(x.villa).trim() : undefined,
      kenapa: String(x.kenapa ?? "").trim(),
      referensi: (Array.isArray(x.referensi) ? x.referensi : [])
        .filter((r: any) => typeof r?.url === "string" && /^https?:\/\//.test(r.url))
        .slice(0, 3)
        .map((r: any) => ({ judul: String(r.judul ?? r.url).slice(0, 80), url: r.url })),
    }))
    .filter((x: Ide) => x.judul);
  if (!ide.length) throw new Error(`AI nggak ngasih ide:\n${text.slice(0, 1500)}`);

  const r: Riset = {
    id: crypto.randomUUID().slice(0, 8),
    tanggal: hari,
    tren: (Array.isArray(data.tren) ? data.tren : []).map(String).slice(0, 5),
    ide,
  };
  await env.KONTEN_KV.put(`riset:${r.id}`, JSON.stringify(r), { expirationTtl: TTL });
  await env.KONTEN_KV.put(KEY_RECENT, JSON.stringify([...recent, ...ide.map((x) => x.judul)].slice(-70)), {
    expirationTtl: 60 * 60 * 24 * 14,
  });
  return r;
}

export function formatRiset(r: Riset): string {
  const n = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];
  const tren = r.tren.length ? `📈 Lagi rame:\n${r.tren.map((t) => `• ${t}`).join("\n")}\n\n` : "";
  const ide = r.ide
    .map((x, i) => {
      const ref = x.referensi.length ? `\n🔗 ${x.referensi.map((f) => f.url).join("\n🔗 ")}` : "";
      return `${n[i]} ${x.judul}
Angle: ${x.angle}
Hook: ${x.hook}
Format: ${x.format}${x.platform ? ` (${x.platform})` : ""}${x.villa ? `\nVilla: ${x.villa}` : ""}
Kenapa: ${x.kenapa}${ref}`;
    })
    .join("\n\n");
  return `🔎 Riset konten ${r.tanggal}\n\n${tren}💡 5 ide buat hari ini:\n\n${ide}\n\nPencet ✍️ di bawah buat langsung dijadiin paket konten (script, carousel, caption).`;
}

export function tombolRiset(r: Riset) {
  const btn = r.ide.map((_, i) => ({ text: `✍️ Tulis #${i + 1}`, callback_data: `tulis:${r.id}:${i}` }));
  return { inline_keyboard: [btn.slice(0, 3), btn.slice(3)].filter((row) => row.length) };
}

/** Ubah satu ide jadi topik lengkap buat prompt /tulis. */
export function topikDariIde(x: Ide): string {
  return [
    x.judul,
    `Angle: ${x.angle}`,
    `Hook: ${x.hook}`,
    `Format utama: ${x.format}${x.platform ? ` (${x.platform})` : ""}`,
    x.villa ? `Villa: ${x.villa}` : "",
    x.referensi.length ? `Referensi: ${x.referensi.map((f) => f.url).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
