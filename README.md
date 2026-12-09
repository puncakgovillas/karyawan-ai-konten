# PGV Konten (bot Telegram karyawan AI konten)

Bot Telegram buat grup "Kantor PGV". Jalan 24 jam di Cloudflare Workers.

Perintah:
- `/ide <brief>` buat ide + angle + hook + referensi viral (pakai web search)
- `/tulis <topik>` buat paket konten: script video, carousel, post panjang, thread, caption
- `/riset [fokus]` riset tren viral hari ini + 5 ide; tiap ide ada tombol ✍️ Tulis yang langsung bikin paket konten
- `/konten <apa aja>` buat pertanyaan atau suruhan bebas
- Di grup: mention `@username_bot` atau reply pesan bot buat negur/revisi
- `/id` buat lihat chat ID (buat ngisi allowlist)

Bot ini **nggak bisa posting** ke sosmed. Posting nanti lewat Publisher dengan tombol approve.

## Setup (sekali aja)

1. Telegram: chat @BotFather, `/newbot`, simpan token-nya (jangan dikirim ke chat mana pun). Privacy mode biarin ON.
2. Masukin bot ke grup "Kantor PGV".
3. Di laptop, di folder repo ini:
   ```
   npm install
   npx wrangler login
   npx wrangler kv namespace create KONTEN_KV
   ```
   Tempel `id` yang keluar ke `wrangler.toml` (ganti `GANTI_DENGAN_ID_KV`).
4. Isi secret (tiap perintah nanya nilainya, ketik/tempel di terminal):
   ```
   npx wrangler secret put TG_BOT_TOKEN        # token dari BotFather
   npx wrangler secret put TG_WEBHOOK_SECRET   # kata acak bebas, huruf & angka, min 16 karakter
   npx wrangler secret put ANTHROPIC_API_KEY   # key dari console.anthropic.com
   npx wrangler secret put TG_ALLOWED_CHATS    # isi sementara 0, nanti diganti
   ```
5. Deploy: `npx wrangler deploy`. Catat URL-nya, misal `https://karyawan-ai-konten.<akun>.workers.dev`.
6. Pasang webhook: buka di browser `https://<url-worker>/tg/setup?key=<TG_WEBHOOK_SECRET>`, harus muncul `"ok":true`.
7. Ketik `/id` di chat pribadi bot dan di grup. Bot balas Chat ID + User ID.
8. Isi allowlist: `npx wrangler secret put TG_ALLOWED_CHATS` dengan `<chat id pribadi>,<chat id grup>` (chat id grup biasanya diawali `-100`).
   Opsional: `npx wrangler secret put TG_ALLOWED_USERS` dengan User ID lo, biar cuma lo yang bisa merintah.

Selesai. Coba di grup: `/ide promo weekend CH Ambarita`.

## Update data villa
Edit `src/knowledge.ts`, lalu `npx wrangler deploy` lagi. Bot cuma boleh pakai fakta dari file itu.

## Biaya
Cloudflare Workers + KV: gratis di paket free. Claude API: bayar per pemakaian (model Opus 5.5, effort medium, web search max 5 per jawaban).

## Publisher IG + FB + Threads + YouTube + TikTok

1. Bikin token pengguna sistem Meta (Business Settings > Pengguna Sistem, masa berlaku "Tidak pernah", izin: instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement, pages_manage_posts, business_management).
2. Simpan sebagai secret `META_TOKEN` di Worker. Cek pakai `/akunmeta` di Telegram.
3. Kirim foto/video ke bot dengan caption `/posting <caption>` (atau `/posting buatin: <topik>`), atau reply foto/video pakai `/posting`.
4. Bot kirim preview + tombol. Cuma Yunus yang bisa pencet ✅; baru setelah itu diposting ke IG (Reels kalau video) dan Halaman FB.

Batas: file maks 20 MB (batas download bot Telegram). Meta ngambil file lewat `/media/<id>?sig=...` yang ditandatangani, jadi token bot nggak pernah keluar.

### Threads

