"""Pindahin folder villa yang udah beres (PDF + upload website) ke "1. Done PDF".

Kenapa lewat sini: connector Drive di Claude nggak boleh mindahin folder yang bukan dia bikin.
Jadi Karyawan AI PDF Villa cuma naruh file penanda MARKER di dalam folder villa yang udah beres,
lalu skrip ini (GitHub Actions, token Drive akun Google Yunus dari Worker konten) yang mindahin.

Aturan pindah:
- Folder villa ada di antrian lama "1. Siap PDF" -> pindah ke "1. Done PDF" lama (sebelahnya).
- Folder villa ada di folder mitra (mis. "Mitra PGV/Nival/CH 65") -> pindah ke "1. Done PDF"
  DI DALAM folder mitra itu (dibikin otomatis kalau belum ada), biar mitranya tau mana yang udah.
- Setelah dipindah, file penanda diganti nama jadi DIPINDAH (tetap jadi catatan buat mitra), biar kalau
  foldernya dibalikin ke "1. Siap PDF" buat update foto/harga, nggak langsung kepindah lagi sebelum
  PDF-nya dibikin ulang (Karyawan AI bikin penanda baru setelah beres).
"""
import datetime

import sys

sys.path.insert(0, __file__.rsplit("/", 2)[0] + "/editor")
from edit import FOLDER, drive  # noqa: E402  (token Drive & helper sama dengan editor konten)

MARKER = "✅ Sudah dibikin PDF"  # nama file penanda (txt/Doc), dicocokin pakai "contains"
DIPINDAH = "📁 Udah dipindah ke Done PDF"  # nama penanda setelah dipindah (nggak cocok sama MARKER)
DONE = "1. Done PDF"
SIAP_LAMA = "1AMrQbqE3m5hd_7-fVkmlLZNketRnu9QY"
DONE_LAMA = "1ltC2vcdY7rLqnNdFrT1RQ6pBeGbvmRop"


def q(s):
    return s.replace("\\", "\\\\").replace("'", "\\'")


def find(query, fields="id,name,parents"):
    out, page = [], None
    while True:
        params = {"q": query, "fields": f"nextPageToken,files({fields})", "pageSize": 200,
                  "supportsAllDrives": True, "includeItemsFromAllDrives": True}
        if page:
            params["pageToken"] = page
        j = drive("GET", "files", params=params).json()
        out += j.get("files", [])
        page = j.get("nextPageToken")
        if not page:
            return out


def meta(fid):
    return drive("GET", f"files/{fid}", params={"fields": "id,name,parents,mimeType", "supportsAllDrives": True}).json()


def done_folder(parent_id):
    if parent_id == SIAP_LAMA:
        return DONE_LAMA
    ada = find(f"'{parent_id}' in parents and name = '{q(DONE)}' and mimeType = '{FOLDER}' and trashed = false")
    if ada:
        return ada[0]["id"]
    r = drive("POST", "files", params={"supportsAllDrives": True},
              json={"name": DONE, "mimeType": FOLDER, "parents": [parent_id]})
    print(f"  bikin folder '{DONE}' baru")
    return r.json()["id"]


def tandai_dipindah(marker_id):
    tgl = datetime.datetime.utcnow() + datetime.timedelta(hours=7)
    drive("PATCH", f"files/{marker_id}", params={"supportsAllDrives": True, "fields": "id"},
          json={"name": f"{DIPINDAH} {tgl:%d-%m-%Y}.txt"})


def main():
    markers = find(f"name contains '{q(MARKER)}' and trashed = false")
    pindah = gagal = 0
    for m in markers:
        if not m.get("name", "").startswith(MARKER):
            continue
        for vid in m.get("parents", [])[:1]:
            try:
                v = meta(vid)
                if v.get("mimeType") != FOLDER or not v.get("parents"):
                    continue
                gid = v["parents"][0]
                g = meta(gid)
                if g.get("name") == DONE or gid == DONE_LAMA:
                    tandai_dipindah(m["id"])  # udah di Done (dipindah manual / run lama)
                    continue
                tujuan = done_folder(gid)
                drive("PATCH", f"files/{vid}", params={"addParents": tujuan, "removeParents": gid,
                                                        "supportsAllDrives": True, "fields": "id"})
                tandai_dipindah(m["id"])
                print(f"OK  {g.get('name')}/{v['name']} -> {DONE}")
                pindah += 1
            except Exception as e:  # satu gagal jangan bikin yang lain berhenti
                print(f"GAGAL folder {vid}: {e}")
                gagal += 1
    print(f"Selesai: {pindah} folder dipindah, {gagal} gagal, {len(markers)} penanda ketemu.")
    if gagal and not pindah:
        sys.exit(1)


if __name__ == "__main__":
    main()
