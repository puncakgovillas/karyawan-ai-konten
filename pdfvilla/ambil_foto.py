"""Download semua foto dari folder villa Drive (id di pdfvilla/ambil_foto.txt), konversi HEIC,
kecilin ke maks 1600 px, simpan ke out/<nama>/ buat di-upload jadi artifact (bahan bikin PDF villa)."""
import io
import sys
from pathlib import Path

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/editor")
from edit import drive, token  # noqa: E402
import requests  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402
import pillow_heif  # noqa: E402

pillow_heif.register_heif_opener()
API = "https://www.googleapis.com/drive/v3"


def anak(fid):
    out, page = [], None
    while True:
        p = {"q": f"'{fid}' in parents and trashed = false", "fields": "nextPageToken,files(id,name,mimeType)",
             "pageSize": 200, "supportsAllDrives": True, "includeItemsFromAllDrives": True}
        if page:
            p["pageToken"] = page
        j = drive("GET", "files", params=p).json()
        out += j.get("files", [])
        page = j.get("nextPageToken")
        if not page:
            return out


def semua_foto(fid):
    for f in anak(fid):
        if f["mimeType"] == "application/vnd.google-apps.folder":
            yield from semua_foto(f["id"])
        elif f["mimeType"].startswith("image/"):
            yield f


for baris in Path(__file__).with_name("ambil_foto.txt").read_text().splitlines():
    if not baris.strip() or baris.startswith("#"):
        continue
    bagian = [x.strip() for x in baris.split("|")]
    if bagian[0] == "file":  # file|<nama simpan>|<fileId> -> download mentah (PDF, template)
        Path("out/file").mkdir(parents=True, exist_ok=True)
        r = requests.get(f"{API}/files/{bagian[2]}", params={"alt": "media", "supportsAllDrives": True},
                         headers={"Authorization": f"Bearer {token()}"}, timeout=600)
        r.raise_for_status()
        (Path("out/file") / bagian[1]).write_bytes(r.content)
        print(f"file {bagian[1]}: {len(r.content)} byte")
        continue
    nama, fid = bagian
    dest = Path("out") / nama
    dest.mkdir(parents=True, exist_ok=True)
    n = 0
    for f in semua_foto(fid):
        r = requests.get(f"{API}/files/{f['id']}", params={"alt": "media", "supportsAllDrives": True},
                         headers={"Authorization": f"Bearer {token()}"}, timeout=600)
        r.raise_for_status()
        try:
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(r.content))).convert("RGB")
        except Exception as e:  # noqa: BLE001
            print(f"  gagal buka {f['name']}: {e}")
            continue
        im.thumbnail((1600, 1600))
        stem = Path(f["name"]).stem.replace(" ", "_")[:60]
        im.save(dest / f"{stem}.jpg", quality=88)
        n += 1
    print(f"{nama}: {n} foto")
