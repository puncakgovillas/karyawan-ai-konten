"""Bikin PDF villa dari data WEBSITE (website = patokan, user 19 Des), upload ke Drive "hasil pdf puncakgovillas",
lalu buang PDF lama villa itu ke Trash Drive.
pdfvilla/pdfweb.txt, satu baris per villa:  villaId|inisial|idPdfLama1,idPdfLama2   (inisial & PDF lama boleh kosong)
Baris diawali "TES " = bikin aja, simpan ke out/ (di-commit ke branch), NGGAK upload & NGGAK hapus.
Desain sama dengan template build_villa_pdf.py (skill pdf-villa-pgv): halaman foto 960x540 + halaman spek A4 landscape.
"""
import io, json, re, sys
from pathlib import Path

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/editor")
from edit import drive, token  # noqa: E402
import requests  # noqa: E402
from PIL import Image, ImageOps, ImageEnhance, ImageStat, ImageFilter  # noqa: E402
from reportlab.pdfgen import canvas  # noqa: E402
from reportlab.lib.colors import HexColor, white  # noqa: E402
from reportlab.lib.utils import ImageReader  # noqa: E402

HASIL = "13L60Bya1hrKVjq0BepHl8bIyAaK2648v"
TEMPLATE = "14XVN7ILWRuWfG8OfOIc479MT9Y582lnH"
API = "https://www.googleapis.com/drive/v3"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
UA = {"User-Agent": "PuncakGoVillas-KaryawanAI/1.0"}
OUT = Path("out"); OUT.mkdir(exist_ok=True)
WORK = Path("/tmp/pdfweb"); WORK.mkdir(exist_ok=True)
LAYANAN = ["1. Catring = Rp100.000 (3x Makan + 1 Snack)", "2. Kambing Guling = Rp2.000.000",
           "3. Orgen Tunggal = Rp2.500.000 (2 Artis)", "4. Extra Bed = Rp40.000 (1 Set)",
           "5. Sewa Balon Floatis", "Cek Testimoni Pembayaran:", "instagram.com/puncakgovillas"]


def template():
    fs = drive("GET", "files", params={"q": f"'{TEMPLATE}' in parents and trashed = false", "fields": "files(id,name)"}).json()["files"]
    for f in fs:
        if f["name"] in ("logo_wm.png", "bar_wm.png"):
            r = requests.get(f"{API}/files/{f['id']}", params={"alt": "media"}, headers={"Authorization": f"Bearer {token()}"}, timeout=120)
            r.raise_for_status(); (WORK / f["name"]).write_bytes(r.content)


def rp(n):
    return "Rp " + f"{int(n):,}".replace(",", ".") + " / malam"


def enhance(im):
    im = ImageOps.autocontrast(im, cutoff=0.5)
    L = ImageStat.Stat(im.convert("L")).mean[0]
    if L < 125:
        g = max(0.6, min(1.0, (L / 130) ** 0.8))
        im = im.point([int(255 * ((i / 255) ** g)) for i in range(256)] * 3)
    im = ImageEnhance.Color(im).enhance(1.15)
    im = ImageEnhance.Contrast(im).enhance(1.04)
    return ImageEnhance.Sharpness(im).enhance(1.2)


def nama_bersih(v):
    n = re.sub(r"\s+", " ", v["name"]).strip(" -–")
    return n if n.lower().startswith("villa") else "Villa " + n


