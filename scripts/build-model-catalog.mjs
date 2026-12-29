// Construit src/lib/model-catalog.json à partir du relevé de l'API
// (liste des modèles, schémas d'entrée, barème public).
//   node scripts/build-model-catalog.mjs <dossier du relevé>
//   node scripts/build-model-catalog.mjs <dossier> --merge
// Avec --merge, les modèles du relevé s'ajoutent au catalogue existant (ou
// remplacent ceux de même slug) : utile pour un modèle sorti après le relevé
// complet.
// Le dossier contient catalog.json (sortie de research_notes/hf-harvest.mjs
// étendu à tous les modèles : slug, title, op, family, options, schema).
// Modèles écartés : le remplacement de personnage (déjà le studio), Soul ID
// (entraînement sans schéma), la finition des brouillons (Seedance, Kling 4.5) et
// l'influenceur IA de l'API (déjà une page à part).
import { readFile, writeFile } from "node:fs/promises";

const dir = process.argv[2];
const merge = process.argv.includes("--merge");
const raw = JSON.parse(await readFile(`${dir}/catalog.json`, "utf8"));

const SKIP = /^(higgsfield\/genjutsu|soul-id$|bytedance\/seedance-2\.5\/finalize-draft$|kling-video\/v4\.5-preview\/finalize-draft$|higgsfield\/ai-influencer$)/;

// Famille (slug sans la variante) → nom affiché. Jamais « Higgsfield » ni
// « Genjutsu » à l'écran.
const FAMILIES = {
  "alibaba/happy-horse": "Happy Horse 1.0",
  "alibaba/happy-wan": "HappyWan",
  "alibaba/happy-wan-prime": "HappyWan Prime",
  "alibaba/happy-horse/v1.1": "Happy Horse 1.1",
  "alibaba/qwen-image-3": "Qwen Image 3",
  "alibaba/wan-3.0-prime": "Wan 3.0 Prime",
  "alibaba/wan-3.0": "Wan 3.0",
  "bytedance/seedance-2.0": "Seedance 2.0",
  "bytedance/seedance-2.5": "Seedance 2.5",
  "bytedance/seedance-2.6": "Seedance 2.6",
  "bytedance/seedance-2.6/flash": "Seedance 2.6 Flash",
  "bytedance/seedream/v5.0/pro": "Seedream 5.0 Pro",
  "higgsfield-ai/soul": "Soul",
  "higgsfield-ai/soul/v2": "Soul 2",
  "higgsfield/ads-studio": "Ads Studio",
  "higgsfield/cinema-studio": "Cinema Studio 4.0",
  "ideogram": "Ideogram 4.0",
  "kling-image/v4.0": "Kling Image 4.0",
  "kling-image/v4.0/series": "Kling Image 4.0 Series",
  "kling-video/motion-control/pro": "Kling 2.6 Motion Pro",
  "kling-video/motion-control/std": "Kling 2.6 Motion",
  "kling-video/v3/motion-control/pro": "Kling 3.0 Motion Pro",
  "kling-video/v3/motion-control/std": "Kling 3.0 Motion",
  "kling-video/o3": "Kling O3",
  "kling-video/omni": "Kling Omni",
  "kling-video/v2.5-turbo/pro": "Kling 2.5 Turbo Pro",
  "kling-video/v2.5-turbo/standard": "Kling 2.5 Turbo",
  "kling-video/v2.6/pro": "Kling 2.6 Pro",
  "kling-video/v3.0-turbo": "Kling 3.0 Turbo",
  "kling-video/v3.0/4k": "Kling 3.0 4K",
  "kling-video/v3.0/pro": "Kling 3.0 Pro",
  "kling-video/v3.0/std": "Kling 3.0",
  "kling-video/v4.0-flash": "Kling 4.0 Flash",
  "kling-video/v4.0": "Kling 4.0",
  "kling-video/v4.5-preview": "Kling 4.5 Preview",
  "lightricks/ltx-2.5/fast": "LTX 2.5 Fast",
  "lightricks/ltx-2.5/pro": "LTX 2.5 Pro",
  "marketing-studio/image": "Marketing Image",
  "marketing-studio/image/flare": "Marketing Image Flare",
  "marketing-studio/image/sunburst": "Marketing Image Sunburst",
  "meta/muse-image-2.0": "Muse Image 2.0",
  "meta/muse-video-2.0": "Muse Video 2.0",
  "minimax/h3-highspeed": "MiniMax H3 Highspeed",
  "minimax/h3-lite": "MiniMax H3 Lite",
  "minimax/hailuo-2.3/standard": "Hailuo 2.3",
  "pixverse/v6": "PixVerse V6",
  "recraft/v4.1": "Recraft V4.1",
  "sand/magi-2": "MAGI-2",
  "recraft/v4.1/pro": "Recraft V4.1 Pro",
  "recraft/v4.1/utility": "Recraft V4.1 Utility",
  "recraft/v4.1/utility/pro": "Recraft V4.1 Utility Pro",
  "wan/v2.6": "Wan 2.6",
  "wan/v2.7": "Wan 2.7",
  "xai/grok-imagine-image-2.0": "Grok Imagine 2.0",
  "xai/grok-imagine-video/v1.5": "Grok Imagine Video 1.5",
  "z-image": "Z-Image Turbo",
};

