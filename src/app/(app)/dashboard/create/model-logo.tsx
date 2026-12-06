import type { ModelFamily } from "@/lib/model-rules";
import { LOGO_PATHS } from "./model-logo-paths";

// Logo d'un modèle à la place de sa lettre : celui de son fabricant (ou de
// sa marque quand elle a le sien : Qwen, Hailuo), et l'alien d'Owarde pour
// nos propres outils. En une couleur : la couleur du texte autour.

function logoKey(f: Pick<ModelFamily, "family" | "maker">) {
  const id = f.family;
  if (f.maker === "Owarde") return "owarde";
  if (id.includes("qwen")) return "qwen";
  if (id.includes("hailuo") || id.startsWith("minimax/h")) return "hailuo";
  if (id.startsWith("kling")) return "kling";
  if (id.startsWith("bytedance")) return "bytedance";
  if (id.startsWith("alibaba") || id.startsWith("wan/") || id === "z-image") return "alibaba";
  if (id.startsWith("xai")) return "xai";
  const maker = (f.maker ?? "").toLowerCase();
  return maker in LOGO_PATHS ? maker : null;
}

export function ModelLogo({
  family,
  size = 20,
  className,
}: {
  family: Pick<ModelFamily, "family" | "maker" | "name">;
  size?: number;
  className?: string;
}) {
  const key = logoKey(family);
  if (key === "owarde")
    return (
      <svg viewBox="20 15 60 71" width={size} height={size} className={className} aria-hidden>
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M50 18 C67 18 77 30 77 44 C77 58 63 72 54 80 Q50 83 46 80 C37 72 23 58 23 44 C23 30 33 18 50 18 Z M31.21 45.5 a9 5.5 30 1 0 15.59 9 a9 5.5 30 1 0 -15.59 -9 Z M53.21 54.5 a9 5.5 -30 1 0 15.59 -9 a9 5.5 -30 1 0 -15.59 9 Z"
        />
      </svg>
    );
  const logo = key ? LOGO_PATHS[key] : null;
  if (!logo)
    return (
      <span className={className} style={{ fontSize: size * 0.7, fontWeight: 700, lineHeight: 1 }} aria-hidden>
        {(family.maker ?? family.name)[0]}
      </span>
    );
  return (
    <svg
      viewBox={logo.viewBox}
      width={size}
      height={size}
      fill="currentColor"
      fillRule="evenodd"
      className={className}
      aria-hidden
      // Tracés constants du fichier généré, jamais une saisie.
      dangerouslySetInnerHTML={{ __html: logo.svg }}
    />
  );
}
