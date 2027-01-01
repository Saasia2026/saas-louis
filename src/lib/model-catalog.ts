// Catalogue des modèles de l'API (image et vidéo), côté serveur : réglages
// de chaque modèle et barème. Construit par scripts/build-model-catalog.mjs
// à partir du relevé de l'API ; ne pas éditer model-catalog.json à la main.
import "server-only";
import raw from "./model-catalog.json";
import type { SubscriptionPlan } from "./credit-packs";
import { planAllows } from "./plan-access";
import { startingCredits, type CatalogModel, type CreatePage, type ModelFamily, type ModelVariant } from "./model-rules";

export * from "./model-rules";

// Familles relevées mais fermées sur l'API (« contact sales ») : ni dans les
// menus, ni lançables. MAGI-2 : à rouvrir quand l'API l'ouvre au compte.
const HIDDEN = new Set(["sand/magi-2"]);

export const MODEL_CATALOG = (raw as unknown as CatalogModel[]).filter((m) => !HIDDEN.has(m.family));

const BY_ID = new Map(MODEL_CATALOG.map((m) => [m.id, m]));

export function findModel(id: unknown): CatalogModel | undefined {
  return typeof id === "string" ? BY_ID.get(id) : undefined;
}

export function modelsForPage(page: CreatePage) {
  return MODEL_CATALOG.filter((m) => m.page === page);
}

// Familles d'une page dans l'ordre d'affichage : les plus récentes et les
// plus demandées d'abord, le reste par nom.
const FEATURED = [
  "alibaba/happy-wan",
  "alibaba/happy-wan-prime",
  "bytedance/seedance-2.6",
  "bytedance/seedance-2.6/flash",
  "bytedance/seedance-2.5",
  "sand/magi-2",
  "kling-video/v4.5-preview",
  "meta/muse-video-2.0",
  "kling-video/v4.0",
  "kling-video/v4.0-flash",
  "alibaba/wan-3.0-prime",
  "meta/muse-image-2.0",
  "bytedance/seedream/v5.0/pro",
  "kling-image/v4.0",
  "higgsfield-ai/soul/v2",
  "xai/grok-imagine-image-2.0",
  "kling-video/o3",
  "kling-video/v3/motion-control/pro",
];

// Modèles conseillés : en tête, avec la mention « Conseillé ».
const RECOMMENDED = new Set(["alibaba/happy-wan", "alibaba/happy-wan-prime"]);

export function familiesForPage(page: CreatePage): ModelFamily[] {
  const map = new Map<string, ModelFamily>();
  for (const m of modelsForPage(page)) {
    const f = map.get(m.family) ?? { family: m.family, name: m.name, maker: m.maker, variants: [] };
    f.variants.push(m);
    map.set(m.family, f);
  }
  const order = (f: ModelFamily) => {
    const i = FEATURED.indexOf(f.family);
    return i < 0 ? FEATURED.length : i;
  };
  const variantOrder: ModelVariant[] = ["text", "image", "reference", "frames", "edit", "extend", "remake", "motion", "cinema", "ads"];
  for (const f of map.values()) {
    f.featured = FEATURED.includes(f.family);
    f.recommended = RECOMMENDED.has(f.family);
  }
  for (const f of map.values()) f.variants.sort((a, b) => variantOrder.indexOf(a.variant) - variantOrder.indexOf(b.variant));
  return [...map.values()].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}


// Familles vidéo du catalogue (pages Vidéo, Modifier une vidéo et Cinema
// Studio) que l'abonnement ne comprend pas (voir plan-access.ts), pour la
// carte de l'offre.
export function catalogExcludedCount(plan: SubscriptionPlan) {
  const seen = new Set<string>();
  let n = 0;
  for (const page of ["video", "video-edit", "cinema"] as const) {
    for (const f of familiesForPage(page)) {
      if (seen.has(f.family)) continue;
      seen.add(f.family);
      if (!planAllows(plan, Math.min(...f.variants.map((v) => startingCredits(v))))) n++;
    }
  }
  return n;
}
