"""Editor otomatis PGV: ambil bahan mentah dari Drive "03 Bahan Mentah", edit ringan, taruh di "04 Siap Posting".

Jalan di GitHub Actions (ada ffmpeg). Token Drive diminta ke Worker konten (POST /google/token, kunci EDITOR_KEY),
jadi file hasil edit di-upload atas nama akun Google Yunus.

Struktur yang dibaca:
  03 Bahan Mentah/
    logo.png                (opsional) ditempel di pojok kanan atas
    Musik/*.mp3             (opsional) musik latar video, dipilih acak, volume pelan
    <Nama Konten>/          satu subfolder = satu konten
      foto/video mentah
      caption (Google Doc / .txt, opsional) -> ikut dicopy ke 04 Siap Posting
      hook.txt (opsional)   teks besar di 3 detik pertama video / di foto pertama
      promo.txt (opsional)  kalau ada, foto-fotonya dijadiin video promo villa 9:16 pakai Remotion (folder video/).
                            Isinya baris "kunci: nilai": nama, lokasi, weekday, weekend, kapasitas,
                            fasilitas (pisah koma, 1 per foto setelah foto pertama), kontak, akun.
    Shorts Harian/          video momen harian dari karyawan (orang survei, tamu dateng ke kantor, dll).
                            1 file video = 1 Short. Mau gabung beberapa klip jadi 1 Short? taruh di subfolder.
                            Nama file/subfolder = keterangan buat caption (mis. "survei CH 107.mp4"); nama bawaan HP
                            (VID_2026...) tetap jalan, captionnya aja yang lebih umum. Video tidur nggak dipotong,
                            dikasih latar blur. Hasil: 04 Siap Posting/"Short <tanggal> - <keterangan>".
Setelah diedit, subfolder pindah ke "03 Bahan Mentah/Sudah Diedit". Kalau gagal, namanya dikasih awalan "[GAGAL] ".
"""

import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import re
import textwrap
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageEnhance, ImageFont, ImageOps

BAHAN_ID = "1AO0nGW3OJGQ1a6mV3kfKJkarsxbga08k"
SIAP_ID = "1aCr88qGCAHK3bjgvvtRw3upZl7pejmK8"
SELESAI = "Sudah Diedit"
MUSIK = "Musik"
GAGAL = "[GAGAL] "
SHORTS = "Shorts Harian"  # video momen harian karyawan -> YouTube Shorts
SHORTS_MAX_DETIK = 60
CAPCUT = "CapCut"  # folder "CapCut Drafts"/"CapCut Materials" punya CapCut desktop, jangan diedit/dipindah
FOLDER = "application/vnd.google-apps.folder"
DOC = "application/vnd.google-apps.document"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

W, H = 1080, 1920  # video vertikal 9:16
PW, PH = 1080, 1350  # foto feed 4:5
MAX_DETIK = 45

VIDEO_DIR = Path(__file__).resolve().parent.parent / "video"  # project Remotion
PROMO_MAX_FOTO = 10

WORKER = os.environ.get("WORKER_URL", "https://konten.puncakgovillas.com")
API = "https://www.googleapis.com/drive/v3"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"

_token = None


def token(baru=False):
    """Token dari Worker di-cache di sana maks 50 menit, jadi bisa kadaluarsa di tengah run panjang -> minta lagi kalau 401."""
    global _token
    if baru:
        _token = None
    if not _token:
        key = os.environ.get("EDITOR_KEY", "")
        if not key:
            print("EDITOR_KEY belum diisi di GitHub Secrets, editor dilewatin.")
            sys.exit(0)  # belum disetup = bukan error, biar nggak ada email gagal tiap 2 jam
        r = requests.post(f"{WORKER}/google/token", headers={"x-editor-key": key}, timeout=30)
        if r.status_code == 403:
            print("EDITOR_KEY belum diisi / beda dengan yang di Cloudflare, editor dilewatin.")
            sys.exit(0)
        j = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        if "access_token" not in j:
            print(f"Drive belum siap: {j.get('error', r.status_code)}. Editor dilewatin.")
            sys.exit(0)
        _token = j["access_token"]
    return _token


