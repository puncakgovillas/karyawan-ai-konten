"""Robot "villa dari aplikasi" (GitHub Actions, tanpa AI).

Villa yang diinput / diubah lewat aplikasi PGV Admin (= halaman /admin website) sama admin atau mitra:
1. Data mentahnya (semua foto + "Data villa.txt") dibackup ke Drive:
   "1. Siap PDF/<Mitra X>/2. Dari Aplikasi/<nama villa>/"  (robot antrian & task PDF villa NGGAK nyentuh folder ini)
2. Kalau villa udah tayang (bukan pending/ditolak): PDF dibikin dari data website ke "hasil pdf puncakgovillas"
   (desain & nama file sama kayak biasa), PDF lama villa itu dibuang ke Trash Drive.

Yang diproses cuma villa yang diubah ORANG (updatedBy bukan "Karyawan AI"): villa dari folder Drive udah diurus task PDF villa.
Patokan "berubah" = nama, lokasi, kamar, kapasitas, harga, fasilitas, foto. Jadwal nggak ngaruh.
State: Drive "1. Siap PDF/_robot-aplikasi.json". Run pertama cuma nyatet kondisi sekarang (nggak bikin apa-apa).
  python pdfvilla/aplikasi.py [--dry]
"""
import datetime, hashlib, json, os, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "editor")); sys.path.insert(0, str(HERE))
import requests  # noqa: E402
from edit import children, drive, folder, token  # noqa: E402
import pdfgen  # noqa: E402

SIAP = "1AMrQbqE3m5hd_7-fVkmlLZNketRnu9QY"
SUB = "2. Dari Aplikasi"
STATE = "_robot-aplikasi.json"
BOT = "Karyawan AI"
UA = pdfgen.UA
UPLOAD = pdfgen.UPLOAD
DRY = "--dry" in sys.argv
MAKS = int(os.environ.get("MAKS_VILLA", "6"))  # villa per run (sisanya run berikutnya)
AKUN = {k: v for k, v in json.loads((HERE / "akun-aplikasi.json").read_text()).items() if not k.startswith("_")}


def sig_pdf(v):
    keys = ["name", "location", "bedrooms", "bathrooms", "capStd", "capMax", "priceWeekday", "priceWeekend", "facilities", "photos"]
    return hashlib.sha1(json.dumps([v.get(k) for k in keys], ensure_ascii=False).encode()).hexdigest()[:16]


def sig_data(v):
    keys = ["name", "location", "bedrooms", "bathrooms", "capStd", "capMax", "priceWeekday", "priceSemi", "priceWeekend",
            "priceHigh", "facilities", "photos", "desc", "rules", "ownerAcc"]
    return hashlib.sha1(json.dumps([v.get(k) for k in keys], ensure_ascii=False).encode()).hexdigest()[:16]


def file_id(parent, name):
    for f in children(parent):
        if f["name"] == name:
            return f["id"]
    return None


def baca_state():
    fid = file_id(SIAP, STATE)
    if not fid:
        return None, None
    r = requests.get(f"{pdfgen.API}/files/{fid}", params={"alt": "media"}, headers={"Authorization": f"Bearer {token()}"}, timeout=60)
    r.raise_for_status()
    return r.json(), fid


def tulis(parent, name, isi, mime, fid=None, ulang=True):
    """Upload/timpa file. Token Drive cuma ~50 menit -> kalau 401, minta token baru sekali terus ulang."""
    try:
        return _tulis(parent, name, isi, mime, fid)
    except requests.HTTPError as e:
        if ulang and e.response is not None and e.response.status_code == 401:
            token(baru=True)
            return _tulis(parent, name, isi, mime, fid)
        raise


def _tulis(parent, name, isi, mime, fid=None):
    h = {"Authorization": f"Bearer {token()}"}
    if fid:
        r = requests.patch(f"{UPLOAD}/{fid}", params={"uploadType": "media"}, data=isi, headers={**h, "Content-Type": mime}, timeout=300)
    else:
        meta = {"name": name, "parents": [parent], "mimeType": mime}
        r = requests.post(UPLOAD, params={"uploadType": "multipart", "fields": "id"},
                          files={"metadata": ("m", json.dumps(meta), "application/json"), "file": (name, isi, mime)}, headers=h, timeout=300)
    r.raise_for_status()
    return r.json().get("id", fid)


def pengelola(v, nama_akun):
    acc = v.get("ownerAcc") or "owner"
    if acc in AKUN:
        f = AKUN[acc]
    elif nama_akun.get(acc):
        f = "Mitra " + nama_akun[acc]
    else:
        f = "Akun " + acc
    if f == "Admin ADMIN_PASSWORD":
        return f, ""
    n = re.sub(r"^(Mitra|Admin|Akun)\s+", "", f)
    return f, (n[:1].upper() if not f.startswith("Akun ") else "")


def aman(s):
    return re.sub(r'[\\/:*?"<>|]+', " ", s).strip()[:120] or "tanpa nama"


def rp(n):
    return ("Rp " + f"{int(n):,}".replace(",", ".")) if n else "-"