def bikin(v, ini, path):
    name = nama_bersih(v)
    PW, PH = 960, 540
    c = canvas.Canvas(str(path), pagesize=(PW, PH)); c.setTitle(path.stem)
    logo = ImageReader(str(WORK / "logo_wm.png")); bar = ImageReader(str(WORK / "bar_wm.png"))
    LW = 200; LH = LW * 652 / 1400; BW = 680; BH = BW * 68 / 1350
    size = (1280, 720); n = 0
    for i, u in enumerate(v.get("photos", [])):
        try:
            r = requests.get("https://puncakgovillas.com" + u, headers=UA, timeout=60); r.raise_for_status()
            im = Image.open(io.BytesIO(r.content)).convert("RGB")
        except Exception as e:  # noqa: BLE001
            print("  foto gagal", u, e); continue
        if im.width / im.height < 1.1:
            bg = ImageOps.fit(im, size, method=Image.LANCZOS).filter(ImageFilter.GaussianBlur(40))
            bg = ImageEnhance.Brightness(bg).enhance(0.7)
            fg = im.copy(); fg.thumbnail(size, Image.LANCZOS)
            bg.paste(fg, ((size[0] - fg.width) // 2, (size[1] - fg.height) // 2)); im = bg
        else:
            im = ImageOps.fit(im, size, method=Image.LANCZOS)
        p = WORK / f"{i}.jpg"; enhance(im).save(p, quality=72, progressive=True)
        c.drawImage(str(p), 0, 0, PW, PH)
        c.drawImage(logo, (PW - LW) / 2, PH - LH - 4, LW, LH, mask="auto")
        c.drawImage(bar, (PW - BW) / 2, 8, BW, BH, mask="auto")
        c.showPage(); n += 1
    SW, SH = 841.89, 595.28
    c.setPageSize((SW, SH))
    BLUE = HexColor("#1F4FA0"); ORANGE = HexColor("#B96C35"); BOX = HexColor("#EAF1FA"); TXT = HexColor("#1E2433")
    c.setFillColor(white); c.rect(0, 0, SW, SH, fill=1, stroke=0)
    faint = Image.open(WORK / "logo_wm.png").convert("RGBA")
    faint.putalpha(faint.split()[3].point(lambda a: int(a * 0.16))); faint.save(WORK / "faint.png")
    wm_w = 600; c.drawImage(str(WORK / "faint.png"), (SW - wm_w) / 2, 140, wm_w, wm_w * 652 / 1400, mask="auto")
    c.setFillColor(BLUE); c.rect(0, SH - 78, SW, 78, fill=1, stroke=0)
    c.setFillColor(white); c.setFont("Helvetica-Bold", 24); c.drawString(36, SH - 43, name)
    c.setFont("Helvetica", 12); c.drawString(36, SH - 63, (v.get("location") or "").strip())
    kap = f"{v.get('capMax') or v.get('capStd')} Orang, {v['bedrooms']} Kamar"
    if v.get("bathrooms"):
        kap += f", {v['bathrooms']} Kamar Mandi"
    boxes = [("Weekday", rp(v["priceWeekday"]) if v.get("priceWeekday") else "-", 14), ("Weekend", rp(v["priceWeekend"]), 14), ("Kapasitas", kap, 11)]
    bw = (SW - 72 - 36) / 3
    for k, (l, val, fs) in enumerate(boxes):
        x = 36 + k * (bw + 18); y = SH - 156
        c.setFillColor(BOX); c.roundRect(x, y, bw, 60, 6, fill=1, stroke=0)
        c.setFillColor(HexColor("#5B6475")); c.setFont("Helvetica", 9.5); c.drawString(x + 10, y + 42, l)
        while fs > 7 and c.stringWidth(val, "Helvetica-Bold", fs) > bw - 20: fs -= 0.5
        c.setFillColor(TXT); c.setFont("Helvetica-Bold", fs); c.drawString(x + 10, y + 20, val)
    c.setFillColor(ORANGE); c.setFont("Helvetica-Bold", 14)
    c.drawString(36, SH - 186, "Fasilitas"); c.drawString(433, SH - 186, "Layanan tambahan")
    fas = [f.strip() for f in v.get("facilities", []) if f.strip()]
    step = min(16, 290 / max(len(fas), 1)); fs = 11 if step >= 14 else max(8, step * 0.75)
    c.setFillColor(TXT); c.setFont("Helvetica", fs)
    for i, f in enumerate(fas):
        c.drawString(36, SH - 206 - i * step, "•  " + f)
    c.setFont("Helvetica", 11)
    for i, f in enumerate(LAYANAN):
        c.drawString(433, SH - 206 - i * 16.5, "•  " + f)
    c.setFillColor(ORANGE); c.rect(0, 0, SW, 40, fill=1, stroke=0)
    c.setFillColor(white); c.setFont("Helvetica-Bold", 10.5)
    c.drawCentredString(SW / 2, 15, "WA 088 9393 9090   |   IG @puncakgovillas   |   TikTok @puncakgovillas   |   YouTube PuncakGoVillas")
    c.showPage(); c.save()
    return n


def nama_file(v, ini):
    return f"{v['priceWeekend'] / 1e6:.1f} {nama_bersih(v)} {v['bedrooms']} Kamar - PGV{(' ' + ini) if ini else ''}.pdf"


def upload(path):
    meta = {"name": path.name, "parents": [HASIL], "mimeType": "application/pdf"}
    files = {"metadata": ("m", json.dumps(meta), "application/json"), "file": (path.name, path.read_bytes(), "application/pdf")}
    r = requests.post(UPLOAD, params={"uploadType": "multipart", "fields": "id,name"}, files=files,
                      headers={"Authorization": f"Bearer {token()}"}, timeout=300)
    r.raise_for_status(); return r.json()["id"]


def buang(fid):
    try:
        drive("PATCH", f"files/{fid}", json={"trashed": True}, params={"supportsAllDrives": True})
        return "ok"
    except Exception as e:  # noqa: BLE001
        return str(e)[:120]


template()
data = requests.get("https://puncakgovillas.com/api/data", headers=UA, timeout=60).json()
V = {v["id"]: v for v in data["villas"]}
laporan = []
for baris in Path(__file__).with_name("pdfweb.txt").read_text().splitlines():
    baris = baris.strip()
    if not baris or baris.startswith("#"):
        continue
    tes = baris.startswith("TES ")
    vid, ini, lama = (baris[4:] if tes else baris).split("|")
    v = V.get(vid.strip())
    if not v:
        laporan.append({"id": vid, "error": "villa nggak ada"}); continue
    try:
        path = WORK / nama_file(v, ini.strip())
        nfoto = bikin(v, ini.strip(), path)
        rec = {"id": vid, "nama": path.name, "foto": nfoto, "mb": round(path.stat().st_size / 1e6, 1)}
        if tes:
            (OUT / path.name).write_bytes(path.read_bytes())
        else:
            rec["drive"] = upload(path)
            rec["dibuang"] = {f: buang(f) for f in lama.split(",") if f.strip()}
        laporan.append(rec); print(rec)
    except Exception as e:  # noqa: BLE001
        laporan.append({"id": vid, "error": str(e)}); print(vid, "GAGAL", e)
json.dump(laporan, open(OUT / "laporan.json", "w"), ensure_ascii=False, indent=1)
