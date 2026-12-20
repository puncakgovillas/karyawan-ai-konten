"""Bantu build APK PGV Admin di GitHub Actions (repo ini publik, jadi kunci tanda tangan disimpan di Drive, bukan di repo).

  python aplikasi-android/drive_apk.py kunci          -> ambil kunci dari Drive (atau bikin baru kalau belum ada),
                                                         tulis /tmp/pgv.jks + KUNCI_FILE/KUNCI_PASS ke $GITHUB_ENV
  python aplikasi-android/drive_apk.py upload <apk>   -> taruh APK di Drive "Aplikasi PGV Admin" (yang lama ditimpa)

Kunci HARUS sama terus: kalau hilang, APK baru nggak bisa dipasang di atas yang lama (harus uninstall dulu).
Salinan kunci: Drive "Aplikasi PGV Admin/_kunci (jangan dihapus)/pgv-admin-kunci.json".
"""
import base64, json, os, secrets, subprocess, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "editor"))
import requests  # noqa: E402
from edit import children, drive, folder, token  # noqa: E402

UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
NAMA_FOLDER = "Aplikasi PGV Admin"
NAMA_KUNCI = "pgv-admin-kunci.json"


def folder_root():
    return folder("root", NAMA_FOLDER)


def kirim(parent, nama, isi, mime, ganti_id=None):
    h = {"Authorization": f"Bearer {token()}"}
    if ganti_id:
        r = requests.patch(f"{UPLOAD}/{ganti_id}", params={"uploadType": "media"}, data=isi, headers={**h, "Content-Type": mime}, timeout=300)
    else:
        meta = {"name": nama, "parents": [parent], "mimeType": mime}
        files = {"metadata": ("m", json.dumps(meta), "application/json"), "file": (nama, isi, mime)}
        r = requests.post(UPLOAD, params={"uploadType": "multipart", "fields": "id"}, files=files, headers=h, timeout=300)
    r.raise_for_status()
    return r.json().get("id", ganti_id)


def kunci():
    dk = folder(folder_root(), "_kunci (jangan dihapus)")
    ada = [f for f in children(dk) if f["name"] == NAMA_KUNCI]
    if ada:
        r = requests.get(f"https://www.googleapis.com/drive/v3/files/{ada[0]['id']}", params={"alt": "media"},
                         headers={"Authorization": f"Bearer {token()}"}, timeout=60)
        r.raise_for_status()
        k = r.json()
        open("/tmp/pgv.jks", "wb").write(base64.b64decode(k["jks"]))
        pw = k["pass"]
        print("Kunci diambil dari Drive.")
    else:
        pw = secrets.token_urlsafe(24)
        subprocess.run(["keytool", "-genkeypair", "-keystore", "/tmp/pgv.jks", "-storetype", "JKS", "-alias", "pgv",
                        "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-storepass", pw, "-keypass", pw,
                        "-dname", "CN=PuncakGoVillas, O=PuncakGoVillas, C=ID"], check=True)
        isi = json.dumps({"jks": base64.b64encode(open("/tmp/pgv.jks", "rb").read()).decode(), "pass": pw,
                          "alias": "pgv", "catatan": "Kunci tanda tangan APK PGV Admin. JANGAN DIHAPUS / DIBAGI."})
        kirim(dk, NAMA_KUNCI, isi.encode(), "application/json")
        print("Kunci baru dibikin & disimpan di Drive.")
    print(f"::add-mask::{pw}")
    with open(os.environ.get("GITHUB_ENV", "/dev/null"), "a") as e:
        e.write(f"KUNCI_FILE=/tmp/pgv.jks\nKUNCI_PASS={pw}\n")


def upload(apk):
    root = folder_root()
    nama = "PGV Admin.apk"
    ada = [f for f in children(root) if f["name"] == nama]
    fid = kirim(root, nama, open(apk, "rb").read(), "application/vnd.android.package-archive", ada[0]["id"] if ada else None)
    print(f"APK di Drive: https://drive.google.com/file/d/{fid}/view")


if __name__ == "__main__":
    if sys.argv[1] == "kunci":
        kunci()
    else:
        upload(sys.argv[2])
