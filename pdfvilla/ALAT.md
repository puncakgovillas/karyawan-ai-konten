# Alat bantu PDF villa (GitHub Actions)

Dipakai thread Claude buat kerjaan berat tanpa ngabisin token. Semua cuma jalan di branch `claude/**`
(push yang ngubah file `.txt`-nya), JANGAN dijalanin di `main`. Hasilnya di-commit sementara ke folder
`tmp-*` di branch itu (artifact Actions nggak bisa didownload dari sandbox Claude).

| Alat | File input | Isi baris | Hasil |
|---|---|---|---|
| ambil-foto.yml | `pdfvilla/ambil_foto.txt` | `nama|folderIdDrive` | foto villa (HEIC dikonversi, maks 1600px) di `tmp-foto/<nama>/` |
| foto6.yml | `pdfvilla/foto6.txt` | `LIST` atau `villaId|fileIdPdf` | foto dari PDF hasil di `tmp-foto6/` |
| audit.yml | `pdfvilla/audit.txt` | bebas (cuma pemicu) | banding foto PDF vs website di `tmp-audit/audit.json` |
| pdfweb.yml | `pdfvilla/pdfweb.txt` | `villaId|inisial|idPdfLama,...` (`TES ` di depan = nggak upload) | PDF dari data website ke Drive "hasil pdf puncakgovillas", laporan `tmp-pdfweb/` |

**WAJIB abis kerjaan beres:** hapus folder `tmp-*` dan minta pemilik hapus branch-nya (atau jangan pakai
branch itu lagi). Foto yang ke-commit bikin repo bengkak (21 Des repo sempat 648 MB gara-gara ini).
