// Data villa + hitung harga buat Admin CS WhatsApp.
// Sumber: puncakgovillas.com/api/data (publik, sama dengan yang dibaca website).
// Rumus harga disalin dari app.js website (dayType/baseRate/rate/quote, sama dengan lib/pricing.js).
// Kalau rumus di website berubah, samain juga di sini.

type Villa = Record<string, any>;
export type DataWeb = {
  settings: Record<string, any>;
  villas: Villa[];
  booked: Record<string, string[]>;
  highSeason: { start: string; end: string; label?: string }[];
  holidays: { date: string; label?: string }[];
};

const WEB = "https://puncakgovillas.com";
let cache: { at: number; d: DataWeb } | undefined;

export async function dataWeb(): Promise<DataWeb> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.d;
  const r = await fetch(`${WEB}/api/data`, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`data website ${r.status}`);
  const raw = await r.json<any>();
  const d: DataWeb = {
    settings: raw.settings ?? {},
    villas: raw.villas ?? [],
    booked: raw.booked ?? {},
    highSeason: raw.highSeason ?? [],
    holidays: Array.isArray(raw.holidays) ? raw.holidays : [],
  };
  cache = { at: Date.now(), d };
  return d;
}

// ---- tanggal ----
const toUTC = (ds: string) => Date.parse(ds + "T00:00:00Z");
export const addDays = (ds: string, n: number) => new Date(toUTC(ds) + n * 86_400_000).toISOString().slice(0, 10);
const dow = (ds: string) => new Date(toUTC(ds)).getUTCDay();
export function nights(ci: string, co: string): string[] {
  const a: string[] = [];
  for (let d = ci, g = 0; d < co && g < 60; d = addDays(d, 1), g++) a.push(d);
  return a;
}
export const hariIniWIB = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

