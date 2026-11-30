import { Composition, Folder } from "remotion";
import { OverlayPGV, hitungMetadataOverlay } from "./OverlayPGV/OverlayPGV";
import { PromoVilla, hitungMetadata } from "./PromoVilla/PromoVilla";

export const RemotionRoot: React.FC = () => {
  return (
    <Folder name="Konten-PGV">
      {/* Video promo villa vertikal 9:16 buat Reels/TikTok/Shorts.
          Props diisi editor/edit.py dari file "promo" di folder bahan mentah. */}
      <Composition
        id="PromoVilla"
        component={PromoVilla}
        durationInFrames={450}
        fps={30}
        width={1080}
        height={1920}
        calculateMetadata={hitungMetadata}
        defaultProps={{
          hook: "Villa private pool 15 menit dari Puncak!",
          namaVilla: "Villa Contoh",
          lokasi: "Puncak, Bogor",
          hargaWeekday: "Rp 2.500.000",
          hargaWeekend: "Rp 3.500.000",
          kapasitas: "Max 20 orang",
          fasilitas: ["Kolam renang pribadi", "Karaoke", "BBQ area", "View gunung"],
          foto: ["contoh/1.jpg", "contoh/2.jpg", "contoh/3.jpg", "contoh/4.jpg"],
          kontak: "WA 088 9393 9090",
          akun: "@puncakgovillas",
          musik: "",
        }}
      />
      {/* Motion grafik transparan (MOV ProRes 4444) buat ditumpuk di CapCut. */}
      <Composition
        id="OverlayPGV"
        component={OverlayPGV}
        durationInFrames={120}
        fps={30}
        width={1080}
        height={1920}
        calculateMetadata={hitungMetadataOverlay}
        defaultProps={{
          label: "FASILITAS",
          judul: "Villa Private Pool",
          poin: ["Kolam renang pribadi", "Karaoke & BBQ", "View gunung"],
          detik: 4,
        }}
      />
    </Folder>
  );
};
