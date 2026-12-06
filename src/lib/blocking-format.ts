// Format d'une maquette 3D (formes, attitudes, places de début et de fin,
// caméra), sans three.js : la page Maquette 3D le lit et l'écrit, le
// connecteur Claude / ChatGPT le fabrique et l'envoie par un lien.

export type Kind = "person" | "box" | "sphere" | "cylinder" | "wall";
export type Pose = "stand" | "walk" | "run" | "armsUp" | "sit";
export type Ratio = "16:9" | "9:16" | "1:1";
export type V3 = [number, number, number];
export type Place = { p: V3; r: V3; s: V3 };
export type Item = { id: string; kind: Kind; color: string; pose: Pose; a: Place; b: Place | null };
export type CamPlace = { pos: V3; target: V3 };
export type Blocking = {
  v: 1;
  items: Item[];
  cam: { a: CamPlace; b: CamPlace | null };
  ratio: Ratio;
  seconds: number;
};

export const KINDS: Kind[] = ["person", "box", "sphere", "cylinder", "wall"];
export const POSES: Pose[] = ["stand", "walk", "run", "armsUp", "sit"];
export const RATIOS: Ratio[] = ["16:9", "9:16", "1:1"];
// Teintes de la maquette : du gris pour le décor, quelques couleurs pour
// désigner une personne ou un objet dans la consigne.
export const COLORS = ["#b9bcc1", "#6f7379", "#d65a5a", "#4f7fd6", "#4fae72", "#e0b341"];
export const MIN_SECONDS = 3;
export const MAX_SECONDS = 10;
export const MAX_ITEMS = 30;

export function newId() {
  return Math.random().toString(36).slice(2, 10);
}

export function place(p: V3 = [0, 0, 0]): Place {
  return { p, r: [0, 0, 0], s: [1, 1, 1] };
}

export function defaultBlocking(): Blocking {
  return {
    v: 1,
    items: [
      { id: newId(), kind: "person", color: COLORS[3], pose: "stand", a: place([0, 0, 0]), b: null },
      { id: newId(), kind: "box", color: COLORS[0], pose: "stand", a: place([1.6, 0, -1.2]), b: null },
    ],
    cam: { a: { pos: [0, 1.6, 6], target: [0, 1, 0] }, b: null },
    ratio: "16:9",
    seconds: 5,
  };
}

function isV3(v: unknown): v is V3 {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
}
function isPlace(v: unknown): v is Place {
  const o = v as Place;
  return Boolean(o) && isV3(o.p) && isV3(o.r) && isV3(o.s);
}
function isCam(v: unknown): v is CamPlace {
  const o = v as CamPlace;
  return Boolean(o) && isV3(o.pos) && isV3(o.target);
}

// Maquette lue d'une source extérieure (navigateur, lien) ; null si abîmée.
export function parseBlocking(value: unknown): Blocking | null {
  const raw = value as Blocking | null;
  if (
    raw?.v === 1 &&
    Array.isArray(raw.items) &&
    raw.items.length <= MAX_ITEMS &&
    raw.items.every(
      (i) => typeof i?.id === "string" && KINDS.includes(i.kind) && isPlace(i.a) && (i.b === null || isPlace(i.b)),
    ) &&
    isCam(raw.cam?.a) &&
    (raw.cam.b === null || isCam(raw.cam.b)) &&
    RATIOS.includes(raw.ratio)
  ) {
    return {
      v: 1,
      items: raw.items.map((i) => ({
        id: i.id,
        kind: i.kind,
        color: COLORS.includes(i.color) ? i.color : COLORS[0],
        pose: POSES.includes(i.pose) ? i.pose : "stand",
        a: i.a,
        b: i.b,
      })),
      cam: { a: raw.cam.a, b: raw.cam.b },
      ratio: raw.ratio,
      seconds: Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(raw.seconds) || 5)),
    };
  }
  return null;
}

// Maquette dans un lien (?scene=…) : JSON en base64url, que des caractères
// ASCII.
export function encodeBlocking(b: Blocking) {
  return btoa(JSON.stringify(b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeBlocking(text: string): Blocking | null {
  try {
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
    return parseBlocking(JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4))));
  } catch {
    return null;
  }
}