Isi secret `THREADS_TOKEN` (token user Threads dengan izin threads_basic & threads_content_publish). Kalau ada, `/posting` juga tayang di Threads: hashtag dibuang dan caption dipotong ke 500 karakter. Token diperpanjang otomatis tiap Senin lewat cron dan versi terbarunya disimpan di KV.

### YouTube Shorts

1. Di Google Cloud project `pgv-bot`: aktifin **YouTube Data API v3**, terus di OAuth consent screen tambah scope `youtube.upload` & `youtube.readonly`.
2. Ketik `/sambungyoutube` di grup, login pakai akun Google yang pegang channel PuncakGoVillas, pilih channel-nya, Izinkan.
3. Draft **video** yang di-✅ ikut di-upload ke YouTube (judul = baris pertama caption + `#Shorts`, deskripsi = caption, kategori Travel & Events). Video vertikal <= 3 menit otomatis jadi Shorts.
4. Opsional var `YOUTUBE_PRIVACY` = `public` (default) / `unlisted` / `private`.

Catatan: selama project Google belum lolos audit YouTube API (form "YouTube API Services - Audit and Quota Extension"), YouTube ngunci video hasil upload API jadi **Private**. Bot ngelaporin itu di hasil posting. Kuota default 10.000 unit/hari = ~6 video/hari.

### TikTok

1. Bikin app di developers.tiktok.com, tambah produk **Login Kit** + **Content Posting API** (centang Direct Post kalau mau mode langsung). Scope: `user.info.basic`, `video.upload`, `video.publish`.
2. Redirect URI: `https://konten.puncakgovillas.com/tiktok/callback`. Terms: `/terms`, Privacy: `/privacy`.
3. Isi secret `TIKTOK_CLIENT_KEY` & `TIKTOK_CLIENT_SECRET`, terus ketik `/sambungtiktok` di grup.
4. Mode (`TIKTOK_MODE`):
   - `draft` (default): video yang di-✅ masuk **inbox TikTok** akun PGV. Buka app TikTok > notifikasi, tambah sound, Posting. Jalan walau app belum diaudit.
   - `langsung`: langsung tayang. Sebelum app lolos audit TikTok, video dikunci "Hanya saya".
5. Foto/carousel ke TikTok cuma kalau `TIKTOK_FOTO=1` (domain `konten.puncakgovillas.com` harus diverifikasi dulu di app TikTok, karena TikTok narik foto dari URL).

`/akun` ngecek semua akun yang kesambung (IG, FB, Threads, YouTube, TikTok). Preview di grup nyebut platform mana aja yang bakal dipakai sebelum kamu pencet ✅.

## Posting dari Google Drive (04 Siap Posting)

1. Google Cloud: aktifin Drive API, OAuth consent screen (External, status **In production** biar token nggak kadaluarsa 7 hari), bikin OAuth client tipe **Web application** dengan redirect URI `https://konten.puncakgovillas.com/google/callback`.
2. Simpan `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` sebagai secret Worker, lalu ketik `/sambungdrive` di Telegram dan login. Refresh token disimpan di KV.
   (Bukan service account: akun robot nggak punya kuota penyimpanan, jadi nggak bisa upload hasil edit ke My Drive.)
3. Taruh tiap konten di subfolder `04 Siap Posting/<nama konten>/`: foto/video + (opsional) Google Doc / .txt caption. Kalau nggak ada caption, AI yang nulis dari nama folder.
4. Tiap 30 menit (atau `/cekdrive`) bot kirim preview ke grup. ✅ = posting lalu folder pindah ke `Sudah Tayang`; ❌ = pindah ke `Batal`.

Media dari Drive di-stream langsung ke Meta/Threads, jadi nggak kena batas 20 MB Telegram.

## Editor otomatis (03 Bahan Mentah -> 04 Siap Posting)