def teks_data(v, pengelola_nama):
    b = [f"Nama: {v.get('name')}", f"Lokasi: {v.get('location') or '-'}",
         f"Kamar: {v.get('bedrooms') or '-'} · Kamar mandi: {v.get('bathrooms') or '-'}",
         f"Kapasitas: normal {v.get('capStd') or '-'} · maks {v.get('capMax') or '-'} orang",
         f"Harga weekday: {rp(v.get('priceWeekday'))}", f"Harga semi weekend: {rp(v.get('priceSemi'))}",
         f"Harga weekend: {rp(v.get('priceWeekend'))}", f"Harga high season: {rp(v.get('priceHigh'))}",
         "", "Fasilitas:"] + [f"- {f}" for f in v.get("facilities") or []]
    if v.get("desc"):
        b += ["", "Deskripsi:", v["desc"]]
    if v.get("rules"):
        b += ["", "Peraturan villa:", v["rules"] if isinstance(v["rules"], str) else "\n".join(v["rules"])]
    b += ["", f"Dikelola: {pengelola_nama}", f"Diinput: {v.get('createdBy') or '-'} {v.get('createdAt') or ''}",
          f"Terakhir diubah: {v.get('updatedBy') or '-'} {v.get('updatedAt') or ''}",
          f"Status di website: {v.get('status') or 'tayang'}", f"ID website: {v.get('id')}",
          f"Foto: {len(v.get('photos') or [])}", "",
          "(Dibackup otomatis dari website/aplikasi PGV Admin. Harga setor & kontak pemilik nggak ditulis di sini, itu rahasia di website.)"]
    return "\n".join(b)


def backup(v, s, fold_nama):
    """Foto yang belum pernah dibackup + Data villa.txt (ditimpa). Foto lama yang udah dihapus di web tetap disimpan."""
    root = folder(folder(SIAP, fold_nama), SUB)
    vf = s.get("folder") or folder(root, aman(v["name"]))
    s["folder"] = vf
    udah = set(s.get("foto", []))
    for i, u in enumerate(v.get("photos") or []):
        if u in udah:
            continue
        r = requests.get("https://puncakgovillas.com" + u, headers=UA, timeout=120)
        r.raise_for_status()
        ext = (Path(u).suffix or ".jpg")[:5]
        tulis(vf, f"{i + 1:02d}{ext}", r.content, r.headers.get("content-type", "image/jpeg"))
        udah.add(u)
    s["foto"] = sorted(udah)
    tulis(vf, "Data villa.txt", teks_data(v, fold_nama).encode(), "text/plain", file_id(vf, "Data villa.txt"))
    return vf


def pdf_lama(v, semua_pdf):
    """PDF villa ini di folder hasil: '<harga> <nama bersih> <n> Kamar - PGV[ X].pdf' (harga & kamar boleh beda)."""
    n = re.escape(pdfgen.nama_bersih(v).lower())
    pola = re.compile(rf"^\d+[.,]\d\s+{n}\s+\d+\s+kamar\s*-\s*pgv(\s+([a-z]{{1,4}}))?\.pdf$", re.I)
    out = []
    for p in semua_pdf:
        m = pola.match(re.sub(r"\s+", " ", p["name"].strip()))
        if m:
            out.append((p, (m.group(2) or "").upper()))
    return out


def tes(vid):
    """--tes <villaId>: bikin PDF villa itu ke out/ (nggak upload, nggak ubah state) + tunjukin rencana backup."""
    data = requests.get("https://puncakgovillas.com/api/data", headers=UA, timeout=60).json()
    v = next(x for x in data["villas"] if x["id"] == vid)
    nama_akun = {x.get("createdById"): x.get("createdBy") for x in data["villas"] if x.get("createdById")}
    fold_nama, ini = pengelola(v, nama_akun)
    semua_pdf = [f for f in children(pdfgen.HASIL) if f["mimeType"] == "application/pdf"]
    lama = pdf_lama(v, semua_pdf)
    ini_pdf = next((i for _, i in lama if i), ini)
    pdfgen.template()
    out = Path("out"); out.mkdir(exist_ok=True)
    path = out / pdfgen.nama_file(v, ini_pdf)
    n = pdfgen.bikin(v, ini_pdf, path)
    (out / "Data villa.txt").write_text(teks_data(v, fold_nama))
    print(f"TES {v['name']}: PDF {path.name} ({n} foto) · PDF lama: {[p['name'] for p, _ in lama]} · backup ke {fold_nama}/{SUB}/{aman(v['name'])}")


