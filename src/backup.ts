// Cadangan harian website + pembukuan ke Google Drive akun PGV (di luar Cloudflare).
// Dikirim Worker website (cron 03:00 WIB, lib/backup.js di repo website) lewat service binding ke host "lapor.internal",
// jadi nggak bisa dipanggil dari internet. Folder: My Drive / "Backup PGV" / <YYYY-MM-DD> / *.json
// Simpan: 30 hari terakhir + tiap tanggal 1 (cadangan bulanan) selamanya. Lihat BACKUP.md di repo website.
import { DriveEnv, findOrCreateFolder, isFolder, listChildren, trashFile, uploadFile } from "./drive";

export const BACKUP_FOLDER = "Backup PGV";
const SIMPAN_HARI = 30;
const KV_ROOT = "backup:folder";

async function rootFolder(env: DriveEnv) {
  const c = await env.KONTEN_KV.get(KV_ROOT);
  if (c) return c;
  const id = await findOrCreateFolder(env, "root", BACKUP_FOLDER);
  await env.KONTEN_KV.put(KV_ROOT, id);
  return id;
}

export async function simpanBackup(env: DriveEnv, tgl: string, nama: string, data: ArrayBuffer) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) throw new Error("tgl salah");
  if (!/^[a-z0-9][a-z0-9._-]{0,80}\.json$/.test(nama)) throw new Error("nama file salah");
  const folder = await findOrCreateFolder(env, await rootFolder(env), tgl);
  return uploadFile(env, folder, nama, "application/json", data);
}

/** Buang folder tanggal yang lebih tua dari 30 hari, kecuali tanggal 1 (cadangan bulanan). */
export async function rapikanBackup(env: DriveEnv, tgl: string) {
  const batas = new Date(Date.parse(tgl + "T00:00:00Z") - SIMPAN_HARI * 864e5).toISOString().slice(0, 10);
  let dibuang = 0;
  for (const f of await listChildren(env, await rootFolder(env))) {
    if (!isFolder(f) || !/^\d{4}-\d{2}-\d{2}$/.test(f.name)) continue;
    if (f.name < batas && !f.name.endsWith("-01")) { await trashFile(env, f.id); dibuang++; }
  }
  return dibuang;
}

/** Satu foto villa -> "Backup PGV/foto/<nama>" (website yang nyatet mana yang udah, jadi di sini nggak dicek dobel). */
export async function simpanFoto(env: DriveEnv, nama: string, data: ArrayBuffer) {
  const m = /^[a-z0-9]{8,64}\.(jpg|png|webp)$/.exec(nama);
  if (!m) throw new Error("nama foto salah");
  let folder = await env.KONTEN_KV.get(KV_ROOT + ":foto");
  if (!folder) {
    folder = await findOrCreateFolder(env, await rootFolder(env), "foto");
    await env.KONTEN_KV.put(KV_ROOT + ":foto", folder);
  }
  const mime = m[1] === "jpg" ? "image/jpeg" : "image/" + m[1];
  return uploadFile(env, folder, nama, mime, data, false);
}
