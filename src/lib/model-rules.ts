// Règles du catalogue (types, réglages, prix), sans le catalogue lui-même :
// importables côté navigateur. Le catalogue est dans model-catalog.ts.
export type CreatePage = "image" | "video" | "video-edit" | "cinema";
export type ModelVariant =
  | "text"
  | "edit"
  | "image"
  | "reference"
  | "frames"
  | "extend"
  | "remake"
  | "motion"
  | "cinema"
  | "ads";
export type MediaKind = "image" | "video" | "audio";

export type ModelField =
  | { key: string; kind: "prompt" | "text"; required?: boolean; max?: number }
  | { key: string; kind: "media"; media: MediaKind; max: number; required?: boolean }
  | { key: string; kind: "enum"; options: string[]; default?: string; numeric?: boolean; required?: boolean }
  | { key: string; kind: "int"; min: number; max: number; default?: number; required?: boolean }
  | { key: string; kind: "bool"; default: boolean; required?: boolean };

export type ModelFamily = {
  family: string;
  name: string;
  maker: string | null;
  variants: CatalogModel[];
  featured?: boolean;
  // Mis en tête du menu avec la mention « Conseillé ».
  recommended?: boolean;
};

// a : prix par seconde de sortie (ou par image) ; i : prix par seconde de
// vidéo fournie, pour les modèles qui la facturent aussi (HappyWan).
export type ModelPrice = { a: number | string; u: "s" | "img"; i?: number; c?: Record<string, string> };

export type CatalogModel = {
  id: string;
  family: string;
  name: string;
  maker: string | null;
  output: "image" | "video";
  variant: ModelVariant;
  page: CreatePage;
  fields: ModelField[];
  prices: ModelPrice[];
};

// Réglages : valeurs choisies par le créateur, tout en texte (comme les
// options du barème) ; les entiers et booléens sont convertis à l'envoi.
export type ModelParams = Record<string, string>;

export function defaultParams(model: CatalogModel): ModelParams {
  const params: ModelParams = {};
  for (const f of model.fields) {
    if (f.kind === "enum") {
      // Cinema Studio : un choix sans valeur par défaut reste sur « Auto »
      // (non envoyé), comme dans l'outil de référence.
      if (model.variant === "cinema" && f.default === undefined) continue;
      // Durée : 5 s si proposée, sinon la plus courte ; qualité : 720p si
      // proposée ; le reste : la valeur par défaut de l'API.
      if (f.key === "duration") params[f.key] = f.options.includes("5") ? "5" : f.options[0];
      else if (f.key === "resolution" && f.options.includes("720p")) params[f.key] = "720p";
      else params[f.key] = f.default ?? f.options[0];
    } else if (f.kind === "int") {
      params[f.key] = String(f.key === "duration" ? Math.max(f.min, Math.min(5, f.max)) : (f.default ?? f.min));
    } else if (f.kind === "bool") {
      params[f.key] = String(f.default);
    }
  }
  return params;
}

// Valeurs reçues du navigateur ramenées à ce que le modèle accepte : les
// champs inconnus tombent, les choix hors liste prennent la valeur par
// défaut, les entiers restent dans leurs bornes.
export function cleanParams(model: CatalogModel, input: unknown): ModelParams {
  const given = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const out = defaultParams(model);
  for (const f of model.fields) {
    const v = given[f.key];
    if (v === undefined || v === null) continue;
    const s = String(v);
    if (f.kind === "enum" && f.options.includes(s)) out[f.key] = s;
    else if (f.kind === "int") {
      const n = Math.round(Number(s));
      if (Number.isFinite(n)) out[f.key] = String(Math.min(f.max, Math.max(f.min, n)));
    } else if (f.kind === "bool") out[f.key] = s === "true" ? "true" : "false";
    else if (f.kind === "prompt" || f.kind === "text") {
      const text = s.trim().slice(0, promptMax(f));
      if (text) out[f.key] = text;
    }
  }
  return out;
}

// Longueur maximale d'une consigne : celle de l'API quand elle la donne
// (HappyWan accepte 25 000 caractères), sinon 5 000.
export function promptMax(field: { kind: "prompt" | "text"; max?: number }) {
  if (field.kind === "text") return 300;
  return field.max ?? 5000;
}

// Le modèle facture-t-il les secondes de vidéo fournie ?
export function billsInputVideo(model: CatalogModel) {
  return model.prices.some((p) => p.i !== undefined);
}

// Crédits par dollar de coût : ~20 % net après Stripe et URSSAF (le rapport
// de l'ancien B-Effect 2.0, 9 crédits la seconde pour 0,1471 $ en 720p). Les
// deux modes du remplacement ont depuis leur propre barème, plus bas (voir
// GENJUTSU_RATES) ; le catalogue garde celui-ci.
export const CREDITS_PER_USD = 61;