// Slug → [famille, variante]. La variante dit ce que l'on donne au modèle.
function split(slug) {
  const special = {
    "higgsfield-ai/soul/standard": ["higgsfield-ai/soul", "text"],
    "higgsfield-ai/soul/v2/standard": ["higgsfield-ai/soul/v2", "text"],
    "higgsfield-ai/soul/v2/image-to-image": ["higgsfield-ai/soul/v2", "edit"],
    "higgsfield/ads-studio/v1.0": ["higgsfield/ads-studio", "ads"],
    "higgsfield/cinema-studio/4.0": ["higgsfield/cinema-studio", "cinema"],
    "ideogram/v4.0": ["ideogram", "text"],
    "kling-image/v4.0/edit/series": ["kling-image/v4.0/series", "edit"],
    "kling-image/v4.0/text-to-image/series": ["kling-image/v4.0/series", "text"],
    "marketing-studio/image": ["marketing-studio/image", "text"],
    "marketing-studio/image/flare": ["marketing-studio/image/flare", "text"],
    "marketing-studio/image/sunburst": ["marketing-studio/image/sunburst", "text"],
    "kling-video/motion-control/pro": ["kling-video/motion-control/pro", "motion"],
    "kling-video/motion-control/std": ["kling-video/motion-control/std", "motion"],
    "kling-video/v3/motion-control/pro": ["kling-video/v3/motion-control/pro", "motion"],
    "kling-video/v3/motion-control/std": ["kling-video/v3/motion-control/std", "motion"],
    "xai/grok-imagine-image-2.0": ["xai/grok-imagine-image-2.0", "text"],
    "xai/grok-imagine-video/v1.5/reference-to-video": ["xai/grok-imagine-video/v1.5", "reference"],
    "z-image/turbo": ["z-image", "text"],
  };
  if (special[slug]) return special[slug];
  const ltx = slug.match(/^lightricks\/ltx-2\.5\/(text|image)-to-video\/(fast|pro)$/);
  if (ltx) return [`lightricks/ltx-2.5/${ltx[2]}`, ltx[1] === "text" ? "text" : "image"];
  const recraft = slug.match(/^(recraft\/v4\.1(?:\/utility)?(?:\/pro)?)\/text-to-image$/);
  if (recraft) return [recraft[1], "text"];
  const parts = slug.split("/");
  const last = parts.pop();
  const variant = {
    "text-to-image": "text",
    edit: "edit",
    "text-to-video": "text",
    "image-to-video": "image",
    "reference-to-video": "reference",
    "image-reference": "reference",
    "first-last-frame": "frames",
    "video-edit": "edit",
    "video-extend": "extend",
    extend: "extend",
    "video-reference": "remake",
  }[last];
  if (!variant) throw new Error(`variante inconnue : ${slug}`);
  return [parts.join("/"), variant];
}

// Champs gardés et leur nature. Ceux qui ne figurent pas ici (graine,
// éléments, multi-plans, couleurs, réglages fins) gardent leur valeur par
// défaut côté API.
const MEDIA = {
  image_url: { media: "image", max: 1 },
  image_urls: { media: "image" },
  end_image_url: { media: "image", max: 1 },
  last_image_url: { media: "image", max: 1 },
  first_frame_url: { media: "image", max: 1 },
  last_frame_url: { media: "image", max: 1 },
  video_url: { media: "video", max: 1 },
  video_urls: { media: "video" },
  audio_url: { media: "audio", max: 1 },
  audio_urls: { media: "audio" },
};
const ENUMS = new Set([
  "resolution", "aspect_ratio", "duration", "quality", "mode", "sound", "dynamic_range",
  "keep_original_sound", "character_orientation", "batch_size", "camera_movement", "fps",
  "rendering_speed", "era", "genre", "light", "pacing", "camera_lens", "camera_model",
  "color_palette", "camera_aperture", "bitrate_mode", "output_format",
]);
// Consigne la plus longue gardée : au-delà (Muse Image accepte 600 000
// caractères), elle alourdirait chaque lecture de l'historique.
const PROMPT_CAP = 52000;
const BOOLS = new Set(["generate_audio", "multi_shots", "enhance_prompt", "prompt_extend", "prompt_optimizer"]);
const TEXTS = new Set(["negative_prompt", "niche", "language", "target_audience"]);
const INTS = new Set(["duration", "series_amount", "batch_size"]);

