"""Robot antrian PDF villa (tanpa AI): scan Drive + website, tulis ringkasan ke Drive "antrian-pdf-villa.json".

Kenapa: Karyawan AI PDF Villa (Claude) dulu tiap run nyari-nyari sendiri folder mana yang perlu PDF. Itu makan
token walau ujungnya "nggak ada apa-apa". Sekarang skrip ini (GitHub Actions tiap jam, bareng robot pindah) yang
ngitung status A/B/C semua villa, jadi Claude tinggal baca 1 file: kalau kosong langsung berhenti, kalau ada
kerjaan tinggal ngerjain yang ada di daftar (milih foto, baca doc spek, bikin PDF, upload).

Aturan status sama persis dengan prompt Karyawan AI PDF Villa (v9):
  A = belum ada PDF di "hasil pdf puncakgovillas" (atau villa pengelola yang PDF-nya belum berinisial)
  B = ada file di folder villa (selain penanda ✅/📁/⏸) yang lebih baru dari createdTime PDF terbaru
      (b_foto = ada image/* yang lebih baru, b_harga = ada file bukan gambar yang lebih baru)
  C = udah ada PDF & nggak ada yang lebih baru
Villa di "<pengelola>/1. Done PDF" cuma dicek B (nggak pernah A).

Yang dikerjain skrip sendiri (aman, nggak butuh AI):
  - Villa status C yang udah ada di website & belum ada penanda ✅, dan di foldernya nggak ada doc spek
    (atau ada penanda 📁 = dibalikin buat update tapi ternyata nggak ada yang baru) -> bikin penanda
    "✅ Sudah dibikin PDF.txt", lalu robot pindah langsung mindahin ke "1. Done PDF".
  - Villa C di website yang ada doc speknya tetep diserahin ke Claude ("cek_setor") karena harga setor &
    no. pemilik harus dibaca dari doc dulu.
Nama dicocokin persis setelah dinormalisasi (+ alias.json). Yang mirip tapi nggak persis dikasih "kandidat"
biar Claude yang mutusin; skrip nggak pernah nandain villa yang namanya ragu.
"""
import datetime
import difflib
import os
import json
import re
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "editor"))
from edit import FOLDER, drive, token  # noqa: E402
import requests  # noqa: E402

SIAP = "1AMrQbqE3m5hd_7-fVkmlLZNketRnu9QY"
HASIL = "13L60Bya1hrKVjq0BepHl8bIyAaK2648v"
DONE = "1. Done PDF"
DARI_APLIKASI = "2. Dari Aplikasi"  # backup data mentah villa dari aplikasi (pdfvilla/aplikasi.py), bukan antrian
MARKER = "✅ Sudah dibikin PDF"
DIPINDAH = "📁 Udah dipindah ke Done PDF"
DITUNDA = "⏸ Dilewati"  # dibikin Claude kalau villa nunggu pemilik (spek kosong, nama ragu, akun belum ada)
DICEK = "🔎 Dicek"  # dibikin Claude kalau doc berubah tapi harga jual/spek sama (cuma setor/no. pemilik) -> nggak perlu PDF ulang
PENANDA = (MARKER, DIPINDAH, DITUNDA, DICEK)
HASIL_PDF = re.compile(r"^\d+[.,]\d\s")  # salinan PDF hasil (diawali harga) di folder villa: bukan doc spek
OUT = "antrian-pdf-villa.json"
ADMIN_PEMILIK = "Admin ADMIN_PASSWORD"
UA = "PuncakGoVillas-KaryawanAI/1.0 (+https://puncakgovillas.com)"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
DRY = os.environ.get("ANTRIAN_DRY") == "1"  # tes: nggak bikin penanda apa-apa
WIB = datetime.timezone(datetime.timedelta(hours=7))

ALIAS = {k: v for k, v in json.load(open(Path(__file__).with_name("alias.json"), encoding="utf-8")).items()
         if not k.startswith("_")}


def q(s):
    return s.replace("\\", "\\\\").replace("'", "\\'")


def ls(folder_id):
    out, page = [], None
    while True:
        params = {"q": f"'{folder_id}' in parents and trashed = false", "pageSize": 1000,
                  "fields": "nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,webViewLink)"}
        if page:
            params["pageToken"] = page
        j = drive("GET", "files", params=params).json()
        out += j.get("files", [])
        page = j.get("nextPageToken")
        if not page:
            return out


def walk(folder_id, depth=0):
    """Semua file (bukan folder) di dalam folder villa, termasuk subfolder."""
    files = []
    for f in ls(folder_id):
        if f["mimeType"] == FOLDER:
            if depth < 4:
                files += walk(f["id"], depth + 1)
        else:
            files.append(f)
    return files


