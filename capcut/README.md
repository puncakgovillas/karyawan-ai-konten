# Claude ↔ CapCut desktop

Claude nyambung ke CapCut lewat **file project (draft)**, bukan lewat akun atau
aplikasi CapCut-nya. Jadi nggak ada risiko akun kena ban, dan nggak perlu pasang
software tambahan di PC.

## Alurnya

1. **Motion grafik** dibikin di Remotion (`video/src/OverlayPGV`) dan di-render jadi
   MOV ProRes 4444 yang latarnya transparan:
   ```
   cd video
   npx remotion render OverlayPGV out/overlay.mov --props='{"label":"PROMO","judul":"...","poin":["..."],"detik":4}'
   ```
   Kalau file > 25 MB (batas kirim ke PC), kecilin:
   `ffmpeg -i out/overlay.mov -c:v prores_ks -profile:v 4 -qscale:v 11 -pix_fmt yuva444p10le overlay-kecil.mov`
2. **Draft CapCut** dibikin `bikin_draft.py` (pakai library open-source
   [pyCapCut](https://github.com/GuanYixuan/pyCapCut)): video utama di track bawah,
   motion grafik di track "Motion Claude", subtitle teks asli CapCut di track
   "Subtitle Claude" (typo bisa dibenerin langsung di CapCut).
3. File media dikirim ke `E:\Kantor PGV\CapCut Claude\media\`, draft-nya ke folder
   draft CapCut:
   `C:\Users\PGV Series\AppData\Local\CapCut\User Data\Projects\com.lveditor.draft\<Nama>`.
4. User buka CapCut → project baru muncul → cek, rapiin, export.

## Aturan

- Claude **selalu bikin draft baru**, nggak pernah nimpa project yang udah ada.
- **CapCut harus ditutup** waktu Claude nulis draft. Kalau masih kebuka, CapCut bisa
  nimpa file pakai versi lama di memorinya.
- **Jangan pindahin / ganti nama** file di `E:\Kantor PGV\CapCut Claude\media`,
  CapCut nyimpen alamat lengkapnya (kalau dipindah jadi "media hilang").
- Dicek jalan di CapCut desktop 6.8.1 (draft_content.json masih JSON biasa, belum
  dienkripsi). Kalau CapCut di-update dan file draft jadi nggak kebaca, cek lagi.
