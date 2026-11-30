"""Bikin project (draft) CapCut desktop dari video + motion grafik transparan + subtitle.

Claude nggak "ngoprek" CapCut-nya: dia cuma nulis file draft_content.json yang
nanti dibuka CapCut. Jadi aman buat akun, dan project asli lu nggak disentuh
(selalu bikin draft BARU).

Pakai:
    pip install pycapcut==0.0.4
    python capcut/bikin_draft.py rencana.json --keluar "<folder draft>/Nama Project"

rencana.json:
{
  "nama": "Tes Claude PGV",
  "folder_media_pc": "E:\\\\Kantor PGV\\\\CapCut Claude\\\\media",
  "folder_draft_pc": "C:/Users/<nama>/AppData/Local/CapCut/User Data/Projects/com.lveditor.draft",
  "video_utama": "media/contoh-promo-villa.mp4",
  "motion": [{"file": "media/overlay.mov", "mulai": 1.0}],
  "subtitle": [{"teks": "Villa private pool di Puncak", "mulai": 0.5, "selesai": 3.0}]
}

Path file lokal dipakai buat baca durasi/ukuran (ffprobe). Di draft, path-nya
diganti jadi folder_media_pc + nama file, karena CapCut buka file dari komputer lu.
"""

import argparse
import json
import ntpath
import os
import subprocess
import uuid

import pycapcut as cc
from pycapcut import SEC, trange


def materi(path_lokal: str, path_pc: str) -> cc.VideoMaterial:
    """VideoMaterial dari ffprobe (tanpa pymediainfo), path diarahkan ke komputer user."""
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height:format=duration", "-of", "json", path_lokal,
    ]))
    m = cc.VideoMaterial.__new__(cc.VideoMaterial)
    m.material_name = ntpath.basename(path_pc)
    m.material_id = uuid.uuid4().hex
    m.local_material_id = ""
    m.path = path_pc.replace("\\", "/")
    m.crop_settings = cc.CropSettings()
    m.material_type = "video"
    m.duration = int(round(float(info["format"]["duration"]) * SEC))
    m.width = int(info["streams"][0]["width"])
    m.height = int(info["streams"][0]["height"])
    return m


def bikin(rencana: dict, dasar: str, keluar: str) -> None:
    pc = rencana["folder_media_pc"]
    ke_pc = lambda f: ntpath.join(pc, os.path.basename(f))  # noqa: E731
    lokal = lambda f: f if os.path.isabs(f) else os.path.join(dasar, f)  # noqa: E731

    utama = materi(lokal(rencana["video_utama"]), ke_pc(rencana["video_utama"]))
    sc = cc.ScriptFile(utama.width, utama.height, 30)
    sc.add_track(cc.TrackType.video, "Video Utama")
    sc.add_segment(cc.VideoSegment(utama, trange(0, utama.duration)), "Video Utama")

    # Motion grafik di track sendiri, di atas video utama.
    if rencana.get("motion"):
        sc.add_track(cc.TrackType.video, "Motion Claude", relative_index=1)
        for mg in rencana["motion"]:
            m = materi(lokal(mg["file"]), ke_pc(mg["file"]))
            sc.add_segment(cc.VideoSegment(m, trange(int(mg["mulai"] * SEC), m.duration)), "Motion Claude")

    # Subtitle pakai teks asli CapCut, jadi typo bisa dibenerin langsung di CapCut.
    if rencana.get("subtitle"):
        sc.add_track(cc.TrackType.text, "Subtitle Claude")
        gaya = cc.TextStyle(size=9.0, bold=True, color=(1.0, 1.0, 1.0), align=1, auto_wrapping=True)
        tepi = cc.TextBorder(color=(0.12, 0.43, 0.29), width=45.0)
        posisi = cc.ClipSettings(transform_y=-0.6)  # bawah layar, di atas tombol-tombol TikTok/Reels
        for s in rencana["subtitle"]:
            t = trange(int(s["mulai"] * SEC), int((s["selesai"] - s["mulai"]) * SEC))
            sc.add_segment(cc.TextSegment(s["teks"], t, style=gaya, border=tepi, clip_settings=posisi),
                           "Subtitle Claude")

    os.makedirs(keluar, exist_ok=False)  # nggak pernah nimpa draft yang udah ada
    sc.dump(os.path.join(keluar, "draft_content.json"))

    meta_tpl = os.path.join(os.path.dirname(cc.__file__), "assets", "draft_meta_info.json")
    meta = json.load(open(meta_tpl, encoding="utf-8"))
    meta.update({
        "draft_id": str(uuid.uuid4()).upper(),
        "draft_name": rencana["nama"],
        "tm_duration": sc.duration,
    })
    if rencana.get("folder_draft_pc"):  # folder draft CapCut di komputer user
        akar = rencana["folder_draft_pc"].replace("\\", "/")
        meta.update({"draft_root_path": akar, "draft_fold_path": f"{akar}/{os.path.basename(keluar)}"})
    with open(os.path.join(keluar, "draft_meta_info.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=4)
    print(f"Draft '{rencana['nama']}' jadi: {keluar} ({sc.duration / SEC:.1f} detik)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("rencana")
    ap.add_argument("--keluar", required=True)
    a = ap.parse_args()
    bikin(json.load(open(a.rencana, encoding="utf-8")), os.path.dirname(os.path.abspath(a.rencana)), a.keluar)
