// Editing Room : outils, modèles et règles de la timeline, partagés entre le
// navigateur (aperçu, prix) et le serveur (lancement, export). Sans le
// catalogue lui-même : importable côté navigateur.

export type RoomToolId = "swap" | "scene" | "motion" | "extend";

// Une modification posée sur la timeline. `start`/`end` : le passage du clip
// qu'elle remplace (secondes). Prolonger : le passage envoyé au modèle (la
// fin du clip) et `seconds`, la durée ajoutée demandée.
export type RoomEdit = {
  id: string;
  creationId: string;
  tool: RoomToolId;
  start: number;
  end: number;
  visible: boolean;
  seconds?: number;
};

export type RoomTool = {
  id: RoomToolId;
  // Remplace un passage, ou ajoute une suite à la fin du clip.
  kind: "replace" | "extend";
  models: string[];
  // Photo de référence : exigée, facultative, ou sans objet.
  image: "required" | "optional" | "none";
  prompt: "required" | "optional";
};

const EDIT_MODELS = [
  "bytedance/seedance-2.5/video-edit",
  "kling-video/o3/video-edit",
  "kling-video/omni/video-edit",
];

export const ROOM_TOOLS: RoomTool[] = [
  { id: "swap", kind: "replace", models: EDIT_MODELS, image: "required", prompt: "optional" },
  { id: "scene", kind: "replace", models: EDIT_MODELS, image: "optional", prompt: "required" },
  {
    id: "motion",
    kind: "replace",
    models: [
      "kling-video/v3/motion-control/std",
      "kling-video/v3/motion-control/pro",
      "kling-video/motion-control/std",
      "kling-video/motion-control/pro",
    ],
    image: "required",
    prompt: "optional",
  },
  { id: "extend", kind: "extend", models: ["bytedance/seedance-2.5/video-extend"], image: "optional", prompt: "optional" },
];

export function roomTool(id: unknown) {
  return ROOM_TOOLS.find((t) => t.id === id);
}

// Durée de vidéo source acceptée par le dépôt.
export const ROOM_MAX_SECONDS = 180;
export const ROOM_MIN_SECONDS = 2;
// Prolonger : le modèle lit au plus les 10 dernières secondes du clip.
export const EXTEND_INPUT_SECONDS = 10;

// Images de la bande d'aperçu de la timeline : une toutes les ~2 s.
export function stripTiles(seconds: number) {
  return Math.min(90, Math.max(8, Math.ceil(seconds / 2)));
}

// Durée du passage qu'un modèle sait lire (secondes).
export function segmentLimits(modelId: string): { min: number; max: number } {
  if (modelId.includes("motion-control")) return { min: 3, max: 30 };
  if (modelId.startsWith("kling-video/")) return { min: 3, max: 10 };
  return { min: 2, max: 15 };
}

// Passage envoyé pour prolonger : la fin du clip.
export function extendInput(seconds: number) {
  const start = Math.max(0, seconds - EXTEND_INPUT_SECONDS);
  return { start, end: seconds };
}

export type Piece =
  | { from: number; to: number; src: "source" }
  | { from: number; to: number; src: "edit"; editId: string; offset: number };

// Montage final du clip : les passages d'origine, et par-dessus les
// modifications visibles dans l'ordre où elles ont été posées (la dernière
// l'emporte là où elles se chevauchent). `offset` : où la pièce commence dans
// le rendu de la modification.
export function replacePieces(seconds: number, edits: Pick<RoomEdit, "id" | "start" | "end">[]): Piece[] {
  let pieces: Piece[] = [{ from: 0, to: seconds, src: "source" }];
  for (const e of edits) {
    const a = Math.max(0, e.start);
    const b = Math.min(seconds, e.end);
    if (b - a < 0.05) continue;
    const next: Piece[] = [];
    for (const p of pieces) {
      if (p.to <= a || p.from >= b) {
        next.push(p);
        continue;
      }
      if (p.from < a) next.push({ ...p, to: a });
      if (p.to > b) {
        const cut = b - p.from;
        next.push(p.src === "edit" ? { ...p, from: b, offset: p.offset + cut } : { ...p, from: b });
      }
    }
    next.push({ from: a, to: b, src: "edit", editId: e.id, offset: 0 });
    pieces = next.sort((x, y) => x.from - y.from);
  }
  return pieces.filter((p) => p.to - p.from >= 0.02);
}

// Rendu d'une prolongation : certains modèles rendent le passage reçu suivi
// de la suite, d'autres la suite seule. Début et durée de la partie nouvelle.
export function extensionPart(outputSeconds: number, edit: Pick<RoomEdit, "start" | "end" | "seconds">) {
  const asked = edit.seconds ?? 5;
  const input = edit.end - edit.start;
  if (outputSeconds >= input + asked - 1) {
    const offset = Math.max(0, outputSeconds - asked);
    return { offset, length: outputSeconds - offset };
  }
  return { offset: 0, length: outputSeconds };
}

export function formatTime(t: number) {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}