// ---- harga (port dari app.js) ----
const num = (x: any) => +x || 0;
function hitung(D: DataWeb) {
  const st = D.settings;
  const isHigh = (ds: string) => D.highSeason.some((r) => ds >= r.start && ds <= r.end);
  const isHol = (ds: string) => D.holidays.some((h) => h.date === ds);
  const L = { b: st.lebB >= 0 ? +st.lebB : 1, a: st.lebA >= 0 ? +st.lebA : 5, list: Array.isArray(st.lebaran) ? st.lebaran : ["2027-03-10"] };
  const isLeb = (ds: string) => L.list.some((h: string) => ds >= addDays(h, -L.b) && ds <= addDays(h, L.a));
  const isXmas = (ds: string) => ["12-24", "12-25"].includes(ds.slice(5));
  const isSemiX = (ds: string) => Array.isArray(st.semiDates) && st.semiDates.includes(ds);
  const dpRule = (ds: string) => (Array.isArray(st.datePrices) ? st.datePrices.find((x: any) => x && x.date === ds) : null) ?? null;
  const dayType = (ds: string) => {
    const w = dow(ds), dr = dpRule(ds);
    if (dr) return dr.base || "weekend";
    if (isHigh(ds)) return "high";
    if (isXmas(ds) || isLeb(ds) || w === 6) return "weekend";
    if (w === 5 || isHol(addDays(ds, 1)) || isSemiX(ds)) return "semi";
    return "weekday";
  };
  const semiPrice = (v: Villa) => {
    if (num(v.priceSemi)) return num(v.priceSemi);
    const a = num(v.priceWeekday), b = num(v.priceWeekend);
    if (a && b) return Math.round((a + b) / 2 / 50000) * 50000;
    return b || a || 0;
  };
  const baseRate0 = (v: Villa, ds: string): { p: number; t: string } => {
    let t = dayType(ds);
    if (t === "high") {
      if (num(v.priceHigh)) return { p: num(v.priceHigh), t: "high" };
      t = dpRule(ds) ? "weekend" : dow(ds) === 6 || isXmas(ds) || isLeb(ds) ? "weekend" : dow(ds) === 5 || isHol(addDays(ds, 1)) || isSemiX(ds) ? "semi" : "weekday";
    }
    if (t === "weekend" && num(v.priceWeekend)) return { p: num(v.priceWeekend), t: "weekend" };
    if (t === "weekend" || t === "semi") {
      const sp = semiPrice(v);
      if (sp) return { p: sp, t: "semi" };
    }
    return { p: num(v.priceWeekday) || num(v.priceWeekend), t: "weekday" };
  };
  const baseRate = (v: Villa, ds: string) => {
    const r = baseRate0(v, ds), dr = dpRule(ds), adj = dr ? num(dr.adj) : 0;
    return adj && r.p ? { p: Math.max(0, r.p + adj), t: r.t } : r;
  };
  const villaDisc = (v: Villa, ds: string) => {
    const pc = num(v.disc);
    if (pc <= 0 || pc >= 90) return 0;
    if (v.discFrom && ds < v.discFrom) return 0;
    if (v.discTo && ds > v.discTo) return 0;
    return pc;
  };
  const promoPc = (ds: string, v: Villa) => {
    let m = 0;
    for (const p of Array.isArray(st.promos) ? st.promos : []) {
      const pc = num(p.pct);
      if (!(p.on && pc > 0 && pc < 90 && Array.isArray(p.dates) && p.dates.includes(ds))) continue;
      if (Array.isArray(p.villas) && p.villas.length && !p.villas.includes(v.id)) continue;
      m = Math.max(m, pc);
    }
    return m;
  };
  const rate = (v: Villa, ds: string) => {
    const r = baseRate(v, ds), pc = Math.max(villaDisc(v, ds), promoPc(ds, v));
    return pc && r.p ? { p: Math.round((r.p * (100 - pc)) / 100 / 10000) * 10000, t: r.t, o: r.p, pc } : { ...r, o: r.p, pc: 0 };
  };
  const nyDates: string[] = Array.isArray(st.nyDates) ? st.nyDates : ["2026-12-31"];
  const isNY = (ds: string) => nyDates.includes(ds);
  const quote = (v: Villa, ns: string[]) => {
    const rs = ns.map((d) => rate(v, d));
    const idx = ns.map((d, i) => (isNY(d) ? i : -1)).filter((i) => i >= 0);
    if (idx.length) {
      const i0 = idx[0];
      if (num(v.nyPrice2) && ns.length >= 2) {
        const j = i0 + 1 < ns.length ? i0 + 1 : i0 - 1, half = num(v.nyPrice2) / 2;
        rs[i0] = { p: half, t: "ny", o: half, pc: 0 };
        rs[j] = { p: half, t: "ny", o: half, pc: 0 };
      }
      for (const i of idx) if (rs[i].t !== "ny" && num(v.nyPrice1)) rs[i] = { p: num(v.nyPrice1), t: "ny", o: num(v.nyPrice1), pc: 0 };
    }
    const nyBlocked = num(v.nyMin) === 2 && ns.length < 2 && ns.some(isNY);
    return { total: rs.reduce((a, r) => a + r.p, 0), normal: rs.reduce((a, r) => a + r.o, 0), perMalam: rs, nyBlocked };
  };
  return { quote, dayType };
}

// ---- slug halaman villa (port villaSlug app.js) ----
const slugify = (x: string) =>
  String(x || "").toLowerCase().replace(/\(.*?\)/g, " ").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "villa";
const tampil = (v: Villa) => v && v.name && v.active !== false && String(v.active) !== "false" && !v.status;
function slugs(D: DataWeb) {
  const out: Record<string, string> = {}, used: Record<string, number> = {};
  for (const x of D.villas.filter(tampil).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const b = slugify(x.name);
    used[b] = (used[b] || 0) + 1;
    out[x.id] = used[b] === 1 ? b : `${b}-${used[b]}`;
  }
  return out;
}

const rp = (n: number) => "Rp" + Math.round(n).toLocaleString("id-ID");
const fasilitas = (v: Villa) => (Array.isArray(v.facilities) ? v.facilities.join(", ") : String(v.facilities ?? ""));

export type Cari = { checkin: string; checkout?: string; orang?: number; budget_per_malam?: number; kamar_min?: number; nama?: string };