GitHub Actions `.github/workflows/editor.yml` jalan tiap 2 jam (atau manual lewat tab Actions > Run workflow).
- Video: dipotong (total maks 45 detik), digabung, jadi vertikal 9:16, teks hook 3 detik pertama (`hook.txt`), logo, musik latar acak dari `03 Bahan Mentah/Musik`.
- Foto: crop 4:5, kontras & warna dirapihin, logo, teks hook di foto pertama. 2+ foto (tanpa video) diposting sebagai carousel (maks 10).
- Hasil di-upload ke `04 Siap Posting/<nama konten>`, caption ikut dicopy, folder bahan pindah ke `Sudah Diedit`. Gagal = folder dikasih awalan `[GAGAL] `.

- Video promo villa (Remotion): kalau folder ada `promo.txt` (nama, lokasi, weekday, weekend, kapasitas, fasilitas, kontak, akun), foto-fotonya dirender jadi `hasil_promo.mp4` 9:16 pakai template `video/` (lihat `video/README.md`). Karena ada video, preview grup otomatis jadi Reels/Shorts/TikTok.

Butuh: secret repo `EDITOR_KEY` = secret Worker `EDITOR_KEY` (string acak bikinan sendiri), dan Drive udah disambung via `/sambungdrive`.

## Riset Konten harian

Tiap hari 08:00 WIB (numpang cron laporan iklan, jadi nggak nambah cron) bot riset web tren konten villa/staycation/liburan yang lagi viral di TikTok, Reels & Shorts, terus kirim ke grup: poin tren + 5 ide (angle, hook, format, villa, alasan, link referensi asli). Pencet `✍️ Tulis #n` buat langsung dijadiin paket konten kayak `/tulis`. Ide 14 hari terakhir diingat di KV biar nggak berulang. Manual: `/riset` atau `/riset <fokus>` (mis. `/riset libur Nataru`).

Ini beda sama Periset Mingguan (scheduled task Senin pagi yang bikin sheet Kalender Konten di Drive).

## Pindahin folder villa ke "1. Done PDF" (`pdfvilla/pindah_done.py`)
Connector Drive Claude nggak boleh mindahin folder yang bukan dia bikin. Jadi Karyawan AI PDF Villa cuma naruh file
penanda `✅ Sudah dibikin PDF` di folder villa yang udah beres (PDF + website). Workflow `pindah-done.yml` (tiap jam, token
Drive dari Worker konten, kunci `EDITOR_KEY` yang sama dengan editor) mindahin folder itu:
antrian lama `1. Siap PDF` -> `1. Done PDF` lama; folder pengelola (`1. Siap PDF/Mitra Nival/<villa>`) -> `Mitra Nival/1. Done PDF`.
Setelah dipindah, penandanya diganti nama jadi `📁 Udah dipindah ke Done PDF <tgl>.txt`, jadi folder yang dibalikin ke `1. Siap PDF` buat update foto/harga nggak langsung kepindah lagi.

## Robot antrian PDF villa (`pdfvilla/antrian.py`, hemat token)
Jalan di workflow yang sama (`pindah-done.yml`, tiap jam menit 45), sebelum robot pindah. Tanpa AI: scan `1. Siap PDF`
(+ `<pengelola>/1. Done PDF` buat update), folder `hasil pdf puncakgovillas`, dan `/api/data` website, lalu ngitung status
A/B/C tiap villa persis kayak aturan Karyawan AI PDF Villa. Hasilnya ditulis ke Drive `antrian-pdf-villa.json` (My Drive).
Karyawan AI PDF Villa baca file itu di awal run: kosong = kirim laporan 1 baris lalu berhenti; ada kerjaan = langsung
ngerjain daftar itu (milih foto, baca doc spek, bikin PDF, upload) tanpa nyari-nyari lagi.
- Villa C yang udah di website & nggak ada doc spek (atau udah pernah dipindah) langsung dikasih penanda ✅ sama robot.
- Nama dicocokin persis (abaikan Villa/PGV/kav/kurung/jumlah kamar/harga/inisial) + `pdfvilla/alias.json`. Yang mirip
  dikasih `kandidat_*` biar Claude yang mutusin. Alias baru dari pemilik: tambahin juga di `alias.json`.