def drive(method, path, **kw):
    r = requests.request(method, f"{API}/{path}", headers={"Authorization": f"Bearer {token()}"}, timeout=120, **kw)
    if r.status_code == 401:
        r = requests.request(method, f"{API}/{path}", headers={"Authorization": f"Bearer {token(baru=True)}"}, timeout=120, **kw)
    if not r.ok:
        raise RuntimeError(f"Drive {r.status_code}: {r.text[:200]}")
    return r


def children(folder_id):
    out, page = [], None
    while True:
        params = {
            "q": f"'{folder_id}' in parents and trashed = false",
            "fields": "nextPageToken,files(id,name,mimeType,size,parents,createdTime)",
            "pageSize": 200,
            "orderBy": "name",
        }
        if page:
            params["pageToken"] = page
        j = drive("GET", "files", params=params).json()
        out += j["files"]
        page = j.get("nextPageToken")
        if not page:
            return out


def folder(parent, name):
    for f in children(parent):
        if f["mimeType"] == FOLDER and f["name"] == name:
            return f["id"]
    meta = {"name": name, "mimeType": FOLDER, "parents": [parent]}
    return drive("POST", "files", json=meta).json()["id"]


def download(f, dest: Path):
    token(baru=True)  # file gede bisa lama, mulai pakai token yang masih anget
    with requests.get(
        f"{API}/files/{f['id']}", params={"alt": "media"}, headers={"Authorization": f"Bearer {token()}"}, stream=True, timeout=600
    ) as r:
        r.raise_for_status()
        with open(dest, "wb") as out:
            for chunk in r.iter_content(1 << 20):
                out.write(chunk)
    return dest


def upload(path: Path, parent, mime):
    """Resumable upload biar video gede aman."""
    meta = {"name": path.name, "parents": [parent]}
    token(baru=True)
    r = requests.post(
        UPLOAD,
        params={"uploadType": "resumable"},
        headers={"Authorization": f"Bearer {token()}", "X-Upload-Content-Type": mime},
        json=meta,
        timeout=60,
    )
    r.raise_for_status()
    with open(path, "rb") as fh:
        r2 = requests.put(r.headers["Location"], data=fh, headers={"Content-Type": mime}, timeout=1800)
    r2.raise_for_status()


def move(file_id, old_parent, new_parent):
    drive("PATCH", f"files/{file_id}", params={"addParents": new_parent, "removeParents": old_parent}, json={})


def rename(file_id, name):
    drive("PATCH", f"files/{file_id}", json={"name": name})


def read_text(f):
    if f["mimeType"] == DOC:
        return drive("GET", f"files/{f['id']}/export", params={"mimeType": "text/plain"}).text.strip()
    return drive("GET", f"files/{f['id']}", params={"alt": "media"}).text.strip()


def run(cmd):
    if cmd[0] == "ffmpeg":
        cmd = [cmd[0], "-hide_banner", "-loglevel", "error", *cmd[1:]]
    subprocess.run(cmd, check=True)


def durasi(p: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(p)], capture_output=True, text=True
    ).stdout
    return float(json.loads(out)["format"].get("duration", 0) or 0)


def punya_audio(p: Path) -> bool:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", str(p)],
        capture_output=True,
        text=True,
    ).stdout
    return bool(out.strip())


