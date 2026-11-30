// Ngecek folder Drive "04 Siap Posting": tiap subfolder = 1 konten (foto/video + caption opsional).
// Subfolder baru -> bikin draft + kirim preview ke grup. Posting tetap nunggu ✅ dari Yunus.

import { findOrCreateFolder, isFolder, listChildren, moveFile, readText, type DriveEnv, type DriveFile } from "./drive";
import type { Draft } from "./publisher";

export const SIAP_POSTING_ID = "1aCr88qGCAHK3bjgvvtRw3upZl7pejmK8";
export const FOLDER_TAYANG = "Sudah Tayang";
export const FOLDER_BATAL = "Batal";

const isMedia = (f: DriveFile) => f.mimeType.startsWith("image/") || f.mimeType.startsWith("video/");
const isCaption = (f: DriveFile) =>
  f.mimeType === "application/vnd.google-apps.document" || f.mimeType === "text/plain";

type Deps = {
  chatId: number;
  buatCaption: (topik: string) => Promise<string>;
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

    const isi = await listChildren(env, folder.id);
    const media = isi.filter(isMedia);
    if (!media.length) continue; // folder masih kosong / lagi diupload, cek lagi nanti

    // Ada video -> Reels pakai video pertama. Cuma foto: 1 foto = post biasa, 2+ foto = carousel (maks 10).
    const video = media.find((f) => f.mimeType.startsWith("video/"));
    const foto = media.filter((f) => f.mimeType.startsWith("image/")).slice(0, 10);
    const carousel = !video && foto.length >= 2;
    const pilih = video ?? foto[0];
    const capFile = isi.find(isCaption);
    let caption = capFile ? await readText(env, capFile) : "";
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
    };
    await deps.saveDraft(d);
    await env.KONTEN_KV.put(seenKey, d.id, { expirationTtl: 60 * 60 * 24 * 90 });

    const dipakai = carousel ? foto.length : 1;
    const lain = media.length - dipakai;
    const catatan =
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