function fieldsOf(schema) {
  const props = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  const out = [];
  for (const [key, def] of Object.entries(props)) {
    const base = { key, required: required.has(key) || undefined };
    // Valeur imposée par l'API (mode, durée qui suit le clip) : rien à régler.
    if (def.const !== undefined) continue;
    if (key === "prompt") out.push({ ...base, kind: "prompt", max: def.maxLength && Math.min(def.maxLength, PROMPT_CAP) });
    else if (MEDIA[key]) {
      const max = MEDIA[key].max ?? def.maxItems ?? 10;
      out.push({ ...base, kind: "media", media: MEDIA[key].media, max });
    } else if (def.enum && (ENUMS.has(key) || key === "duration")) {
      out.push({ ...base, kind: "enum", options: def.enum.map(String), default: def.default !== undefined ? String(def.default) : undefined, numeric: typeof def.enum[0] === "number" || undefined });
    } else if (INTS.has(key) && (def.type === "integer" || def.type === "number")) {
      out.push({ ...base, kind: "int", min: def.minimum ?? 1, max: def.maximum ?? 10, default: def.default });
    } else if (BOOLS.has(key) && def.type === "boolean") {
      out.push({ ...base, kind: "bool", default: def.default ?? false });
    } else if (TEXTS.has(key) && def.type === "string") {
      out.push({ ...base, kind: "text" });
    }
  }
  // Ordre d'affichage : médias, consigne, réglages.
  const rank = { media: 0, prompt: 1, text: 2, enum: 3, int: 3, bool: 4 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

// Barème : montant, unité (s ou image) et configuration utile.
function pricesOf(options = []) {
  return options.map((o) => {
    const c = {};
    for (const [k, v] of Object.entries(o)) {
      if (["amount", "unit", "duration_seconds", "batch_size", "input_video_duration_seconds", "input_amount"].includes(k)) continue;
      if (v !== null && v !== undefined && !(k === "aspect_ratio")) c[k] = String(v);
    }
    // input_amount : prix de chaque seconde de vidéo fournie (HappyWan
    // facture aussi le clip de départ et les vidéos de référence).
    return {
      a: o.amount,
      u: o.unit === "second" ? "s" : "img",
      ...(o.input_amount !== undefined ? { i: o.input_amount } : {}),
      ...(Object.keys(c).length ? { c } : {}),
    };
  });
}

// Page de l'app où le modèle se range, comme les menus de la référence.
function pageOf(output, variant) {
  if (output === "image") return "image";
  if (variant === "cinema") return "cinema";
  if (["edit", "extend", "remake", "motion"].includes(variant)) return "video-edit";
  return "video";
}

// Réglages de Seedance 2.6 laissés de côté : le bucket « generations » refuse
// le .mov et les fichiers de plus de 100 Mo (la 4K peut les dépasser), et le
// rendu payé resterait bloqué « en cours ». À rouvrir avec le bucket.
function storable(slug, fields) {
  if (!slug.startsWith("bytedance/seedance-2.6/")) return fields;
  return fields
    .filter((f) => f.key !== "output_format")
    .map((f) => (f.key === "resolution" ? { ...f, options: f.options.filter((o) => o !== "4k") } : f));
}

const models = [];
for (const m of raw) {
  if (SKIP.test(m.slug)) continue;
  if (!m.schema?.properties) throw new Error(`schéma manquant : ${m.slug}`);
  const [family, variant] = split(m.slug);
  if (!FAMILIES[family]) throw new Error(`famille sans nom : ${family} (${m.slug})`);
  const output = /image|soul|ideogram|recraft|ads-studio|qwen|seedream|z-image/.test(m.slug) && !/video/.test(m.slug) ? "image" : "video";
  if (!m.options?.length) throw new Error(`sans barème : ${m.slug}`);
  models.push({
    id: m.slug,
    family,
    name: FAMILIES[family],
    // Les modèles maison du fournisseur sont présentés comme les nôtres.
    maker: m.company === "Higgsfield" ? "Owarde" : (m.company ?? null),
    output,
    variant,
    page: pageOf(output, variant),
    fields: storable(m.slug, fieldsOf(m.schema)),
    prices: pricesOf(m.options),
  });
}
if (merge) {
  const current = JSON.parse(await readFile("src/lib/model-catalog.json", "utf8"));
  const fresh = new Set(models.map((m) => m.id));
  models.push(...current.filter((m) => !fresh.has(m.id)));
}
models.sort((a, b) => a.id.localeCompare(b.id));
await writeFile("src/lib/model-catalog.json", JSON.stringify(models, null, 1) + "\n");
const by = {};
for (const m of models) by[m.page] = (by[m.page] ?? 0) + 1;
console.log(models.length, "modèles", by);
