# Aplikasi PGV Admin (Android)

Aplikasi buat admin & mitra: isinya halaman https://puncakgovillas.com/admin (login, jadwal, tambah/edit villa, foto dari galeri atau kamera).
Semua data tetap di website. Link luar (WhatsApp, telepon, maps) dibuka di aplikasinya masing-masing.

- Build otomatis tiap ada perubahan di folder ini (`.github/workflows/android.yml`). Hasil: Drive "Aplikasi PGV Admin/PGV Admin.apk" + artifact di run GitHub.
- Kunci tanda tangan di Drive "Aplikasi PGV Admin/_kunci (jangan dihapus)". Kalau hilang, APK baru nggak bisa dipasang di atas yang lama.
- Versi = nomor run GitHub, jadi APK baru tinggal dipasang di atas yang lama (data login tetap).
- iPhone: buka puncakgovillas.com/admin di Safari > Share > "Tambah ke Layar Utama" (PWA "PGV Admin", nggak perlu akun Apple Developer).

Villa yang diinput lewat aplikasi -> robot `pdfvilla/aplikasi.py` (tiap 10 menit) backup data mentah ke Drive
"1. Siap PDF/<Mitra X>/2. Dari Aplikasi/<villa>" dan bikin PDF ke "hasil pdf puncakgovillas" setelah villanya disetujui.
