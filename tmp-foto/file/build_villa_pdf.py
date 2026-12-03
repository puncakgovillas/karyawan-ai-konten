import os
from PIL import Image, ImageOps, ImageEnhance, ImageStat
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white
from reportlab.lib.utils import ImageReader

import json, sys
CFG = json.load(open(sys.argv[1], encoding='utf-8'))
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = CFG['src_dir']            # folder berisi foto JPG hasil konversi
OUT = CFG['work_dir']           # folder kerja sementara
os.makedirs(OUT + '/img', exist_ok=True)
LOGO = os.path.join(HERE, 'logo_wm.png')
BAR = os.path.join(HERE, 'bar_wm.png')
ORDER = CFG['order']            # nama file foto (tanpa .jpg) urut: kolam, view, fasilitas, ruang tengah, kamar tidur, kamar mandi
NAME = CFG['name']; LOC = CFG['lokasi']
WEEKDAY = CFG['weekday']; WEEKEND = CFG['weekend']; KAPASITAS = CFG['kapasitas']
FASILITAS = CFG['fasilitas']; LAYANAN = CFG['layanan']
def enhance(im):
    im = ImageOps.autocontrast(im, cutoff=0.5)
    L = ImageStat.Stat(im.convert('L')).mean[0]
    if L < 125:
        g = max(0.6, min(1.0, (L / 130) ** 0.8))
        lut = [int(255 * ((i / 255) ** g)) for i in range(256)]
        im = im.point(lut * 3)
    im = ImageEnhance.Color(im).enhance(1.15)
    im = ImageEnhance.Contrast(im).enhance(1.04)
    im = ImageEnhance.Sharpness(im).enhance(1.2)
    return im

PW, PH = 960, 540
pdf = CFG['pdf_path']
c = canvas.Canvas(pdf, pagesize=(PW, PH))
c.setTitle(os.path.splitext(os.path.basename(pdf))[0])
logo = ImageReader(LOGO); bar = ImageReader(BAR)
LW = 200; LH = LW * 652 / 1400
BW = 680; BH = BW * 68 / 1350

for i in ORDER:
    im = Image.open(f'{SRC}/{i}.jpg').convert('RGB')
    size = tuple(CFG.get('photo_size', [1600, 900]))
    if im.width / im.height < 1.1:  # portrait/square: blurred background, photo contained
        from PIL import ImageFilter
        bg = ImageOps.fit(im, size, method=Image.LANCZOS).filter(ImageFilter.GaussianBlur(40))
        bg = ImageEnhance.Brightness(bg).enhance(0.7)
        fg = im.copy(); fg.thumbnail(size, Image.LANCZOS)
        bg.paste(fg, ((size[0] - fg.width) // 2, (size[1] - fg.height) // 2)); im = bg
    else:
        im = ImageOps.fit(im, size, method=Image.LANCZOS)  # full-bleed 16:9
    im = enhance(im)
    p = f'{OUT}/img/{i}.jpg'; im.save(p, quality=CFG.get('quality', 82), optimize=True, progressive=True)
    c.drawImage(p, 0, 0, PW, PH)
    c.drawImage(logo, (PW - LW) / 2, PH - LH - 4, LW, LH, mask='auto')
    c.drawImage(bar, (PW - BW) / 2, 8, BW, BH, mask='auto')
    c.showPage()

# spec page (A4 landscape, like the sample)
SW, SH = 841.89, 595.28
c.setPageSize((SW, SH))
BLUE = HexColor('#1F4FA0'); ORANGE = HexColor('#B96C35'); BOX = HexColor('#EAF1FA'); TXT = HexColor('#1E2433')
c.setFillColor(white); c.rect(0, 0, SW, SH, fill=1, stroke=0)
# faint logo watermark
c.saveState(); c.setFillAlpha(0.15)
wm_w = 600; wm_h = wm_w * 652 / 1400
try:
    c.setFillAlpha(1)
    faint = Image.open(LOGO).convert('RGBA')
    a = faint.split()[3].point(lambda v: int(v * 0.16)); faint.putalpha(a)
    faint.save(OUT + '/img/faint.png')
    c.drawImage(OUT + '/img/faint.png', (SW - wm_w) / 2, 140, wm_w, wm_h, mask='auto')
finally:
    c.restoreState()
c.setFillColor(BLUE); c.rect(0, SH - 78, SW, 78, fill=1, stroke=0)
c.setFillColor(white); c.setFont('Helvetica-Bold', 24); c.drawString(36, SH - 43, NAME)
c.setFont('Helvetica', 12); c.drawString(36, SH - 63, LOC)
boxes = [('Weekday', WEEKDAY, 14), ('Weekend', WEEKEND, 14), ('Kapasitas', KAPASITAS, 11)]
bw = (SW - 72 - 2 * 18) / 3
for k, (l, v, fs) in enumerate(boxes):
    x = 36 + k * (bw + 18); y = SH - 156
    c.setFillColor(BOX); c.roundRect(x, y, bw, 60, 6, fill=1, stroke=0)
    c.setFillColor(HexColor('#5B6475')); c.setFont('Helvetica', 9.5); c.drawString(x + 10, y + 42, l)
    c.setFillColor(TXT); c.setFont('Helvetica-Bold', fs); c.drawString(x + 10, y + 20, v)
c.setFillColor(ORANGE); c.setFont('Helvetica-Bold', 14)
c.drawString(36, SH - 186, 'Fasilitas'); c.drawString(433, SH - 186, 'Layanan tambahan')
c.setFillColor(TXT); c.setFont('Helvetica', 11)
for n, f in enumerate(FASILITAS):
    c.drawString(36, SH - 206 - n * 16, '•  ' + f)
for n, f in enumerate(LAYANAN):
    c.drawString(433, SH - 206 - n * 16.5, '•  ' + f)
c.setFillColor(ORANGE); c.rect(0, 0, SW, 40, fill=1, stroke=0)
c.setFillColor(white); c.setFont('Helvetica-Bold', 10.5)
c.drawCentredString(SW / 2, 15, 'WA 088 9393 9090   |   IG @puncakgovillas   |   TikTok @puncakgovillas   |   YouTube PuncakGoVillas')
c.showPage(); c.save()
print(pdf)
