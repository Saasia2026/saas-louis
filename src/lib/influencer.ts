// Influenceurs IA, partagé client/serveur : le prix et le texte envoyé au
// générateur d'images (Seedream chez fal).
import presets from "./influencer-presets.json";

// Famille d'un exemple prêt (voir influencer-presets.json).
export type InfluencerKind = "natural" | "bold" | "extreme" | "animal" | "creature" | "senior";

// Seedream 5.5 : 0,03 $ l'image en 1200 × 1600 (≈ 1,25 crédit) ; Seedream
// 5.0 Pro Edit, à partir d'une photo : 0,0675 $ (≈ 2,8 crédits), au coût
// par crédit du barème (0,0243 $, voir generation.ts).
export const INFLUENCER_CREDITS = 2;
export const INFLUENCER_PHOTO_CREDITS = 3;
// Description libre du personnage. Facultative avec une photo de départ.
export const INFLUENCER_PROMPT_MIN = 3;
export const INFLUENCER_PROMPT_MAX = 600;

export function influencerCredits(fromPhoto: boolean) {
  return fromPhoto ? INFLUENCER_PHOTO_CREDITS : INFLUENCER_CREDITS;
}

// Ce qu'il faut pour lancer : une description, ou une photo de départ.
export function canCreateInfluencer(prompt: string, fromPhoto: boolean) {
  return fromPhoto || prompt.trim().length >= INFLUENCER_PROMPT_MIN;
}

// Cadrage commun : un seul personnage, de face, sur fond uni. C'est aussi
// l'image que le studio met ensuite dans les vidéos.
const FRAMING =
  "Vertical photo of one single character, waist-up, facing the camera and looking into the lens, centered, plain soft light grey studio background, soft even light, photorealistic, sharp details, no text, no watermark, no logo.";

// Exemples prêts (style mode avant-garde, fond blanc) : un personnage décrit
// en entier, en buste ou en pied. Images dans public/influencers/examples.
export type InfluencerPreset = (typeof INFLUENCER_PRESETS)[number];
export const INFLUENCER_PRESETS = presets as {
  id: string;
  kind: InfluencerKind;
  framing: "bust" | "full";
  prompt: string;
}[];

export function findPreset(id: unknown) {
  return INFLUENCER_PRESETS.find((p) => p.id === id);
}

export function presetImage(id: string) {
  return `/influencers/examples/${id}.webp`;
}

const EDITORIAL =
  "High-fashion editorial studio photo, seamless pure white background, soft diffused light, surreal exaggerated proportions, photorealistic, sharp details, no text, no logo, no watermark.";
const EDITORIAL_FRAMING = {
  bust: "Vertical photo of this one single character, head and upper body, centered, facing the camera.",
  full: "Vertical photo of this one single character, full body from head to shoes, centered, facing the camera.",
};

// Texte envoyé au générateur : la description du créateur telle qu'il l'a
// écrite (dans sa langue), puis le cadrage. `preset` : l'exemple dont il est
// parti, qui garde son cadrage et son fond blanc.
export function influencerPrompt(input: { prompt: string; fromPhoto: boolean; preset?: InfluencerPreset }) {
  const text = input.prompt.trim().slice(0, INFLUENCER_PROMPT_MAX);
  const description = text && !/[.!?…]$/.test(text) ? `${text}.` : text;
  return [
    input.fromPhoto
      ? `Use the person or character in the reference image as the base: keep their face, features and identity clearly recognizable${description ? ", and turn them into this influencer:" : "."}`
      : "",
    description,
    input.preset ? `${EDITORIAL_FRAMING[input.preset.framing]} ${EDITORIAL}` : FRAMING,
  ]
    .filter(Boolean)
    .join(" ");
}
