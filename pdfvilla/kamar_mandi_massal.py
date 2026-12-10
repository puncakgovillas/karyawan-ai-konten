"""Sekali jalan (10 Des, user setuju): tambah kamar mandi di halaman spek SEMUA PDF lama di folder hasil.

Cuma halaman terakhir (spek) yang diganti, halaman foto nggak disentuh. Hasil di-upload jadi file baru
dengan nama yang sama di folder hasil, PDF lama dipindah ke subfolder backup (nggak dihapus).
Dilewati: PDF yang udah ada "Kamar Mandi" di kotak Kapasitas, PDF format lama (bukan template Claude),
dan villa yang jumlah kamar mandinya nggak ketemu (PDF & website kosong) -> nggak ngarang.
MODE=dry -> cuma hitung, nggak upload/mindahin.
"""
import json, os, sys, tempfile, traceback
from pathlib import Path

import requests

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/editor")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit import children, download, upload, move  # noqa: E402
from kamar_mandi import respec  # noqa: E402

HASIL = "13L60Bya1hrKVjq0BepHl8bIyAaK2648v"
BACKUP = "1XW-J0jQvduH4Ls9hvLRtqVm_Md-oOPGl"  # "_PDF lama (sebelum ada kamar mandi)"
LOGO_ID = "1YiVOsInyv9hEm87TBIAIU9bKtJ35RcRt"  # _template/logo_wm.png
MODE = os.environ.get("MODE", "dry").strip()
LIMIT = int(os.environ.get("LIMIT", "500"))


def km_website():
    try:
        r = requests.get("https://puncakgovillas.com/api/data", headers={"User-Agent": "PuncakGoVillas-KaryawanAI/1.0"}, timeout=60)
        return {v["name"].strip().lower(): v.get("bathrooms") for v in r.json()["villas"]}
    except Exception as e:  # noqa: BLE001
        print("data website nggak kebaca:", e)
        return {}


def main():
    kerja = Path(tempfile.mkdtemp())
    logo = download({"id": LOGO_ID}, kerja / "logo_wm.png")
    web = km_website()
    print(f"MODE={MODE} data website: {len(web)} villa")
    pdfs = [f for f in children(HASIL) if f["mimeType"] == "application/pdf"]
    hasil = {"ok": [], "sudah": [], "km_kosong": [], "format_lain": [], "error": []}
    n = 0
    for f in pdfs:
        if n >= LIMIT:
            break
        src = kerja / f"src_{f['id']}.pdf"
        out_dir = kerja / f["id"]
        out_dir.mkdir()
        dst = out_dir / f["name"]
        try:
            download(f, src)
            import pdfplumber
            with pdfplumber.open(src) as p:
                nama = (p.pages[-1].extract_text() or "").split("\n")[0].strip().lower()
            fb = str(web.get(nama) or "-")
            st, info = respec(str(src), str(dst), fb, str(logo))
        except AssertionError as e:
            st, info = "format_lain", str(e)
        except Exception as e:  # noqa: BLE001
            st, info = "error", f"{type(e).__name__}: {e}"
            traceback.print_exc()
        hasil[st].append(f"{f['name']} -> {info}")
        print(f"[{st}] {f['name']} -> {info}", flush=True)
        if st == "ok":
            n += 1
            if MODE == "jalan":
                upload(dst, HASIL, "application/pdf")
                move(f["id"], HASIL, BACKUP)
        src.unlink(missing_ok=True)
    print("\nRINGKASAN " + json.dumps({k: len(v) for k, v in hasil.items()}))
    for k in ("km_kosong", "format_lain", "error"):
        for x in hasil[k]:
            print(f"  {k}: {x}")


if __name__ == "__main__":
    main()
