# Ganti halaman spek terakhir PDF villa: tambah kamar mandi di kotak Kapasitas.
# pakai: python3 kamar_mandi.py in.pdf out.pdf <kamar_mandi_fallback_or_-> logo_wm.png
# Angka kamar mandi: dari baris fasilitas PDF ("3 Kamar Mandi"), kalau nggak ada pakai data website.
import sys, re, os, io, pdfplumber
from pypdf import PdfReader, PdfWriter
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white
SW, SH = 841.89, 595.28


def respec(src, dst, km_fb, LOGO):
    """Return (status, info). status: ok / sudah / km_kosong."""
    with pdfplumber.open(src) as pdf:
        pg = pdf.pages[-1]
        words = pg.extract_words(keep_blank_chars=True, x_tolerance=2, extra_attrs=['size'])
    def lines(filt):
        rows = {}
        for w in words:
            if filt(w): rows.setdefault(round(w['top']), []).append(w)
        out = []
        for t in sorted(rows):
            ws = sorted(rows[t], key=lambda w: w['x0'])
            out.append((t, ws[0]['x0'], ' '.join(w['text'].strip() for w in ws), ws[0]['size']))
        return out
    hdr = lines(lambda w: w['top'] < 78)
    assert len(hdr) >= 2, 'header?'
    NAME, LOC = hdr[0][2], hdr[1][2]
    bw = (SW - 72 - 36) / 3
    box = {}
    for k in range(3):
        x0 = 36 + k * (bw + 18)
        ls = lines(lambda w, x0=x0: 78 <= w['top'] < 165 and x0 - 2 <= w['x0'] < x0 + bw)
        box[k] = [l[2] for l in ls]
    lab = [b[0] for b in box.values()]
    assert lab == ['Weekday', 'Weekend', 'Kapasitas'], lab
    WEEKDAY, WEEKEND, KAP = box[0][1], box[1][1], box[2][1]
    body = lambda left: lines(lambda w: 190 < w['top'] < SH - 45 and ((w['x0'] < 420) == left))
    def items(ls, title):
        out = []
        for t, x, s, sz in ls:
            if s.startswith(title): continue
            s = re.sub(r'^(•|\(cid:\d+\))\s*', '', s).strip()
            if s: out.append(s)
        return out
    FAS = items(body(True), 'Fasilitas'); LAY = items(body(False), 'Layanan tambahan')
    km = ''
    for f in FAS:
        m = re.match(r'^(\d+)\s*Kamar\s*Mandi', f, re.I)
        if m: km = m.group(1); src_km = 'pdf'
    if not km and km_fb not in ('-', '', '0'): km = km_fb; src_km = 'website'
    if 'mandi' in KAP.lower(): return 'sudah', KAP
    if not km: return 'km_kosong', NAME
    KAP2 = KAP + ', ' + km + ' Kamar Mandi'
    # gambar halaman spek (sama persis dengan build_villa_pdf.py)
    buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=(SW, SH))
    BLUE = HexColor('#1F4FA0'); ORANGE = HexColor('#B96C35'); BOX = HexColor('#EAF1FA'); TXT = HexColor('#1E2433')
    c.setFillColor(white); c.rect(0, 0, SW, SH, fill=1, stroke=0)
    wm_w = 600; wm_h = wm_w * 652 / 1400
    faint = Image.open(LOGO).convert('RGBA'); a = faint.split()[3].point(lambda v: int(v * 0.16)); faint.putalpha(a)
    faint.save(dst + '.faint.png'); c.drawImage(dst + '.faint.png', (SW - wm_w) / 2, 140, wm_w, wm_h, mask='auto')
    c.setFillColor(BLUE); c.rect(0, SH - 78, SW, 78, fill=1, stroke=0)
    c.setFillColor(white); c.setFont('Helvetica-Bold', 24); c.drawString(36, SH - 43, NAME)
    c.setFont('Helvetica', 12); c.drawString(36, SH - 63, LOC)
    for k, (l, v, fs) in enumerate([('Weekday', WEEKDAY, 14), ('Weekend', WEEKEND, 14), ('Kapasitas', KAP2, 11)]):
        x = 36 + k * (bw + 18); y = SH - 156
        c.setFillColor(BOX); c.roundRect(x, y, bw, 60, 6, fill=1, stroke=0)
        c.setFillColor(HexColor('#5B6475')); c.setFont('Helvetica', 9.5); c.drawString(x + 10, y + 42, l)
        while fs > 7 and c.stringWidth(v, 'Helvetica-Bold', fs) > bw - 20: fs -= 0.5
        c.setFillColor(TXT); c.setFont('Helvetica-Bold', fs); c.drawString(x + 10, y + 20, v)
    c.setFillColor(ORANGE); c.setFont('Helvetica-Bold', 14)
    c.drawString(36, SH - 186, 'Fasilitas'); c.drawString(433, SH - 186, 'Layanan tambahan')
    c.setFillColor(TXT); c.setFont('Helvetica', 11)
    for n, f in enumerate(FAS): c.drawString(36, SH - 206 - n * 16, '•  ' + f)
    for n, f in enumerate(LAY): c.drawString(433, SH - 206 - n * 16.5, '•  ' + f)
    c.setFillColor(ORANGE); c.rect(0, 0, SW, 40, fill=1, stroke=0)
    c.setFillColor(white); c.setFont('Helvetica-Bold', 10.5)
    c.drawCentredString(SW / 2, 15, 'WA 088 9393 9090   |   IG @puncakgovillas   |   TikTok @puncakgovillas   |   YouTube PuncakGoVillas')
    c.showPage(); c.save()
    r = PdfReader(src); w = PdfWriter()
    for p in r.pages[:-1]: w.add_page(p)
    w.add_page(PdfReader(io.BytesIO(buf.getvalue())).pages[0])
    if r.metadata and r.metadata.get('/Title'): w.add_metadata({'/Title': r.metadata['/Title']})
    w.write(dst)
    return 'ok', f'{NAME} | {KAP2} | km dari {src_km}'


if __name__ == '__main__':
    print(*respec(*sys.argv[1:5]))
