"""Audit PDF villa vs website (thread "Samain data villa web dengan PDF").
Semua PDF di Drive "hasil pdf puncakgovillas" (rekursif): teks halaman terakhir (spek) + dhash tiap foto.
Website: dhash semua foto tiap villa. Hasil -> out/audit.json (di-commit ke branch, dibandingin di sandbox Claude).
"""
import io, json, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/editor")
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from edit import token  # noqa: E402
from foto6 import semua_pdf, HASIL, API  # noqa: E402  (foto6 juga jalanin isi foto6.txt saat import -> dikosongin)
import fitz, requests  # noqa: E402
from PIL import Image  # noqa: E402

UA = {"User-Agent": "PuncakGoVillas-KaryawanAI/1.0"}
OUT = Path("out"); OUT.mkdir(exist_ok=True)


def dhash(im):
    g = im.convert("L").resize((9, 8), Image.LANCZOS)
    px = list(g.getdata())
    return "%016x" % sum(1 << i for i in range(64) if px[(i // 8) * 9 + i % 8] > px[(i // 8) * 9 + i % 8 + 1])


def pdf(item):
    jalur, f = item
    try:
        r = requests.get(f"{API}/files/{f['id']}", params={"alt": "media", "supportsAllDrives": True},
                         headers={"Authorization": f"Bearer {token()}"}, timeout=600)
        r.raise_for_status()
        doc = fitz.open(stream=r.content, filetype="pdf")
        hs = []
        for i, page in enumerate(doc):
            if i == len(doc) - 1:
                break
            imgs = page.get_images(full=True)
            if not imgs:
                continue
            foto = [x for x in imgs if not x[1]] or imgs
            best = max(foto, key=lambda x: x[2] * x[3])
            hs.append(dhash(Image.open(io.BytesIO(doc.extract_image(best[0])["image"]))))
        teks = doc[len(doc) - 1].get_text() if len(doc) else ""
        return {"path": jalur + f["name"], "id": f["id"], "modified": f.get("modifiedTime"), "pages": len(doc), "teks": teks, "foto": hs}
    except Exception as e:  # noqa: BLE001
        return {"path": jalur + f["name"], "id": f["id"], "error": str(e)}


def webfoto(url):
    try:
        r = requests.get("https://puncakgovillas.com" + url, headers=UA, timeout=60)
        r.raise_for_status()
        return url, dhash(Image.open(io.BytesIO(r.content)))
    except Exception as e:  # noqa: BLE001
        return url, "ERR " + str(e)[:80]


items = list(semua_pdf(HASIL))
print(len(items), "PDF")
with ThreadPoolExecutor(6) as ex:
    pdfs = list(ex.map(pdf, items))
data = requests.get("https://puncakgovillas.com/api/data", headers=UA, timeout=60).json()
urls = sorted({p for v in data["villas"] for p in v.get("photos", [])})
print(len(urls), "foto web")
with ThreadPoolExecutor(12) as ex:
    web = dict(ex.map(webfoto, urls))
json.dump({"pdf": pdfs, "web": web}, open(OUT / "audit.json", "w"), ensure_ascii=False)
print("beres", sum(1 for p in pdfs if "error" in p), "gagal")