# ---------- video ----------
def edit_video(
    klip: list[Path], kerja: Path, logo: Path | None, musik: Path | None, hook: str,
    max_detik: float = MAX_DETIK, blur: bool = False, vol_musik: float = 0.25,
) -> Path:
    """blur=True: video nggak dipotong ke 9:16, sisanya diisi latar blur (aman buat video tidur / orang di pinggir frame)."""
    jatah = max(3.0, max_detik / len(klip))  # bagi rata durasi maksimal ke tiap klip
    norm = []
    for i, k in enumerate(klip):
        o = kerja / f"n{i}.mp4"
        t = min(durasi(k) or jatah, jatah)
        warna = "fps=30,setsar=1,eq=contrast=1.05:saturation=1.1,format=yuv420p"
        if blur:
            vf = (
                f"split[a][b];[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},boxblur=30:2[bg];"
                f"[b]scale={W}:{H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,{warna}"
            )
        else:
            vf = f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},{warna}"
        cmd = ["ffmpeg", "-y", "-i", str(k)]
        if not punya_audio(k):
            cmd += ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"]
        cmd += ["-t", f"{t:.2f}", "-vf", vf, "-map", "0:v:0", "-map", "0:a:0" if punya_audio(k) else "1:a:0"]
        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", str(o)]
        run(cmd)
        norm.append(o)

    daftar = kerja / "list.txt"
    daftar.write_text("".join(f"file '{p}'\n" for p in norm))
    gabung = kerja / "gabung.mp4"
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(daftar), "-c", "copy", str(gabung)])

    inputs = ["-i", str(gabung)]
    vchain, achain = "[0:v]", "[0:a]"
    filters = []
    if logo:
        inputs += ["-i", str(logo)]
        filters.append(f"[1:v]scale=200:-1[lg];{vchain}[lg]overlay=W-w-40:60[v1]")
        vchain = "[v1]"
    if hook:
        tf = kerja / "hook.txt"
        tf.write_text(textwrap.fill(hook, 18))
        filters.append(
            f"{vchain}drawtext=fontfile={FONT}:textfile={tf}:expansion=none:fontsize=68:line_spacing=12:fontcolor=white:box=1:boxcolor=black@0.55:"
            f"boxborderw=24:x=(w-text_w)/2:y=h*0.18:enable='lt(t,3)'[v2]"
        )
        vchain = "[v2]"
    if musik:
        idx = len(inputs) // 2
        inputs += ["-stream_loop", "-1", "-i", str(musik)]
        filters.append(f"[{idx}:a]volume={vol_musik}[m];{achain}[m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a1]")
        achain = "[a1]"

    hasil = kerja / "hasil_reels.mp4"
    cmd = ["ffmpeg", "-y", *inputs]
    if filters:
        cmd += ["-filter_complex", ";".join(filters)]
    cmd += ["-map", vchain if filters and vchain != "[0:v]" else "0:v", "-map", achain if achain != "[0:a]" else "0:a"]
    cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(hasil)]
    run(cmd)
    return hasil


# ---------- foto ----------
def edit_foto(src: Path, dest: Path, logo: Path | None, hook: str):
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    im = ImageOps.fit(im, (PW, PH), Image.LANCZOS, centering=(0.5, 0.5))
    im = Image.blend(im, ImageOps.autocontrast(im, cutoff=1), 0.5)  # rapihin kontras, nggak lebay
    im = ImageEnhance.Color(im).enhance(1.08)
    if logo:
        lg = Image.open(logo).convert("RGBA")
        lg.thumbnail((200, 200))
        im.paste(lg, (PW - lg.width - 40, 40), lg)
    if hook:
        d = ImageDraw.Draw(im)
        font = ImageFont.truetype(FONT, 64)
        hook = textwrap.fill(hook, 24)
        box = d.multiline_textbbox((0, 0), hook, font=font, align="center")
        tw, th = box[2] - box[0], box[3] - box[1]
        x, y = (PW - tw) // 2, int(PH * 0.78)
        overlay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(overlay).rectangle((x - 30, y - 20, x + tw + 30, y + th + 30), fill=(0, 0, 0, 140))
        im = Image.alpha_composite(im.convert("RGBA"), overlay).convert("RGB")
        ImageDraw.Draw(im).multiline_text((x, y), hook, font=font, fill="white", align="center")
    im.save(dest, "JPEG", quality=92)


# ---------- video promo (Remotion) ----------
def baca_promo(teks: str) -> dict:
    kunci = {"nama": "namaVilla", "lokasi": "lokasi", "weekday": "hargaWeekday", "weekend": "hargaWeekend",
             "kapasitas": "kapasitas", "fasilitas": "fasilitas", "kontak": "kontak", "akun": "akun"}
    out = {}
    for baris in teks.splitlines():
        if ":" not in baris:
            continue
        k, v = baris.split(":", 1)
        k = k.strip().lower()
        if k in kunci and v.strip():
            out[kunci[k]] = v.strip()
    if "fasilitas" in out:
        out["fasilitas"] = [x.strip() for x in out["fasilitas"].split(",") if x.strip()]
    return out