- Villa yang ada file `⏸ Dilewati ...` (dibikin Claude kalau nunggu pemilik) nggak dikerjain ulang sampai ada file baru.
- File `🔎 Dicek ...` (Claude ngecek doc berubah tapi harga jual/spek sama, cuma setor/no. pemilik) = file yang lebih lama dianggap beres, nggak perlu PDF ulang.
- Tes tanpa efek: Actions > workflow ini > Run workflow > centang "dry".

## Shorts harian dari video karyawan

Buat video momen harian (orang survei villa, tamu dateng ke kantor, dll) yang tayang di YouTube Shorts tiap hari.

1. Karyawan upload video mentah ke Drive **03 Bahan Mentah / Shorts Harian** (dari app Google Drive di HP). Kasih akses: `/aksesshorts email@gmail.com` di grup (cuma Yunus).
2. 1 file video = 1 Short. Mau gabung beberapa klip? taruh di subfolder. Nama file = keterangan buat caption (mis. `survei villa CH 107.mp4`); nama bawaan HP tetap jalan.
3. Editor (tiap 2 jam) bikin 9:16 tanpa motong orang (video tidur dikasih latar blur), maks 60 detik, logo, suara asli + musik pelan. Hasil ke `04 Siap Posting / Short <tanggal> - <keterangan>`.
4. Bot kirim preview + caption (ditulis AI dari keterangan) ke grup, **maks 1 Short per hari** biar rutin; sisanya antri besok. Tayang setelah ✅.
5. Tujuan Shorts diatur di var `SHORTS_TUJUAN` (default `YouTube`; bisa `YouTube,TikTok,Instagram,Facebook`).
6. Jam 15.00 WIB bot ngingetin grup kalau hari itu belum ada video. `/shorts` buat cek antrian.

## Admin CS WhatsApp (`src/wa-cs.ts`, `src/wa-harga.ts`)

Bot bales chat calon tamu di WA 0889 3939 090 lewat **WhatsApp Business API resmi** (bukan Fonnte, biar nomor aman).
Nomor tetap bisa dipakai di app WhatsApp Business (coexistence lewat 360dialog).

- Webhook: `https://konten.puncakgovillas.com/wa` (nggak pakai cron). Pesan dijawab lewat Workflow, nunggu 8 detik biar bubble beruntun dijawab sekali.
- Data villa, harga, dan tanggal terisi diambil langsung dari `puncakgovillas.com/api/data` (rumus harga = app.js website).
- Saklar dari grup Telegram: `/wabot` (status), `/wabot mati`, `/wabot uji` (cuma bales `WA_NOMOR_UJI`), `/wabot aktif`, `/wabot lanjut 628xxx`.
- Default **mati**. Bot nggak pernah kirim pesan duluan / blast.
- Oper ke admin (lapor ke grup Telegram, bot diam di chat itu `WA_JEDA_JAM` jam): booking/DP/rekening, bukti transfer/foto, nego/diskon, komplain, minta admin, data nggak ada, atau > 40 balasan/hari.
- Kalau admin bales sendiri dari app WA Business, bot otomatis diam di chat itu (webhook `smb_message_echoes`).
- Peringatan kualitas nomor dari Meta (`phone_number_quality_update`, `account_update`) langsung dilapor ke grup.

Secret:
- Lewat 360dialog: `WA_PROVIDER=360dialog`, `WA_TOKEN` (API key 360dialog), `WA_VERIFY_TOKEN`. Webhook di 360dialog diisi `https://konten.puncakgovillas.com/wa?k=<WA_VERIFY_TOKEN>`.
- Lewat Meta langsung: `WA_TOKEN` (token System User), `WA_PHONE_ID`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`; subscribe field `messages`, `smb_message_echoes`, `phone_number_quality_update`, `account_update`.
- `WA_NOMOR_UJI` (format 628xxx, pisah koma), opsional `WA_MODEL` (default `claude-sonnet-5-5`), `WA_JEDA_JAM` (default 12).
