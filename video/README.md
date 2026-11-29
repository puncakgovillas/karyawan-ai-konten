# Video Remotion (Konten PGV)

Template video pakai [Remotion](https://www.remotion.dev) (video dari kode React). Claude bisa bikin/ubah template di sini karena
skill resmi Remotion udah dipasang di `.claude/skills/` (remotion-best-practices, remotion-create, remotion-render, dll).

## Template

- `PromoVilla` (1080x1920, 9:16): hook + nama villa -> foto-foto dengan label fasilitas -> kartu harga -> ajakan booking.
  Durasi otomatis ngikut jumlah foto (~2,5 detik/foto).

## Dipakai di mana

Editor otomatis (`editor/edit.py`, GitHub Actions tiap 2 jam) bikin video promo kalau folder konten di Drive
"03 Bahan Mentah" ada file `promo.txt` (atau Google Doc bernama `promo`):

```
nama: Villa Cempaka
lokasi: Cisarua, Puncak
weekday: Rp 2.500.000
weekend: Rp 3.500.000
kapasitas: Max 20 orang
fasilitas: Kolam renang pribadi, Karaoke, BBQ area, View gunung
kontak: WA 088 9393 9090   (kalau dikosongin, otomatis pakai nomor ini)
akun: @puncakgovillas
```

Hasilnya `hasil_promo.mp4` masuk "04 Siap Posting" bareng hasil edit lain, terus lewat preview grup + ✅ kayak biasa.

## Coba sendiri

```bash
cd video
npm i
npm run dev                                   # Remotion Studio (preview di browser)
npx remotion render PromoVilla out/promo.mp4 --props='{"namaVilla":"Villa X"}'
```

Atau di GitHub: Actions -> "Render video Remotion (tes)" -> Run workflow, hasilnya di Artifacts.

## Lisensi

Remotion gratis untuk perorangan dan perusahaan maksimal 3 karyawan. PGV saat ini 2 karyawan, jadi render otomatis
pakai `--license-key=free-license`. Kalau tim nambah jadi lebih dari 3, wajib beli Company License
(https://www.remotion.dev/docs/license/pricing) dan isi GitHub Secret `REMOTION_LICENSE_KEY` dengan key-nya.