def edit_promo(foto: list[Path], kerja: Path, musik: Path | None, hook: str, promo: dict, nama: str) -> Path:
    """Render template PromoVilla (video/src/PromoVilla) dari foto-foto villa."""
    bahan = VIDEO_DIR / "public" / "bahan"
    shutil.rmtree(bahan, ignore_errors=True)
    bahan.mkdir(parents=True)
    daftar = []
    for i, src in enumerate(foto[:PROMO_MAX_FOTO]):
        im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
        im = ImageOps.fit(im, (W, H), Image.LANCZOS)  # kecilin dulu biar render enteng
        im.save(bahan / f"{i}.jpg", "JPEG", quality=90)
        daftar.append(f"bahan/{i}.jpg")
    props = {
        "hook": hook or promo.get("namaVilla", nama),
        "namaVilla": promo.get("namaVilla", nama),
        "lokasi": promo.get("lokasi", "Puncak, Bogor"),
        "hargaWeekday": promo.get("hargaWeekday", ""),
        "hargaWeekend": promo.get("hargaWeekend", ""),
        "kapasitas": promo.get("kapasitas", ""),
        "fasilitas": promo.get("fasilitas", []),
        "foto": daftar,
        "kontak": promo.get("kontak", "WA 088 9393 9090"),
        "akun": promo.get("akun", "@puncakgovillas"),
        "musik": "",
    }
    if musik:
        shutil.copy(musik, bahan / "musik.mp3")
        props["musik"] = "bahan/musik.mp3"
    (kerja / "props.json").write_text(json.dumps(props))
    hasil = kerja / "hasil_promo.mp4"
    cmd = ["npx", "remotion", "render", "PromoVilla", str(hasil), f"--props={kerja / 'props.json'}"]
    # PGV cuma 2 karyawan -> masuk Free License Remotion (maks 3). Kalau nanti beli lisensi, isi secret REMOTION_LICENSE_KEY.
    cmd.append(f"--license-key={os.environ.get('REMOTION_LICENSE_KEY') or 'free-license'}")
    subprocess.run(cmd, check=True, cwd=VIDEO_DIR)
    return hasil