def backup_semua():
    """--backup-semua: SEMUA villa di web (kecuali ditolak) yang belum punya folder backup -> foto web + Data villa.txt,
    biar strukturnya seragam per mitra (dipakai buat katalog WA, user 21 Des).
    Cuma nambah file di Drive, nggak bikin PDF, nggak ubah web. State disimpen tiap 5 villa (aman kalau run kepotong)."""
    data = requests.get("https://puncakgovillas.com/api/data", headers=UA, timeout=60).json()
    villas = data["villas"]
    nama_akun = {x.get("createdById"): x.get("createdBy") for x in villas if x.get("createdById") and x.get("createdBy")}
    state, sfid = baca_state()
    S = state["villa"]
    calon = [v for v in villas if v.get("status") != "rejected" and not (S.get(v["id"], {}).get("folder") and S.get(v["id"], {}).get("foto")) and v.get("photos")]
    print(f"{len(calon)} villa mau dibackup")
    hasil = {}
    for i, v in enumerate(calon, 1):
        s = S.setdefault(v["id"], {})
        fold_nama, _ = pengelola(v, nama_akun)
        try:
            backup(v, s, fold_nama)
            if s.get("data") is None:
                s["data"] = sig_data(v)
            hasil[fold_nama] = hasil.get(fold_nama, 0) + 1
            print(f"📦 {i}/{len(calon)} {v['name']} -> {fold_nama} ({len(s['foto'])} foto)")
        except Exception as e:  # noqa: BLE001
            print(f"❌ {v['name']}: {str(e)[:150]}")
        if i % 5 == 0 or i == len(calon):
            tulis(SIAP, STATE, json.dumps(state, ensure_ascii=False).encode(), "application/json", sfid)
    print("RINGKASAN", json.dumps(hasil, ensure_ascii=False))


def main():
    data = requests.get("https://puncakgovillas.com/api/data", headers=UA, timeout=60).json()
    villas = data["villas"]
    nama_akun = {x.get("createdById"): x.get("createdBy") for x in villas if x.get("createdById") and x.get("createdBy")}
    state, sfid = baca_state()
    if state is None:
        state = {"villa": {v["id"]: {"pdf": sig_pdf(v), "data": sig_data(v)} for v in villas}}
        print(f"Run pertama: nyatet {len(villas)} villa (nggak bikin apa-apa).")
        if not DRY:
            tulis(SIAP, STATE, json.dumps(state).encode(), "application/json")
        return
    S = state["villa"]
    semua_pdf = None
    laporan, kerja = [], 0
    for v in villas:
        vid = v["id"]
        s = S.setdefault(vid, {})
        sp, sd = sig_pdf(v), sig_data(v)
        if s.get("pdf") == sp and s.get("data") == sd:
            continue
        status = v.get("status") or "tayang"
        if (v.get("updatedBy") or v.get("createdBy")) == BOT or status == "rejected":
            s["pdf"], s["data"] = sp, sd  # urusan task PDF villa / villa ditolak
            continue
        if status == "pending" and s.get("data") == sd:
            continue  # udah dibackup, PDF nunggu disetujui
        if kerja >= MAKS:
            laporan.append(f"⏳ {v['name']}: nunggu run berikutnya"); continue
        kerja += 1
        fold_nama, ini = pengelola(v, nama_akun)
        try:
            if s.get("data") != sd:
                if DRY:
                    laporan.append(f"[dry] backup {v['name']} -> {fold_nama}/{SUB}")
                else:
                    backup(v, s, fold_nama); s["data"] = sd
                    laporan.append(f"📦 {v['name']}: data mentah dibackup ke {fold_nama}/{SUB}")
            if s.get("pdf") != sp:
                if status == "pending":
                    laporan.append(f"⏸ {v['name']}: PDF nunggu disetujui di tab Verifikasi")
                elif not v.get("photos") or not v.get("priceWeekend") or not v.get("bedrooms"):
                    laporan.append(f"⚠️ {v['name']}: foto/harga weekend/kamar belum lengkap, PDF belum dibikin")
                else:
                    if semua_pdf is None:
                        semua_pdf = [f for f in children(pdfgen.HASIL) if f["mimeType"] == "application/pdf"]
                        pdfgen.template()
                    lama = pdf_lama(v, semua_pdf)
                    ini_pdf = next((i for _, i in lama if i), ini)
                    path = pdfgen.WORK / pdfgen.nama_file(v, ini_pdf)
                    if DRY:
                        laporan.append(f"[dry] PDF {path.name} (buang {len(lama)} lama)")
                    else:
                        nfoto = pdfgen.bikin(v, ini_pdf, path)
                        baru = pdfgen.upload(path)
                        for p, _ in lama:
                            if p["id"] != baru:
                                pdfgen.buang(p["id"])
                        semua_pdf = [p for p in semua_pdf if p["id"] not in {x["id"] for x, _ in lama}] + [{"id": baru, "name": path.name}]
                        s["pdf"] = sp
                        laporan.append(f"📄 {path.name} ({nfoto} foto){' · PDF lama dibuang' if lama else ''}")
        except Exception as e:  # noqa: BLE001
            laporan.append(f"❌ {v['name']}: {str(e)[:150]}")
    state["dicek"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    state["laporan_terakhir"] = laporan or state.get("laporan_terakhir", [])
    if not DRY:
        tulis(SIAP, STATE, json.dumps(state, ensure_ascii=False).encode(), "application/json", sfid)
    print("\n".join(laporan) or "Nggak ada villa baru / berubah dari aplikasi.")


if __name__ == "__main__":
    if "--backup-semua" in sys.argv:
        backup_semua()
    elif "--tes" in sys.argv:
        tes(sys.argv[sys.argv.index("--tes") + 1])
    else:
        main()