def key(s, pdf=False):
    """Nama -> kunci cocok: abaikan 'Villa', 'PGV', 'kav', kurung, jumlah kamar, harga depan, inisial belakang, spasi."""
    s = (s or "").strip()
    if s.lower().endswith(".pdf"):
        s = s[:-4]
    s = re.sub(r"\s*-\s*pgv\b.*$", "", s, flags=re.I)
    if pdf:
        s = re.sub(r"^\d+[.,]\d\s+", "", s)
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"\b\d+\s*kamar\b", " ", s, flags=re.I)
    s = s.lower()
    s = re.sub(r"\b(villa|pgv|kav)\b\.?", " ", s)
    return re.sub(r"[^a-z0-9]", "", s)


def pdf_inisial(name):
    m = re.search(r"-\s*PGV\s+([A-Za-z]{1,4})\s*(\.pdf)?$", name.strip(), flags=re.I)
    return m.group(1).upper() if m else ""


def alias_of(folder_name):
    k = key(folder_name)
    for nama, a in ALIAS.items():
        if key(nama) == k:
            return a
    return None


def pengelola_info(name):
    """'Mitra Nival' -> ('Nival', 'N', True); 'Mitra Nival (NV)' -> ('Nival', 'NV', True); Admin ADMIN_PASSWORD -> tanpa inisial."""
    if name.strip() == ADMIN_PEMILIK:
        return "ADMIN_PASSWORD", "", False
    nama = re.sub(r"^(Mitra|Admin)\s+", "", name.strip(), flags=re.I)
    m = re.search(r"\(([^)]+)\)", nama)
    nama_bersih = re.sub(r"\s*\([^)]*\)", "", nama).strip()
    inisial = m.group(1).strip().upper() if m else nama_bersih[:1].upper()
    return nama_bersih, inisial, True


