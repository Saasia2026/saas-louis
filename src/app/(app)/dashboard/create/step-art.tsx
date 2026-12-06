import type { CreatePage } from "@/lib/model-rules";
import a from "./step-art.module.css";

// Illustrations dessinées de « Comment ça marche » : une maquette simple de
// l'écran à chaque étape (choisir le modèle, écrire et déposer, générer),
// à la place de photos d'exemple sans rapport. Une seule touche de rose par
// dessin, comme les boutons du site.

export function StepArt({ step, page }: { step: number; page: CreatePage }) {
  const video = page !== "image";
  return (
    <svg viewBox="0 0 400 300" className={a.art} aria-hidden>
      {step === 0 && <PickModel />}
      {step === 1 && <Describe page={page} />}
      {step === 2 && <Generate video={video} />}
    </svg>
  );
}

// 1 · Liste des modèles, l'un d'eux choisi.
function PickModel() {
  const rows = [0, 1, 2, 3];
  return (
    <g>
      <rect x="90" y="40" width="220" height="220" rx="18" className={a.panel} />
      {rows.map((r) => {
        const y = 56 + r * 50;
        const on = r === 1;
        return (
          <g key={r}>
            {on && <rect x="100" y={y - 4} width="200" height="46" rx="12" className={a.rowOn} />}
            <rect x="110" y={y + 3} width="32" height="32" rx="8" className={on ? a.thumbOn : a.thumb} />
            <rect x="154" y={y + 8} width={on ? 84 : 70 - r * 6} height="8" rx="4" className={on ? a.lineStrong : a.line} />
            <rect x="154" y={y + 22} width={44} height="6" rx="3" className={a.lineFaint} />
            {on ? (
              <g>
                <circle cx="282" cy={y + 19} r="10" className={a.accent} />
                <path d={`M277 ${y + 19} l3.5 3.5 l6.5 -7`} className={a.tick} />
              </g>
            ) : (
              <rect x="262" y={y + 12} width="28" height="14" rx="7" className={a.pill} />
            )}
          </g>
        );
      })}
    </g>
  );
}

// 2 · La demande écrite, et les fichiers qu'on y dépose.
function Describe({ page }: { page: CreatePage }) {
  const tiles: ("image" | "video" | "sound")[] =
    page === "image" ? ["image", "image"] : page === "video-edit" ? ["video", "image"] : ["image", "video", "sound"];
  const start = 200 - (tiles.length * 74 - 14) / 2;
  return (
    <g>
      {tiles.map((t, i) => {
        const x = start + i * 74;
        const tilt = (i - (tiles.length - 1) / 2) * 7;
        return (
          <g key={i} transform={`rotate(${tilt} ${x + 30} 98)`}>
            <rect x={x} y="68" width="60" height="60" rx="12" className={a.tile} />
            <TileIcon kind={t} x={x + 30} y={98} />
          </g>
        );
      })}
      <path d="M200 142 v18 m-6 -6 l6 6 l6 -6" className={a.arrow} />
      <rect x="60" y="174" width="280" height="84" rx="18" className={a.panel} />
      <rect x="80" y="196" width="190" height="8" rx="4" className={a.lineStrong} />
      <rect x="80" y="214" width="132" height="8" rx="4" className={a.line} />
      <rect x="216" y="211" width="3" height="14" rx="1.5" className={a.accent} />
      <rect x="80" y="234" width="18" height="12" rx="4" className={a.lineFaint} />
      <rect x="104" y="234" width="40" height="12" rx="6" className={a.lineFaint} />
    </g>
  );
}

function TileIcon({ kind, x, y }: { kind: "image" | "video" | "sound"; x: number; y: number }) {
  if (kind === "image")
    return (
      <g>
        <circle cx={x + 9} cy={y - 9} r="5" className={a.icon} />
        <path d={`M${x - 18} ${y + 16} l14 -16 l10 10 l6 -6 l10 12 z`} className={a.icon} />
      </g>
    );
  if (kind === "video") return <path d={`M${x - 7} ${y - 11} v22 l18 -11 z`} className={a.icon} />;
  return (
    <g>
      {[-14, -7, 0, 7, 14].map((dx, i) => {
        const h = [10, 20, 28, 16, 8][i];
        return <rect key={dx} x={x + dx - 2} y={y - h / 2} width="4" height={h} rx="2" className={a.icon} />;
      })}
    </g>
  );
}

// 3 · Le bouton Générer et le résultat qui arrive.
function Generate({ video }: { video: boolean }) {
  return (
    <g>
      <rect x="70" y="36" width="260" height="164" rx="18" className={a.panel} />
      <rect x="82" y="48" width="236" height="140" rx="10" className={a.screen} />
      <circle cx="270" cy="84" r="13" className={a.sun} />
      <path d="M82 170 l62 -58 l44 40 l30 -26 l100 70 v-6 a10 10 0 0 1 -10 10 h-216 a10 10 0 0 1 -10 -10 z" className={a.hill} />
      {video && (
        <g>
          <circle cx="200" cy="118" r="20" className={a.play} />
          <path d="M194 108 v20 l16 -10 z" className={a.playIcon} />
          <rect x="96" y="176" width="208" height="4" rx="2" className={a.lineFaint} />
          <rect x="96" y="176" width="92" height="4" rx="2" className={a.lineStrong} />
        </g>
      )}
      <rect x="130" y="220" width="140" height="42" rx="14" className={a.accent} />
      <path d="M160 241 l4 -9 l4 9 l9 4 l-9 4 l-4 9 l-4 -9 l-9 -4 z" className={a.onAccent} transform="translate(0 -4)" />
      <rect x="184" y="236" width="64" height="8" rx="4" className={a.onAccent} />
      <path d="M252 250 l0 26 l7 -6 l5 11 l5 -2 l-5 -11 l9 0 z" className={a.cursor} />
    </g>
  );
}
