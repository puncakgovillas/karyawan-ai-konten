// Ngecek folder Drive "04 Siap Posting": tiap subfolder = 1 konten (foto/video + caption opsional).
// Subfolder baru -> bikin draft + kirim preview ke grup. Posting tetap nunggu ✅ dari Yunus.

import { downloadFile, findOrCreateFolder, isFolder, listChildren, moveFile, readText, type DriveEnv, type DriveFile } from "./drive";
import type { Draft } from "./publisher";

export const SIAP_POSTING_ID = "1aCr88qGCAHK3bjgvvtRw3upZl7pejmK8";
export const FOLDER_TAYANG = "Sudah Tayang";
export const FOLDER_BATAL = "Batal";

const THUMB = "thumb.jpg"; // frame dari editor buat AI nulis caption Short, bukan buat diposting
const isMedia = (f: DriveFile) => f.name !== THUMB && (f.mimeType.startsWith("image/") || f.mimeType.startsWith("video/"));
// Nama acak dari app (hex/uuid) yang kebawa ke keterangan Short lama -> anggap nggak ada keterangan.
const ketAcak = (k: string) => k.split(/\s+/).some((t) => t.length >= 16 && /\d/.test(t));

async function base64File(env: DriveEnv, f: DriveFile) {
  const buf = new Uint8Array(await (await downloadFile(env, f.id)).arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
const isCaption = (f: DriveFile) =>
  f.mimeType === "application/vnd.google-apps.document" || f.mimeType === "text/plain";

// Folder "Short <YYYY-MM-DD> - <keterangan>" = video momen harian karyawan (dari 03 Bahan Mentah/Shorts Harian).
// Biar Shorts tayang rutin tiap hari (bukan numpuk sehari), preview-nya dijatah per hari (SHORTS_PER_HARI); sisanya antri.
export const PREFIX_SHORT = "Short ";
export const isShort = (nama: string) => nama.startsWith(PREFIX_SHORT);
const KETERANGAN = "keterangan.txt";
export const hariWib = (t = Date.now()) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);
export const kunciShortHariIni = () => `shorts:hari:${hariWib()}`; // isinya jumlah Short yang udah dipreview hari ini

// Jatah Short per hari (var SHORTS_PER_HARI, default 5), disebar rata 08.00-20.00 WIB biar nggak numpuk sekaligus.
// YouTube API cuma kuat ~6 upload/hari (kuota 10.000 unit), jadi jangan lebih dari itu.
export function jatahShortSekarang(perHari: number, t = Date.now()) {
  const jam = new Date(t + 7 * 3600_000).getUTCHours() + new Date(t).getUTCMinutes() / 60;
  if (perHari <= 1) return jam >= 8 ? 1 : 0;
  const jarak = 12 / (perHari - 1);
  let n = 0;
  for (let i = 0; i < perHari; i++) if (jam >= 8 + i * jarak) n++;
  return n;
}
export async function shortHariIni(env: DriveEnv) {
  return Number((await env.KONTEN_KV.get(kunciShortHariIni())) ?? 0) || 0;
}

type Deps = {
  chatId: number;
  shortsPerHari: number;
  buatCaption: (topik: string, short?: boolean, gambarJpegB64?: string) => Promise<string>;
  saveDraft: (d: Draft) => Promise<void>;
  kirimPreview: (d: Draft, catatan: string) => Promise<void>;
};

/** Return jumlah konten baru yang dikirim ke grup. */
export async function cekSiapPosting(env: DriveEnv, deps: Deps): Promise<number> {
  const folders = (await listChildren(env, SIAP_POSTING_ID)).filter(
    // Folder "CapCut ..." itu tempat project CapCut desktop, bukan konten.
    (f) => isFolder(f) && f.name !== FOLDER_TAYANG && f.name !== FOLDER_BATAL && !f.name.startsWith("CapCut"),
  );
  let n = 0;
  for (const folder of folders) {
    const seenKey = `drive:seen:${folder.id}`;
    if (await env.KONTEN_KV.get(seenKey)) continue;
    const short = isShort(folder.name);
    if (short && (await shortHariIni(env)) >= jatahShortSekarang(deps.shortsPerHari)) continue; // jatah slot ini udah, lanjut nanti

    const isi = await listChildren(env, folder.id);
    const media = isi.filter(isMedia);
    if (!media.length) continue; // folder masih kosong / lagi diupload, cek lagi nanti

    // Ada video -> Reels pakai video pertama. Cuma foto: 1 foto = post biasa, 2+ foto = carousel (maks 10).
    const video = media.find((f) => f.mimeType.startsWith("video/"));
    const foto = media.filter((f) => f.mimeType.startsWith("image/")).slice(0, 10);
    const carousel = !video && foto.length >= 2;
    const pilih = video ?? foto[0];
    const capFile = isi.find((f) => isCaption(f) && f.name !== KETERANGAN);
    let caption = capFile ? await readText(env, capFile) : "";
    if (!caption && short) {
      const ketFile = isi.find((f) => f.name === KETERANGAN);
      let ket = ketFile ? await readText(env, ketFile) : "";
      if (ketAcak(ket)) ket = "";
      const thumb = isi.find((f) => f.name === THUMB);
      const gambar = thumb ? await base64File(env, thumb).catch(() => undefined) : undefined;
      caption = await deps.buatCaption(ket || "(nggak ada keterangan, lihat gambarnya)", true, gambar);
    }
    if (!caption) caption = await deps.buatCaption(folder.name);

    const d: Draft = {
      id: crypto.randomUUID().slice(0, 8),
      kind: carousel ? "carousel" : video ? "video" : "photo",
      fileId: pilih.id,
      items: carousel ? foto.map((f) => ({ fileId: f.id, mime: f.mimeType })) : undefined,
      caption: caption.slice(0, 2200),
      chatId: deps.chatId,
      status: "menunggu",
      src: "drive",
      mime: pilih.mimeType,
      driveFolderId: folder.id,
      short: short || undefined,
    };
    await deps.saveDraft(d);
    await env.KONTEN_KV.put(seenKey, d.id, { expirationTtl: 60 * 60 * 24 * 90 });
    if (short) await env.KONTEN_KV.put(kunciShortHariIni(), String((await shortHariIni(env)) + 1), { expirationTtl: 60 * 60 * 48 });

    const dipakai = carousel ? foto.length : 1;
    const lain = media.length - dipakai;
    const catatan =
      (short ? `📹 Shorts harian (dari video karyawan)\n` : "") +
      `📁 Dari Drive: 04 Siap Posting / ${folder.name}\n` +
      (carousel ? `🖼 Carousel ${foto.length} foto` : `🎞 File: ${pilih.name}`) +
      (lain > 0 ? `\n(${lain} file lain di folder ini nggak dipakai)` : "") +
      `\nhttps://drive.google.com/drive/folders/${folder.id}`;
    await deps.kirimPreview(d, catatan);
    n++;
  }
  return n;
}

/** Pindahin subfolder konten ke "Sudah Tayang" / "Batal" setelah diputusin. */
export async function arsipkan(env: DriveEnv, folderId: string, ke: typeof FOLDER_TAYANG | typeof FOLDER_BATAL) {
  const tujuan = await findOrCreateFolder(env, SIAP_POSTING_ID, ke);
  await moveFile(env, { id: folderId, name: "", mimeType: "", parents: [SIAP_POSTING_ID] }, tujuan);
}

/** Video Shorts yang masih antri: mentah di 03/Shorts Harian + hasil edit di 04 yang belum dipreview. */
export async function antrianShorts(env: DriveEnv, bahanId: string): Promise<{ mentah: number; siap: number }> {
  const bahan = await listChildren(env, bahanId);
  const sh = bahan.find((f) => isFolder(f) && f.name === "Shorts Harian");
  const mentah = sh
    ? (await listChildren(env, sh.id)).filter((f) => (f.mimeType.startsWith("video/") || isFolder(f)) && !f.name.startsWith("[GAGAL]")).length
    : 0;
  let siap = 0;
  for (const f of await listChildren(env, SIAP_POSTING_ID))
    if (isFolder(f) && isShort(f.name) && !(await env.KONTEN_KV.get(`drive:seen:${f.id}`))) siap++;
  return { mentah, siap };
}