def website_villas():
    req = urllib.request.Request("https://puncakgovillas.com/api/data", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return [{"id": v.get("id"), "name": v.get("name", ""), "status": v.get("status") or "ok"}
                for v in json.loads(r.read()).get("villas", [])]


def kandidat(k, names, pdf=False, n=3):
    keys = {key(x, pdf=pdf): x for x in names}
    return [keys[m] for m in difflib.get_close_matches(k, list(keys), n=n, cutoff=0.75) if m != k]


def lite(f):
    return {"name": f["name"], "id": f["id"], "link": f.get("webViewLink", ""), "created": f["createdTime"]}


def bikin_penanda(villa_id, pdf):
    tgl = datetime.datetime.now(WIB).strftime("%d-%m-%Y %H:%M WIB")
    isi = f"PDF: {pdf['name']}\nLink: {pdf.get('webViewLink', '')}\nTanggal: {tgl}\n(ditandai robot antrian: PDF ada & villa udah di website)\n"
    upload_text(isi, "✅ Sudah dibikin PDF.txt", villa_id)


def upload_text(text, name, parent=None, file_id=None):
    data = text.encode("utf-8")
    h = {"Authorization": f"Bearer {token()}"}
    if file_id:
        r = requests.patch(f"{UPLOAD}/{file_id}", params={"uploadType": "media"}, data=data,
                           headers={**h, "Content-Type": "text/plain; charset=utf-8"}, timeout=60)
    else:
        meta = {"name": name, "mimeType": "text/plain"}
        if parent:
            meta["parents"] = [parent]
        b = "pgvbatas"
        body = (f"--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta)}\r\n"
                f"--{b}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n").encode() + data + f"\r\n--{b}--".encode()
        r = requests.post(UPLOAD, params={"uploadType": "multipart"}, data=body,
                          headers={**h, "Content-Type": f"multipart/related; boundary={b}"}, timeout=60)
    if not r.ok:
        raise RuntimeError(f"upload {name}: {r.status_code} {r.text[:200]}")
    return r.json()


def kumpulin_villa(errors):
    """Daftar folder villa: di antrian (langsung / pengelola) + di '<pengelola>/1. Done PDF' (cuma buat B)."""
    villas = []
    for f in ls(SIAP):
        if f["mimeType"] != FOLDER or f["name"].strip() == DONE:
            continue
        if re.match(r"^Akun [0-9a-f]{8}$", f["name"].strip()):
            continue  # folder backup robot aplikasi buat akun yang namanya belum kebaca, bukan villa
        if re.match(r"^(Mitra|Admin)\s", f["name"], flags=re.I):
            nama, inisial, pakai_mitra = pengelola_info(f["name"])
            for v in ls(f["id"]):
                if v["mimeType"] != FOLDER or v["name"].strip() == DARI_APLIKASI:
                    continue
                base = {"asal": "pengelola", "folder_pengelola": f["name"], "pengelola": nama,
                        "inisial": inisial, "pakai_mitra": pakai_mitra}
                if v["name"].strip() == DONE:
                    try:
                        for d in ls(v["id"]):
                            if d["mimeType"] == FOLDER:
                                villas.append({**base, "folder": d, "lokasi": "done"})
                    except Exception as e:
                        errors.append(f"baca {f['name']}/{DONE}: {e}")
                else:
                    villas.append({**base, "folder": v, "lokasi": "antrian"})
        else:
            villas.append({"asal": "langsung", "folder_pengelola": "", "pengelola": "", "inisial": "",
                           "pakai_mitra": False, "folder": f, "lokasi": "antrian"})
    return villas


def main():
    now = datetime.datetime.now(datetime.timezone.utc)
    errors = []
    pdfs = [p for p in ls(HASIL) if p["mimeType"] == "application/pdf"]
    by_key = {}
    for p in pdfs:
        by_key.setdefault(key(p["name"], pdf=True), []).append(p)
    try:
        web = website_villas()
        web_ok = True
    except Exception as e:
        web, web_ok = [], False
        errors.append(f"website /api/data: {e}")
    web_by_key = {}
    for w in web:
        web_by_key.setdefault(key(w["name"]), []).append(w)

    kerjaan, ditunda, ditandai, jumlah = [], [], [], {"antrian": 0, "done_dicek": 0, "C": 0, "nunggu_pindah": 0}
    for v in kumpulin_villa(errors):
        fo = v["folder"]
        jumlah["antrian" if v["lokasi"] == "antrian" else "done_dicek"] += 1
        try:
            files = walk(fo["id"])
        except Exception as e:
            errors.append(f"baca folder {fo['name']}: {e}")
            continue
        ada_marker = any(f["name"].startswith(MARKER) for f in files)
        ada_dipindah = any(f["name"].startswith(DIPINDAH) for f in files)
        tunda = [f for f in files if f["name"].startswith(DITUNDA)]
        dicek = [f["createdTime"] for f in files if f["name"].startswith(DICEK)]
        isi = [f for f in files if not f["name"].startswith(PENANDA)
               and not (f["mimeType"] == "application/pdf" and HASIL_PDF.match(f["name"]))]
        al = alias_of(fo["name"])
        nama_pakai = al["pakai"] if al else ""
        pdf_keys = {key(fo["name"])} | ({key(nama_pakai)} if nama_pakai else set())
        web_keys = pdf_keys | ({key(al["web"])} if al and al.get("web") else set())
        cocok = sorted([p for k in pdf_keys for p in by_key.get(k, [])], key=lambda p: p["createdTime"])
        pdf = cocok[-1] if cocok else None
        web_m = {w["id"]: w for k in web_keys for w in web_by_key.get(k, [])}
        web_m = list(web_m.values())

        if v["lokasi"] == "done" and not pdf:
            continue  # villa Done tanpa PDF di folder hasil: abaikan (aturan v9)

        b_foto = b_harga = False
        baru = []
        if not pdf:
            status = "A"
        elif v["inisial"] and pdf_inisial(pdf["name"]) != v["inisial"]:
            status = "A"  # villa pengelola, PDF lama belum berinisial -> bikin ulang pakai nama baru
        else:
            patokan = max([pdf["createdTime"]] + dicek)
            baru = [f for f in isi if max(f["createdTime"], f["modifiedTime"]) > patokan]
            b_foto = any(f["mimeType"].startswith("image/") for f in baru)
            b_harga = any(not f["mimeType"].startswith("image/") for f in baru)
            status = "B" if baru else "C"

        item = {
            "folder": fo["name"], "folder_id": fo["id"], "folder_created": fo["createdTime"],
            "lokasi": v["lokasi"], "asal": v["asal"], "folder_pengelola": v["folder_pengelola"],
            "pengelola": v["pengelola"], "inisial": v["inisial"], "pakai_mitra": v["pakai_mitra"],
            "status": status, "b_foto": b_foto, "b_harga": b_harga,
            "alias": al or None,
            "pdf_terbaru": lite(pdf) if pdf else None,
            "jumlah_pdf_cocok": len(cocok),
            "website": web_m[0] if len(web_m) == 1 else None,
            "website_dobel": web_m if len(web_m) > 1 else [],
            "file_baru": [{"name": f["name"], "mime": f["mimeType"], "waktu": max(f["createdTime"], f["modifiedTime"])}
                          for f in baru][:20],
            "jumlah_foto": sum(1 for f in isi if f["mimeType"].startswith("image/")),
            "ada_doc": any(not f["mimeType"].startswith(("image/", "video/")) for f in isi),
            "ada_penanda_selesai": ada_marker, "ada_penanda_dipindah": ada_dipindah,
        }
        if status == "A":
            item["kandidat_pdf"] = kandidat(key(nama_pakai or fo["name"]), [p["name"] for p in pdfs], pdf=True)
        if not web_m and web_ok:
            item["kandidat_web"] = kandidat(key((al or {}).get("web") or nama_pakai or fo["name"]), [w["name"] for w in web])

        # Ditunda Claude (nunggu pemilik) & belum ada file baru setelah itu -> jangan dikerjain ulang.
        # Berlaku juga buat status C (PDF ada) yang bakal jadi upload / nama_ragu / cek_setor;
        # yang udah ✅ atau udah di Done tetap lewat jalur biasa.
        if tunda and not (status == "C" and (ada_marker or v["lokasi"] == "done")):
            t_tunda = max(f["createdTime"] for f in tunda)
            if not any(max(f["createdTime"], f["modifiedTime"]) > t_tunda for f in isi):
                item["alasan_tunda"] = sorted(tunda, key=lambda f: f["createdTime"])[-1]["name"]
                ditunda.append(item)
                continue

        if status in ("A", "B"):
            item["jenis"] = "pdf_baru" if status == "A" else "pdf_ulang"
            kerjaan.append(item)
            continue
        jumlah["C"] += 1
        if v["lokasi"] == "done":
            continue
        if ada_marker:
            jumlah["nunggu_pindah"] += 1
            continue
        if not web_ok:
            item["jenis"] = "cek_website"  # website nggak kebaca dari robot -> Claude yang cek
            kerjaan.append(item)
        elif len(web_m) > 1:
            item["jenis"] = "nama_ragu"
            kerjaan.append(item)
        elif not web_m:
            item["jenis"] = "upload"  # PDF ada, villa belum di website (kalau alias jangan_upload -> Claude cek nama)
            kerjaan.append(item)
        elif item["ada_doc"] and not ada_dipindah:
            item["jenis"] = "cek_setor"  # baca doc: harga setor / no. pemilik -> --setor, lalu tandain selesai
            kerjaan.append(item)
        else:
            try:
                if not DRY:
                    bikin_penanda(fo["id"], pdf)
                ditandai.append({"folder": fo["name"], "pdf": pdf["name"], "website": web_m[0]["name"]})
            except Exception as e:
                errors.append(f"penanda {fo['name']}: {e}")

    # Urutan prioritas (sama kayak v9): B dulu, upload, A villa pengelola, A villa langsung folder terbaru.
    def prio(it):
        j = it["jenis"]
        if j == "pdf_ulang":
            return (0, "")
        if j == "upload":
            return (1, "")
        if j == "pdf_baru" and it["asal"] == "pengelola":
            return (2, "")
        if j == "pdf_baru":
            return (3, "".join(chr(255 - ord(c)) for c in it["folder_created"]))  # terbaru dulu
        return (4, "")
    kerjaan.sort(key=prio)
    berat = [k for k in kerjaan if k["jenis"] in ("pdf_baru", "pdf_ulang", "upload")]

    hasil = {
        "dibuat": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dibuat_wib": now.astimezone(WIB).strftime("%d-%m-%Y %H:%M WIB"),
        "kosong": not kerjaan,
        "jatah_per_run": 4,
        "jumlah_kerjaan_berat": len(berat),
        "kerjaan": kerjaan,
        "ditunda": ditunda,
        "ditandai_robot": ditandai,
        "jumlah": jumlah,
        "website_kebaca": web_ok,
        "tes_dry_run": DRY,
        "error": errors,
    }
    teks = json.dumps(hasil, ensure_ascii=False, indent=1)
    ada = drive("GET", "files", params={"q": f"name = '{OUT}' and 'root' in parents and trashed = false",
                                        "fields": "files(id)"}).json().get("files", [])
    upload_text(teks, OUT, file_id=ada[0]["id"] if ada else None)
    print(f"Antrian: {len(kerjaan)} kerjaan ({len(berat)} berat), {len(ditunda)} ditunda, "
          f"{len(ditandai)} ditandai robot, {jumlah}. Error: {len(errors)}")
    for e in errors:
        print("  -", e)
    for k in kerjaan:
        print(f"  [{k['jenis']}] {k['folder_pengelola'] + '/' if k['folder_pengelola'] else ''}{k['folder']}"
              f" ({k['lokasi']})")
    for d in ditandai:
        print(f"  [ditandai] {d['folder']} -> {d['pdf']}")


if __name__ == "__main__":
    main()
