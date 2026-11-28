# Kantor PGV (Claude Code + Telegram, pakai langganan Claude)

Manajer PGV jalan di laptop/VPS lo pakai **Claude Code** yang login ke akun Claude (Pro/Max).
Nggak perlu API key berbayar per pemakaian. Fitur Telegram-nya pakai **Claude Code Channels** resmi (masih research preview).

## Syarat
- Claude Code terpasang & login akun Claude (`claude` lalu ikuti login).
- [Bun](https://bun.sh) terpasang (`bun --version`).
- Laptop nyala & nggak sleep (Windows: Settings > System > Power > Sleep = Never), atau VPS.

## Setup sekali
1. Telegram @BotFather: `/newbot` -> bot baru, misal "PGV Manajer". Simpan token.
2. Buka terminal di folder `kantor-pgv`, jalankan `claude`, lalu ketik:
   ```
   /plugin install telegram@claude-plugins-official
   ```
   (kalau marketplace belum ada: `/plugin marketplace add anthropics/claude-plugins-official` lalu ulang; pilih scope **user**)
3. Masih di Claude Code: `/telegram:configure <token>` lalu keluar (`/exit`).
4. Jalankan `mulai-kantor.bat` (Windows) atau `./mulai-kantor.sh` (VPS).
5. Kirim pesan apa aja ke bot di Telegram -> bot bales kode. Di Claude Code ketik `/telegram:access pair <kode>`, lalu `/telegram:access policy allowlist`.

Selesai. Chat bot-nya: `/ide promo weekend CH Ambarita`.

## Catatan
- Jendela Claude Code harus tetap kebuka. Kalau ditutup/laptop mati, karyawan libur.
- Kalau muncul pertanyaan izin di terminal, Claude nunggu. Izin yang aman udah dibuka di `.claude/settings.json`.
- Pemakaian ikut kuota langganan Claude lo (sama dengan chat Claude biasa).

## Pembukuan (opsional, setelah PR pembukuan-villa#1 di-merge)
Set environment variable Windows `PGV_PEMBUKUAN_TOKEN` (isi = secret AGENT_TOKEN di Worker pembukuan-villa) lewat
Start > "Edit environment variables for your account" > New. Tutup & buka lagi `mulai-kantor.bat`.