// Ce qui est facturé : des secondes de sortie (ou de clip lu, quand le
// modèle n'a pas de durée), ou des images.
export function billedUnits(
  model: CatalogModel,
  params: ModelParams,
  ctx: { inputSeconds?: number; hasVideoInput?: boolean } = {},
) {
  const unit = model.prices[0]?.u ?? "s";
  if (unit === "img") {
    return Number(params.series_amount ?? params.batch_size ?? 1) || 1;
  }
  if (params.duration) return Math.ceil(Number(params.duration));
  // Sans durée (modifier un clip, copier un mouvement) : la durée du clip.
  if (ctx.inputSeconds) return Math.ceil(ctx.inputSeconds);
  return 5;
}

// Ligne du barème qui correspond aux réglages : on garde les lignes dont
// chaque réglage connu concorde, en relâchant un critère s'il n'en reste
// aucune, puis on prend la plus chère des restantes (jamais de rendu vendu
// sous son coût).
export function unitPrice(model: CatalogModel, params: ModelParams, ctx: { hasVideoInput?: boolean } = {}) {
  return Number(priceRow(model, params, ctx).a);
}

function priceRow(model: CatalogModel, params: ModelParams, ctx: { hasVideoInput?: boolean } = {}): ModelPrice {
  const want: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) want[k] = v.toLowerCase();
  if (want.generate_audio) want.generate_audio = want.generate_audio === "true" ? "true" : "false";
  want.has_video_input = ctx.hasVideoInput ? "true" : "false";
  let rows = model.prices;
  for (const key of ["resolution", "mode", "quality", "sound", "dynamic_range", "generate_audio", "has_video_input"]) {
    if (!want[key]) continue;
    const kept = rows.filter((r) => r.c?.[key] === undefined || r.c[key].toLowerCase() === want[key]);
    if (kept.length) rows = kept;
  }
  return rows.reduce((best, r) => (Number(r.a) > Number(best.a) ? r : best), rows[0]);
}

export function modelCredits(
  model: CatalogModel,
  params: ModelParams,
  ctx: { inputSeconds?: number; hasVideoInput?: boolean } = {},
) {
  const row = priceRow(model, params, ctx);
  let usd = Number(row.a) * billedUnits(model, params, ctx);
  // Vidéos fournies facturées en plus de la sortie (clip modifié ou
  // prolongé, vidéos de référence).
  if (row.i !== undefined && ctx.inputSeconds) usd += row.i * Math.ceil(ctx.inputSeconds);
  return Math.max(1, Math.ceil(usd * CREDITS_PER_USD));
}

// Modèles dont le 480p est un brouillon : une fois prêt, il peut être fini en
// 1080p (même scène, même durée), facturé en plus au prix du 1080p.
const FINALIZERS: Record<string, string> = {
  "kling-video/v4.5-preview": "kling-video/v4.5-preview/finalize-draft",
};

// Modèle de l'API qui finit ce brouillon, si ces réglages en font un.
export function draftFinalizer(model: CatalogModel, params: ModelParams): string | undefined {
  return params.resolution === "480p" ? FINALIZERS[model.family] : undefined;
}

// Réglages du rendu fini : ceux du brouillon, en 1080p.
export function finalParams(params: ModelParams): ModelParams {
  return { ...params, resolution: "1080p" };
}

// Prix d'appel d'un modèle, réglages par défaut (5 s ou une image).
export function startingCredits(model: CatalogModel) {
  return modelCredits(model, defaultParams(model));
}

// Clips fournis : durée minimale de chacun et durée totale acceptées par
// l'API, pour les modèles qui en refusent d'autres (vérifié avant le débit).
const CLIP_LIMITS: Record<string, { min: number; total: number }> = {
  "meta/muse-video-2.0": { min: 4, total: 30 },
};

export function limitsClips(model: CatalogModel) {
  return model.family in CLIP_LIMITS;
}

export function clipProblem(model: CatalogModel, seconds: number[]): "too_short" | "too_long" | null {
  const limits = CLIP_LIMITS[model.family];
  if (!limits || !seconds.length) return null;
  if (seconds.some((s) => s < limits.min - 0.05)) return "too_short";
  return seconds.reduce((a, b) => a + b, 0) > limits.total + 0.5 ? "too_long" : null;
}

// Références de Muse Video et Seedance 2.6 : aucun champ n'est obligatoire à
// lui seul, mais l'API veut au moins une image, une vidéo ou un son.
const ANY_MEDIA = new Set(["meta/muse-video-2.0", "bytedance/seedance-2.6", "bytedance/seedance-2.6/flash"]);

export function needsAnyMedia(model: CatalogModel) {
  return ANY_MEDIA.has(model.family) && model.variant === "reference";
}

// Les champs qui attendent un clip (pour mesurer sa durée côté serveur).
export function videoFields(model: CatalogModel) {
  return model.fields.filter((f) => f.kind === "media" && f.media === "video");
}