/** Cari villa yang kosong di tanggal itu, urut paling cocok. Hasil teks ringkas buat Claude. */
export async function cariVilla(q: Cari, maks = 8): Promise<string> {
  const D = await dataWeb();
  const ci = q.checkin;
  const co = q.checkout && q.checkout > ci ? q.checkout : addDays(ci, 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ci)) return "Format tanggal salah, pakai YYYY-MM-DD.";
  if (ci < hariIniWIB()) return `Tanggal ${ci} sudah lewat. Hari ini ${hariIniWIB()}.`;
  const ns = nights(ci, co);
  const { quote } = hitung(D);
  const sl = slugs(D);
  const cariNama = (q.nama ?? "").toLowerCase().trim();
  let list = D.villas.filter(tampil).filter((v) => !ns.some((d) => (D.booked[v.id] ?? []).includes(d)));
  if (cariNama) list = list.filter((v) => String(v.name).toLowerCase().includes(cariNama));
  if (q.orang) list = list.filter((v) => !num(v.capMax) || num(v.capMax) >= q.orang!);
  if (q.kamar_min) list = list.filter((v) => num(v.bedrooms) >= q.kamar_min!);
  const hasil = list
    .map((v) => ({ v, q: quote(v, ns) }))
    .filter((x) => x.q.total > 0 && !x.q.nyBlocked)
    .filter((x) => !q.budget_per_malam || x.q.total / ns.length <= q.budget_per_malam * 1.2)
    // paling pas sama jumlah orang dulu (kapasitas normal paling dekat), lalu termurah
    .sort((a, b) => {
      if (q.orang) {
        const da = Math.abs((num(a.v.capStd) || num(a.v.capMax)) - q.orang), db = Math.abs((num(b.v.capStd) || num(b.v.capMax)) - q.orang);
        if (da !== db) return da - db;
      }
      return a.q.total - b.q.total;
    });
  if (!hasil.length) return `Tidak ada villa kosong yang cocok untuk ${ci} s.d. ${co} (${ns.length} malam).`;
  const baris = hasil.slice(0, maks).map(({ v, q: h }) => {
    const diskon = h.normal > h.total ? ` (normal ${rp(h.normal)}, lagi promo)` : "";
    return `- ${v.name} | ${v.location || "Puncak"} | ${num(v.bedrooms)} kamar, ${num(v.bathrooms)} km | kapasitas ${num(v.capStd) || "?"}-${num(v.capMax) || "?"} org | total ${ns.length} malam ${rp(h.total)}${diskon} | ${WEB}/villa/${sl[v.id]}`;
  });
  return `Villa kosong ${ci} s.d. ${co} (${ns.length} malam), ${hasil.length} cocok, ditampilkan ${baris.length}:\n${baris.join("\n")}`;
}

/** Detail 1 villa: fasilitas, harga dasar, aturan, tanggal terisi 60 hari ke depan. */
export async function detailVilla(nama: string): Promise<string> {
  const D = await dataWeb();
  const sl = slugs(D);
  const n = nama.toLowerCase().trim();
  const cocok = D.villas.filter(tampil).filter((v) => String(v.name).toLowerCase().includes(n));
  if (!cocok.length) return `Villa "${nama}" tidak ketemu di website.`;
  if (cocok.length > 3) return `Ada ${cocok.length} villa mirip "${nama}": ${cocok.slice(0, 12).map((v) => v.name).join(", ")}. Tanya tamu yang mana.`;
  const today = hariIniWIB(), batas = addDays(today, 60);
  return cocok
    .map((v) => {
      const terisi = (D.booked[v.id] ?? []).filter((d) => d >= today && d <= batas).sort();
      return [
        `${v.name} (${v.location || "Puncak"}) ${WEB}/villa/${sl[v.id]}`,
        `${num(v.bedrooms)} kamar tidur, ${num(v.bathrooms)} kamar mandi, kapasitas normal ${num(v.capStd) || "?"} maks ${num(v.capMax) || "?"} orang`,
        `Fasilitas: ${fasilitas(v) || "-"}`,
        v.desc ? `Deskripsi: ${String(v.desc).slice(0, 400)}` : "",
        `Harga per malam: weekday (Min-Kam) ${rp(num(v.priceWeekday))}, semi weekend (Jumat/malam sebelum tanggal merah) ${num(v.priceSemi) ? rp(num(v.priceSemi)) : "tengah-tengah weekday & weekend"}, weekend (Sabtu) ${rp(num(v.priceWeekend))}${num(v.priceHigh) ? `, high season ${rp(num(v.priceHigh))}` : ""}`,
        v.rules ? `Aturan villa: ${String(v.rules).slice(0, 400)}` : "",
        `Malam terisi 60 hari ke depan: ${terisi.length ? terisi.join(", ") : "belum ada"}`,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

/** Aturan umum villa dari website (Pengaturan > rules). */
export async function aturanUmum(): Promise<string> {
  const D = await dataWeb();
  return String(D.settings.rules ?? "").trim();
}
