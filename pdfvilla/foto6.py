"""Foto villa dari PDF di Drive "hasil pdf puncakgovillas" (thread tambah foto villa yang masih 6).
pdfvilla/foto6.txt:
  baris "LIST"          -> daftar semua PDF (rekursif) ke tmp-foto6/daftar.tsv (nama, id, size, modified)
  baris "villaId|fileId" -> download PDF, ambil JPEG asli tiap halaman (halaman terakhir = spek, dibuang),
                            kecilin ke lebar maks 1280, simpan tmp-foto6/<villaId>/NN.jpg
"""
import io
import sys
from pathlib import Path

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/editor")
from edit import drive, token  # noqa: E402
import fitz  # noqa: E402
import requests  # noqa: E402
from PIL import Image  # noqa: E402

API = "https://www.googleapis.com/drive/v3"
HASIL = "13L60Bya1hrKVjq0BepHl8bIyAaK2648v"
OUT = Path("out")


def anak(fid):
    out, page = [], None
    while True:
        p = {"q": f"'{fid}' in parents and trashed = false", "fields": "nextPageToken,files(id,name,mimeType,size,modifiedTime)",
             "pageSize": 1000, "supportsAllDrives": True, "includeItemsFromAllDrives": True}
        if page:
            p["pageToken"] = page
        j = drive("GET", "files", params=p).json()
        out += j.get("files", [])
        page = j.get("nextPageToken")
        if not page:
            return out


def semua_pdf(fid, jalur=""):
    for f in anak(fid):
        if f["mimeType"] == "application/vnd.google-apps.folder":
            yield from semua_pdf(f["id"], jalur + f["name"] + "/")
        elif f["mimeType"] == "application/pdf":
            yield jalur, f


def ambil(vid, fid):
    r = requests.get(f"{API}/files/{fid}", params={"alt": "media", "supportsAllDrives": True},
                     headers={"Authorization": f"Bearer {token()}"}, timeout=600)
    r.raise_for_status()
    doc = fitz.open(stream=r.content, filetype="pdf")
    dest = OUT / vid
    dest.mkdir(parents=True, exist_ok=True)
    n = 0
    for i, page in enumerate(doc):
        if i == len(doc) - 1:
            break  # halaman spek
        imgs = page.get_images(full=True)
        if not imgs:
            continue
        # foto villa = gambar terbesar tanpa transparansi (logo & bar PGV pakai smask)
        foto = [x for x in imgs if not x[1]] or imgs
        best = max(foto, key=lambda x: x[2] * x[3])
        im = Image.open(io.BytesIO(doc.extract_image(best[0])["image"])).convert("RGB")
        if im.width > 1280:
            im = im.resize((1280, round(im.height * 1280 / im.width)), Image.LANCZOS)
        n += 1
        im.save(dest / f"{n:02d}.jpg", quality=85)
    print(f"{vid}: {n} foto")


OUT.mkdir(exist_ok=True)
for baris in Path(__file__).with_name("foto6.txt").read_text().splitlines():
    baris = baris.strip()
    if not baris or baris.startswith("#"):
        continue
    if baris == "LIST":
        with open(OUT / "daftar.tsv", "w") as fo:
            for jalur, f in semua_pdf(HASIL):
                fo.write(f"{jalur}{f['name']}\t{f['id']}\t{f.get('size', '')}\t{f.get('modifiedTime', '')}\n")
        continue
    vid, fid = [x.strip() for x in baris.split("|")]
    try:
        ambil(vid, fid)
    except Exception as e:  # noqa: BLE001
        print(f"{vid}: GAGAL {e}")
