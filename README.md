# PGV Konten (bot Telegram karyawan AI konten)

Bot Telegram buat grup "Kantor PGV". Jalan 24 jam di Cloudflare Workers.

Perintah:
- `/ide <brief>` buat ide + angle + hook + referensi viral (pakai web search)
- `/tulis <topik>` buat paket konten: script video, carousel, post panjang, thread, caption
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

## Publisher IG + FB

1. Bikin token pengguna sistem Meta (Business Settings > Pengguna Sistem, masa berlaku "Tidak pernah", izin: instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement, pages_manage_posts, business_management).
2. Simpan sebagai secret `META_TOKEN` di Worker. Cek pakai `/akunmeta` di Telegram.
3. Kirim foto/video ke bot dengan caption `/posting <caption>` (atau `/posting buatin: <topik>`), atau reply foto/video pakai `/posting`.
4. Bot kirim preview + tombol. Cuma Yunus yang bisa pencet ✅; baru setelah itu diposting ke IG (Reels kalau video) dan Halaman FB.

Batas: file maks 20 MB (batas download bot Telegram). Meta ngambil file lewat `/media/<id>?sig=...` yang ditandatangani, jadi token bot nggak pernah keluar.

### Threads

Isi secret `THREADS_TOKEN` (token user Threads dengan izin threads_basic & threads_content_publish). Kalau ada, `/posting` juga tayang di Threads: hashtag dibuang dan caption dipotong ke 500 karakter. Token diperpanjang otomatis tiap Senin lewat cron dan versi terbarunya disimpan di KV.

## Posting dari Google Drive (04 Siap Posting)

1. Bikin service account Google (Drive API aktif), simpan isi kunci JSON sebagai secret `GOOGLE_SA_JSON`.
2. Share folder "Karyawan AI - Konten & Sosmed" ke email service account itu sebagai Editor.
3. Taruh tiap konten di subfolder `04 Siap Posting/<nama konten>/`: foto/video + (opsional) Google Doc / .txt caption. Kalau nggak ada caption, AI yang nulis dari nama folder.
4. Tiap 30 menit (atau `/cekdrive`) bot kirim preview ke grup. ✅ = posting lalu folder pindah ke `Sudah Tayang`; ❌ = pindah ke `Batal`.

Media dari Drive di-stream langsung ke Meta/Threads, jadi nggak kena batas 20 MB Telegram.
