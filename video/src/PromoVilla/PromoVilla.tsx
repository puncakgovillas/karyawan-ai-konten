import { loadFont } from "@remotion/fonts";
import { Audio } from "@remotion/media";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import {
  AbsoluteFill,
  CalculateMetadataFunction,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

// Font lokal (public/fonts) biar render nggak tergantung internet.
const fontFamily = "Poppins";
loadFont({ family: fontFamily, url: staticFile("fonts/Poppins-SemiBold.ttf"), weight: "600" });
loadFont({ family: fontFamily, url: staticFile("fonts/Poppins-ExtraBold.ttf"), weight: "800" });

export type PromoVillaProps = {
  hook: string;
  namaVilla: string;
  lokasi: string;
  hargaWeekday: string;
  hargaWeekend: string;
  kapasitas: string;
  fasilitas: string[];
  foto: string[];
  kontak: string;
  akun: string;
  musik: string;
};

const FPS = 30;
const HOOK = 3 * FPS;
const PER_FOTO = Math.round(2.5 * FPS);
const HARGA = 3.5 * FPS;
const CTA = 3 * FPS;
const TRANSISI = 12;
const HIJAU = "#1f6f4a";
const KREM = "#fff7e6";

// Urutan scene: hook (foto 1) -> foto 2..n -> harga -> CTA. Transisi motong durasi total.
const durasiTotal = (jumlahFoto: number) => {
  const sisaFoto = Math.max(jumlahFoto - 1, 0);
  const scene = 1 + sisaFoto + 2;
  return HOOK + sisaFoto * PER_FOTO + HARGA + CTA - (scene - 1) * TRANSISI;
};

export const hitungMetadata: CalculateMetadataFunction<PromoVillaProps> = ({ props }) => ({
  durationInFrames: durasiTotal(props.foto.length),
  defaultOutName: `promo-${props.namaVilla.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
});

const src = (f: string) => (/^https?:\/\//.test(f) ? f : staticFile(f));

// Foto full layar dengan zoom pelan (Ken Burns).
const FotoBergerak: React.FC<{ foto: string; arah: number; durasi: number }> = ({ foto, arah, durasi }) => {
  const frame = useCurrentFrame();
  const skala = interpolate(frame, [0, durasi], arah > 0 ? [1.05, 1.18] : [1.18, 1.05], {
    extrapolateRight: "clamp",
  });
  const geser = interpolate(frame, [0, durasi], [-20 * arah, 20 * arah], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ backgroundColor: "#000", overflow: "hidden" }}>
      <Img
        src={src(foto)}
        style={{ width: "100%", height: "100%", objectFit: "cover", scale: String(skala), translate: `${geser}px 0` }}
      />
    </AbsoluteFill>
  );
};

const Gradasi: React.FC<{ atas?: boolean }> = ({ atas }) => (
  <AbsoluteFill
    style={{
      background: atas
        ? "linear-gradient(180deg, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0) 45%)"
        : "linear-gradient(0deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0) 50%)",
    }}
  />
);

const useMasuk = (delay = 0) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping: 200 } });
};

const SceneHook: React.FC<{ foto: string; hook: string; namaVilla: string; lokasi: string }> = ({
  foto,
  hook,
  namaVilla,
  lokasi,
}) => {
  const masuk = useMasuk(4);
  const masuk2 = useMasuk(14);
  return (
    <AbsoluteFill>
      <FotoBergerak foto={foto} arah={1} durasi={HOOK} />
      <Gradasi atas />
      <Gradasi />
      <AbsoluteFill style={{ padding: "180px 80px", justifyContent: "flex-start" }}>
        <div
          style={{
            fontFamily,
            fontWeight: 800,
            fontSize: 92,
            lineHeight: 1.1,
            color: "#fff",
            textShadow: "0 6px 24px rgba(0,0,0,0.5)",
            opacity: masuk,
            translate: `0 ${(1 - masuk) * 60}px`,
          }}
        >
          {hook}
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ padding: "0 80px 220px", justifyContent: "flex-end" }}>
        <div style={{ opacity: masuk2, translate: `0 ${(1 - masuk2) * 40}px` }}>
          <div style={{ fontFamily, fontWeight: 800, fontSize: 84, color: "#fff" }}>{namaVilla}</div>
          <div style={{ fontFamily, fontWeight: 600, fontSize: 48, color: KREM }}>📍 {lokasi}</div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const SceneFoto: React.FC<{ foto: string; label: string; arah: number }> = ({ foto, label, arah }) => {
  const masuk = useMasuk(6);
  return (
    <AbsoluteFill>
      <FotoBergerak foto={foto} arah={arah} durasi={PER_FOTO} />
      {label ? (
        <>
          <Gradasi />
          <AbsoluteFill style={{ padding: "0 80px 260px", justifyContent: "flex-end", alignItems: "flex-start" }}>
            <div
              style={{
                fontFamily,
                fontWeight: 800,
                fontSize: 64,
                color: "#fff",
                backgroundColor: HIJAU,
                padding: "20px 36px",
                borderRadius: 24,
                opacity: masuk,
                translate: `${(1 - masuk) * -80}px 0`,
              }}
            >
              ✓ {label}
            </div>
          </AbsoluteFill>
        </>
      ) : null}
    </AbsoluteFill>
  );
};

const Baris: React.FC<{ judul: string; nilai: string; delay: number }> = ({ judul, nilai, delay }) => {
  const m = useMasuk(delay);
  return (
    <div style={{ opacity: m, translate: `0 ${(1 - m) * 40}px`, marginBottom: 48 }}>
      <div style={{ fontFamily, fontWeight: 600, fontSize: 46, color: HIJAU }}>{judul}</div>
      <div style={{ fontFamily, fontWeight: 800, fontSize: 96, color: "#1b1b1b" }}>{nilai}</div>
    </div>
  );
};

const SceneHarga: React.FC<{ foto: string; p: PromoVillaProps }> = ({ foto, p }) => (
  <AbsoluteFill>
    <FotoBergerak foto={foto} arah={-1} durasi={HARGA} />
    <AbsoluteFill style={{ backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", padding: 80 }}>
      <div style={{ backgroundColor: KREM, borderRadius: 48, padding: "72px 64px" }}>
        <div style={{ fontFamily, fontWeight: 800, fontSize: 64, color: "#1b1b1b", marginBottom: 40 }}>
          {p.namaVilla}
        </div>
        {p.hargaWeekday ? <Baris judul="Weekday / malam" nilai={p.hargaWeekday} delay={6} /> : null}
        {p.hargaWeekend ? <Baris judul="Weekend / malam" nilai={p.hargaWeekend} delay={14} /> : null}
        {p.kapasitas ? (
          <div style={{ fontFamily, fontWeight: 600, fontSize: 48, color: "#444" }}>👥 {p.kapasitas}</div>
        ) : null}
      </div>
    </AbsoluteFill>
  </AbsoluteFill>
);

const SceneCta: React.FC<{ p: PromoVillaProps }> = ({ p }) => {
  const m = useMasuk(4);
  const frame = useCurrentFrame();
  const denyut = 1 + 0.04 * Math.sin(frame / 5);
  return (
    <AbsoluteFill style={{ backgroundColor: HIJAU, justifyContent: "center", alignItems: "center", padding: 80 }}>
      <div style={{ opacity: m, textAlign: "center" }}>
        <div style={{ fontFamily, fontWeight: 800, fontSize: 96, color: "#fff", lineHeight: 1.1 }}>
          Booking sekarang!
        </div>
        <div
          style={{
            fontFamily,
            fontWeight: 800,
            fontSize: 64,
            color: HIJAU,
            backgroundColor: KREM,
            borderRadius: 999,
            padding: "28px 56px",
            marginTop: 64,
            scale: String(denyut),
          }}
        >
          {p.kontak}
        </div>
        <div style={{ fontFamily, fontWeight: 600, fontSize: 52, color: KREM, marginTop: 56 }}>{p.akun}</div>
      </div>
    </AbsoluteFill>
  );
};

export const PromoVilla: React.FC<PromoVillaProps> = (p) => {
  const foto = p.foto.length ? p.foto : [""];
  const sisa = foto.slice(1);
  const transisi = () => (
    <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: TRANSISI })} />
  );
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <TransitionSeries>
        <TransitionSeries.Sequence name="Hook" durationInFrames={HOOK}>
          <SceneHook foto={foto[0]} hook={p.hook} namaVilla={p.namaVilla} lokasi={p.lokasi} />
        </TransitionSeries.Sequence>
        {sisa.flatMap((f, i) => [
          <TransitionSeries.Transition
            key={`t${i}`}
            presentation={fade()}
            timing={linearTiming({ durationInFrames: TRANSISI })}
          />,
          <TransitionSeries.Sequence key={`f${i}`} name={`Foto ${i + 2}`} durationInFrames={PER_FOTO}>
            <SceneFoto foto={f} label={p.fasilitas[i] ?? ""} arah={i % 2 ? 1 : -1} />
          </TransitionSeries.Sequence>,
        ])}
        {transisi()}
        <TransitionSeries.Sequence name="Harga" durationInFrames={HARGA}>
          <SceneHarga foto={foto[0]} p={p} />
        </TransitionSeries.Sequence>
        {transisi()}
        <TransitionSeries.Sequence name="CTA" durationInFrames={CTA}>
          <SceneCta p={p} />
        </TransitionSeries.Sequence>
      </TransitionSeries>
      {p.musik ? <Audio src={src(p.musik)} volume={0.35} /> : null}
    </AbsoluteFill>
  );
};