def proses(konten, logo, musik_list, selesai_id):
    nama = konten["name"]
    isi = children(konten["id"])
    video = [f for f in isi if f["mimeType"].startswith("video/")]
    foto = [f for f in isi if f["mimeType"].startswith("image/")]
    if not video and not foto:
        print(f"- {nama}: belum ada foto/video, dilewatin")
        return
    teks = [f for f in isi if f["mimeType"] in (DOC, "text/plain")]
    hook_f = next((f for f in teks if f["name"].lower().startswith("hook")), None)
    hook = read_text(hook_f)[:80] if hook_f else ""
    promo_f = next((f for f in teks if f["name"].lower().startswith("promo")), None)
    promo = baca_promo(read_text(promo_f)) if promo_f else None
    caption_f = [f for f in teks if f is not hook_f and f is not promo_f]

    print(f"- {nama}: {len(video)} video, {len(foto)} foto", flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        kerja = Path(tmp)
        hasil = []
        if video:
            klip = [download(f, kerja / f"v{i}{Path(f['name']).suffix or '.mp4'}") for i, f in enumerate(video)]
            musik = download(random.choice(musik_list), kerja / "musik.mp3") if musik_list else None
            hasil.append((edit_video(klip, kerja, logo, musik, hook), "video/mp4"))
        mentah = []
        for i, f in enumerate(foto):
            src = download(f, kerja / f"f{i}{Path(f['name']).suffix or '.jpg'}")
            mentah.append(src)
            out = kerja / f"hasil_foto_{i + 1:02d}.jpg"
            edit_foto(src, out, logo, hook if i == 0 else "")
            hasil.append((out, "image/jpeg"))
        if promo is not None and mentah:
            musik = download(random.choice(musik_list), kerja / "musik_promo.mp3") if musik_list else None
            hasil.append((edit_promo(mentah, kerja, musik, hook, promo, nama), "video/mp4"))

        tujuan = folder(SIAP_ID, nama)
        for path, mime in hasil:
            upload(path, tujuan, mime)
        for c in caption_f:
            drive("POST", f"files/{c['id']}/copy", json={"name": c["name"], "parents": [tujuan]})
    move(konten["id"], BAHAN_ID, selesai_id)
    print(f"  ✅ {nama}: {len(hasil)} file hasil edit di 04 Siap Posting")


# ---------- Shorts harian dari karyawan ----------
NAMA_HP = re.compile(r"^(vid|img|pxl|mov|mvi|dsc|dji|gopr|video|whatsapp video|snapchat|screen ?recording|rec)?([\s_\-.0-9:()]|\bat\b)*$", re.I)


def keterangan(nama: str) -> str:
    """Nama file -> keterangan buat caption. Nama bawaan HP (VID_20261204_101500) dianggap kosong."""
    k = Path(nama).stem if "." in nama[-6:] else nama
    k = re.sub(r"[_]+", " ", k).strip()
    if NAMA_HP.match(k):
        return ""
    # Nama acak dari app (fd1dd438..., 686C3773-4410-..., SnapInsta.to AQPm...) bukan keterangan.
    if any(len(t) >= 16 and re.search(r"\d", t) for t in k.split()):
        return ""
    return k[:60]


# Video hasil download dari IG/TikTok orang lain: jangan diposting ulang tanpa izin, dilewatin.
DOWNLOADER = re.compile(r"snapinsta|ssstik|snaptik|savefrom|igdownloader|fastdl|tikmate|musicaldown", re.I)


def wib(iso: str | None) -> str:
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")) if iso else datetime.now(timezone.utc)
    return (t + timedelta(hours=7)).strftime("%Y-%m-%d")


def bikin_thumb(video: Path, dest: Path):
    """1 frame dari tengah video, buat AI nulis caption (lihat isi video, bukan cuma nama file)."""
    t = durasi(video) / 2
    run(["ffmpeg", "-y", "-ss", f"{t:.2f}", "-i", str(video), "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", str(dest)])


def proses_short(item, shorts_id, logo, musik_list, arsip_id):
    nama = item["name"]
    if item["mimeType"] == FOLDER:
        video = [f for f in children(item["id"]) if f["mimeType"].startswith("video/")]
        if not video:
            print(f"- Short {nama}: subfolder belum ada video, dilewatin")
            return
    else:
        video = [item]
    ket = keterangan(nama)
    # Tanggal dari waktu upload + id file -> nama folder tetap sama kalau diulang (nggak dobel).
    judul = judul_short(item)
    print(f"- {judul}: {len(video)} klip", flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        kerja = Path(tmp)
        klip = [download(f, kerja / f"v{i}{Path(f['name']).suffix or '.mp4'}") for i, f in enumerate(video)]
        musik = download(random.choice(musik_list), kerja / "musik.mp3") if musik_list else None
        # Suara asli (orang ngobrol, suasana) yang utama, musik pelan banget di belakang.
        hasil = edit_video(klip, kerja, logo, musik, "", max_detik=SHORTS_MAX_DETIK, blur=True, vol_musik=0.08)
        jadi = kerja / "short.mp4"
        hasil.rename(jadi)
        thumb = kerja / "thumb.jpg"
        bikin_thumb(jadi, thumb)
        tujuan = folder(SIAP_ID, judul)
        sudah = {f["name"] for f in children(tujuan)}
        if "short.mp4" not in sudah:  # run sebelumnya bisa keputus setelah upload
            upload(jadi, tujuan, "video/mp4")
        if "thumb.jpg" not in sudah:
            upload(thumb, tujuan, "image/jpeg")
        if ket and "keterangan.txt" not in sudah:
            ket_file = kerja / "keterangan.txt"
            ket_file.write_text(ket)
            upload(ket_file, tujuan, "text/plain")
    move(item["id"], shorts_id, arsip_id)
    print(f"  ✅ {judul} di 04 Siap Posting")


def judul_short(item) -> str:
    # Id file ikut biar 2 video dengan nama sama ("check in villa braja") nggak numpuk di 1 folder.
    return f"Short {wib(item.get('createdTime'))} - {keterangan(item['name']) or 'momen'} [{item['id'][-5:]}]"


def kembalikan_dobel(shorts_id, selesai_id):
    """Sekali jalan (7 Des): versi lama namain folder tanpa id, jadi video bernama sama ketiban dan cuma 1 yang keupload.
    Folder lama dipindah ke 04/Batal, semua video mentahnya dibalikin ke Shorts Harian buat diedit ulang."""
    arsip = next((f for f in children(selesai_id) if f["mimeType"] == FOLDER and f["name"] == SHORTS), None)
    if not arsip:
        return
    grup = {}
    for f in children(arsip["id"]):
        ket = keterangan(f["name"])
        if f["mimeType"].startswith("video/") and ket:
            grup.setdefault(f"Short {wib(f.get('createdTime'))} - {ket}", []).append(f)
    siap = {f["name"]: f for f in children(SIAP_ID) if f["mimeType"] == FOLDER}
    batal = None
    for nama, raws in grup.items():
        if len(raws) < 2 or nama not in siap:
            continue
        batal = batal or folder(SIAP_ID, "Batal")
        move(siap[nama]["id"], SIAP_ID, batal)
        for r in raws:
            move(r["id"], arsip["id"], shorts_id)
        print(f"- {nama}: {len(raws)} video ketiban, diedit ulang")


def proses_shorts(shorts_id, logo, musik_list, selesai_id):
    isi = []
    for f in children(shorts_id):
        if not (f["mimeType"].startswith("video/") or f["mimeType"] == FOLDER) or f["name"].startswith(GAGAL):
            continue
        if DOWNLOADER.search(f["name"]):
            print(f"- Short {f['name']}: kayaknya download dari IG/TikTok orang, dilewatin (rename kalau ini video sendiri)")
            continue
        isi.append(f)
    if not isi:
        print("Nggak ada video Shorts baru.")
        return
    arsip_id = folder(selesai_id, SHORTS)
    for item in isi:
        try:
            proses_short(item, shorts_id, logo, musik_list, arsip_id)
        except Exception as e:
            print(f"  ❌ Short {item['name']}: {e}", flush=True)
            rename(item["id"], GAGAL + item["name"])


def lengkapi_thumb():
    """Short yang udah diedit sebelum ada thumb.jpg: tambahin, biar caption-nya bisa ditulis dari isi video."""
    n = 0
    for f in children(SIAP_ID):
        if f["mimeType"] != FOLDER or not f["name"].startswith("Short "):
            continue
        isi = children(f["id"])
        if any(x["name"] == "thumb.jpg" for x in isi):
            continue
        vid = next((x for x in isi if x["mimeType"].startswith("video/")), None)
        if not vid:
            continue
        try:
            with tempfile.TemporaryDirectory() as tmp:
                v = download(vid, Path(tmp) / "v.mp4")
                bikin_thumb(v, Path(tmp) / "thumb.jpg")
                upload(Path(tmp) / "thumb.jpg", f["id"], "image/jpeg")
            n += 1
        except Exception as e:
            print(f"  ❌ thumb {f['name']}: {e}", flush=True)
    if n:
        print(f"Thumbnail ditambahin ke {n} Short lama.")


def main():
    isi = children(BAHAN_ID)
    selesai_id = folder(BAHAN_ID, SELESAI)
    logo_f = next((f for f in isi if f["name"].lower().startswith("logo") and f["mimeType"].startswith("image/")), None)
    musik_dir = next((f for f in isi if f["mimeType"] == FOLDER and f["name"] == MUSIK), None)
    musik_list = [f for f in children(musik_dir["id"]) if f["mimeType"].startswith("audio/")] if musik_dir else []

    with tempfile.TemporaryDirectory() as tmp:
        logo = download(logo_f, Path(tmp) / "logo.png") if logo_f else None
        konten = [
            f
            for f in isi
            if f["mimeType"] == FOLDER
            and f["name"] not in (SELESAI, MUSIK, SHORTS)
            and not f["name"].startswith((GAGAL, CAPCUT))
        ]
        if not konten:
            print("Nggak ada bahan baru.")
        for k in konten:
            try:
                proses(k, logo, musik_list, selesai_id)
            except Exception as e:  # satu konten gagal jangan ngeblok yang lain
                print(f"  ❌ {k['name']}: {e}", flush=True)
                rename(k["id"], GAGAL + k["name"])
        kembalikan_dobel(folder(BAHAN_ID, SHORTS), selesai_id)
        proses_shorts(folder(BAHAN_ID, SHORTS), logo, musik_list, selesai_id)
        lengkapi_thumb()


if __name__ == "__main__":
    main()
