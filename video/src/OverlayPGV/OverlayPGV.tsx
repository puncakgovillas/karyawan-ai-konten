import { loadFont } from "@remotion/fonts";
import {
  AbsoluteFill,
  CalculateMetadataFunction,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

// Motion grafik berlatar TRANSPARAN buat ditumpuk di atas video di CapCut.
// Render jadi MOV ProRes 4444 (ada alpha channel), lihat capcut/README.md.
const fontFamily = "Poppins";
loadFont({ family: fontFamily, url: staticFile("fonts/Poppins-SemiBold.ttf"), weight: "600" });
loadFont({ family: fontFamily, url: staticFile("fonts/Poppins-ExtraBold.ttf"), weight: "800" });

export type OverlayPGVProps = {
  label: string; // pita kecil di atas, mis. "PROMO" / "FASILITAS"
  judul: string;
  poin: string[];
  detik: number; // lama tampil
};

const HIJAU = "#1f6f4a";
const KREM = "#fff7e6";
const FPS = 30;

export const hitungMetadataOverlay: CalculateMetadataFunction<OverlayPGVProps> = ({ props }) => ({
  durationInFrames: Math.round(props.detik * FPS),
  defaultCodec: "prores",
  defaultVideoImageFormat: "png",
  defaultPixelFormat: "yuva444p10le",
  defaultProResProfile: "4444",
  defaultOutName: `overlay-${props.judul.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`,
});

export const OverlayPGV: React.FC<OverlayPGVProps> = ({ label, judul, poin }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const masuk = spring({ frame, fps, config: { damping: 200 } });
  const keluar = interpolate(frame, [durationInFrames - 12, durationInFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const geserKartu = interpolate(masuk, [0, 1], [-700, 0]) + keluar * -700;

  return (
    // Sengaja TANPA backgroundColor biar transparan.
    <AbsoluteFill style={{ fontFamily, justifyContent: "flex-start", paddingTop: 260, paddingLeft: 60 }}>
      <div style={{ translate: `${geserKartu}px 0`, opacity: 1 - keluar, maxWidth: 820 }}>
        <div
          style={{
            display: "inline-block",
            background: KREM,
            color: HIJAU,
            fontWeight: 800,
            fontSize: 34,
            letterSpacing: 4,
            padding: "8px 22px",
            borderRadius: "14px 14px 0 0",
          }}
        >
          {label}
        </div>
        <div
          style={{
            background: HIJAU,
            color: "white",
            padding: "26px 34px 30px",
            borderRadius: "0 22px 22px 22px",
            boxShadow: "0 18px 40px rgba(0,0,0,0.35)",
          }}
        >
          <div style={{ fontWeight: 800, fontSize: 64, lineHeight: 1.1 }}>{judul}</div>
          {poin.map((p, i) => {
            const muncul = spring({ frame: frame - 10 - i * 8, fps, config: { damping: 200 } });
            return (
              <div
                key={p}
                style={{
                  fontWeight: 600,
                  fontSize: 40,
                  marginTop: 14,
                  opacity: muncul,
                  translate: `${interpolate(muncul, [0, 1], [40, 0])}px 0`,
                }}
              >
                ✓ {p}
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
