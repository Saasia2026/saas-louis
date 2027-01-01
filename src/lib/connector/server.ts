import "server-only";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { checkCreations, listCreations, startCreation, type CreationView } from "@/app/(app)/dashboard/create/actions";
import { startSwap } from "@/app/(app)/dashboard/generate/swap-actions";
import { runAsUser } from "@/lib/acting-user";
import {
  COLORS,
  encodeBlocking,
  MAX_ITEMS,
  MAX_SECONDS,
  MIN_SECONDS,
  newId,
  parseBlocking,
  type Blocking,
  type Place,
} from "@/lib/blocking-format";
import {
  GENERATIONS_BUCKET,
  GENJUTSU_MIN_SECONDS,
  SWAP_INPUTS_BUCKET,
  SWAP_MAX_BYTES,
  museSeconds,
  swapBackend,
  swapCredits,
  swapModelMaxSeconds,
} from "@/lib/generation";
import { cleanParams, familiesForPage, findModel, modelCredits, videoFields, type CatalogModel } from "@/lib/model-catalog";
import { siteUrl } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { currentPlan } from "@/lib/current-plan";
import { planAllows, planLabel, swapTypicalCredits } from "@/lib/plan-access";
import { advanceSwap, probeVideo } from "@/lib/swap";

// Connecteur MCP : le Claude ou le ChatGPT du client parle au site en son nom
// (jeton OAuth vérifié dans src/app/mcp). La conversation est payée par
// l'abonnement du client ; seuls les rendus coûtent des crédits, au même
// barème que sur le site, et passent par les mêmes fonctions.

const URL_TTL_SECONDS = 60 * 60;
const IMAGE_MAX_BYTES = 25 * 1024 * 1024;

// Les noms du fournisseur ne sortent jamais du site : les identifiants qui
// les contiennent sont présentés sous la marque Owarde.
const ALIASES: [string, string][] = [
  ["higgsfield-ai/", "owarde-ai/"],
  ["higgsfield/", "owarde/"],
];
function publicId(id: string) {
  for (const [from, to] of ALIASES) if (id.startsWith(from)) return to + id.slice(from.length);
  return id;
}
function modelOf(id: string) {
  for (const [from, to] of ALIASES) if (id.startsWith(to)) return findModel(from + id.slice(to.length));
  return findModel(id);
}

const INSTRUCTIONS = `Owarde is an AI video studio. You act for the signed-in user, who pays with their Owarde credits.

What it does best: replace a person in a filmed clip with a character from a photo, keeping gestures, set, camera and sound ("swap", engine B-Effect). It also creates videos and images from text or images, and edits videos (new set, weather, objects).

How to work:
1. Talk with the user first: what they want, the shot, the format (9:16 for TikTok/Reels), the duration, the style. Help them plan.
2. Files: they must be in the user's Owarde library. Use list_media to see them. A public direct link can be added with import_media. Otherwise ask the user to drop the file in the Swap studio on ${siteUrl()}/dashboard/generate (it then appears in list_media).
3. Every render costs credits. Always call the launch tool with confirm=false first, tell the user the price and their balance, and only call it again with confirm=true once they agree.
4. To plan a precise shot (who stands where, how people and the camera move), build a grey 3D blockout with build_blockout and give the user the link; they film it on the page and turn it into a real scene.
5. Renders take a few minutes. Use get_results to follow them; links last one hour.
Never name the underlying providers; the swap engines are "B-Effect" and "B-Effect 2.0".`;

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
function ok(data: unknown): Text {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 1) }] };
}
function fail(message: string): Text {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function balance(userId: string) {
  const { data } = await createAdminClient().from("profiles").select("credits_remaining").eq("id", userId).single();
  return data?.credits_remaining ?? 0;
}

// Fichier de la bibliothèque du client : seulement sous son dossier.
function own(userId: string, path: string) {
  return path.startsWith(`${userId}/`) && !path.includes("..");
}

function modelSummary(m: CatalogModel) {
  return {
    id: publicId(m.id),
    name: m.name,
    maker: m.maker === null || /higgsfield/i.test(m.maker) ? "Owarde" : m.maker,
    output: m.output,
    mode: m.variant,
    from_credits: modelCredits(m, cleanParams(m, {})),
  };
}

function modelDetail(m: CatalogModel) {
  return {
    ...modelSummary(m),
    price_note:
      m.prices[0]?.u === "img"
        ? "Priced per image."
        : "Priced per second of video (the clip length when the model has no duration setting).",
    fields: m.fields.map((f) => {
      if (f.kind === "media") return { key: f.key, type: `${f.media} file(s) from the library`, max: f.max, required: Boolean(f.required) };
      if (f.kind === "enum") return { key: f.key, options: f.options, default: f.default, required: Boolean(f.required) };
      if (f.kind === "int") return { key: f.key, min: f.min, max: f.max, default: f.default, required: Boolean(f.required) };
      if (f.kind === "bool") return { key: f.key, type: "boolean", default: f.default };
      return { key: f.key, type: f.kind === "prompt" ? "prompt text" : "text", required: Boolean(f.required) };
    }),
  };
}

function creationOut(c: CreationView) {
  return {
    id: c.id,
    kind: "creation",
    model: publicId(c.model),
    status: c.status,
    output: c.output,
    prompt: c.prompt,
    credits: c.credits,
    created_at: c.createdAt,
    urls: c.urls,
    ...(c.error && { error: c.error === "refused" ? "Refused by the content filter (credits refunded)." : c.error }),
  };
}

async function swapOut(userId: string, id: string) {
  const admin = createAdminClient();
  const read = () =>
    admin
      .from("generations")
      .select("id, status, storage_path, error, credits_cost, created_at")
      .eq("id", id)
      .eq("user_id", userId)
      .eq("kind", "swap")
      .maybeSingle();
  let { data: row } = await read();
  if (!row) return null;
  if (row.status === "processing") {
    await advanceSwap(id).catch(() => {});
    row = (await read()).data ?? row;
  }
  let url: string | undefined;
  if (row.status === "completed" && row.storage_path) {
    const { data } = await admin.storage.from(GENERATIONS_BUCKET).createSignedUrl(row.storage_path, URL_TTL_SECONDS);
    url = data?.signedUrl;
  }
  return {
    id: row.id,
    kind: "swap",
    status: row.status === "completed" ? "ready" : row.status,
    credits: row.credits_cost,
    created_at: row.created_at,
    ...(url && { urls: [url] }),
    ...(row.error && { error: row.error }),
  };
}

async function signedInput(path: string) {
  const { data } = await createAdminClient().storage.from(SWAP_INPUTS_BUCKET).createSignedUrl(path, URL_TTL_SECONDS);
  return data?.signedUrl ?? null;
}

// Adresse publique seulement : pas d'adresse IP ni de nom local (le serveur
// ne doit pas aller lire son propre réseau).
function publicUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") return null;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) return null;
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return null;
  return url;
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export function connectorServer(userId: string) {
  const server = new McpServer({ name: "Owarde", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const as = <T>(fn: () => Promise<T>) => runAsUser(userId, fn);

  server.registerTool(
    "get_account",
    {
      title: "Account",
      description: "The user's credit balance and useful links (buy credits, studio pages).",
      annotations: { readOnlyHint: true },
    },
    async () =>
      ok({
        credits: await balance(userId),
        buy_credits: `${siteUrl()}/dashboard/credits`,
        pages: {
          swap: `${siteUrl()}/dashboard/generate`,
          create_video: `${siteUrl()}/dashboard/video`,
          edit_video: `${siteUrl()}/dashboard/video/edit`,
          images: `${siteUrl()}/dashboard/image`,
          blocking_3d: `${siteUrl()}/dashboard/video/blocking`,
        },
      }),
  );

  server.registerTool(
    "list_models",
    {
      title: "List models",
      description:
        "Models available for create_render. category: 'video' (text or image to video), 'image' (text or image to image), 'video-edit' (change an existing clip: set, weather, objects, style). Pass model to get one model's settings in detail.",
      inputSchema: z.object({
        category: z.enum(["video", "image", "video-edit"]).optional(),
        model: z.string().optional().describe("A model id from this list, to get its settings and fields."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ category, model }) => {
      if (model) {
        const m = modelOf(model);
        return m ? ok(modelDetail(m)) : fail(`Unknown model "${model}". Call list_models to see the ids.`);
      }
      // Dans l’ordre du site : les plus récents et les plus demandés d’abord.
      const pages = category ? [category] : (["video", "image", "video-edit"] as const);
      const list = pages.flatMap((p) => familiesForPage(p).flatMap((f) => f.variants));
      return ok(list.filter((m) => !/ads-studio/.test(m.id)).map(modelSummary));
    },
  );

  server.registerTool(
    "list_media",
    {
      title: "Library",
      description: "Files in the user's Owarde library (videos and photos they uploaded), newest first, with a preview link valid one hour. Use their path in swap_character and create_render.",
      inputSchema: z.object({ type: z.enum(["video", "image", "all"]).optional() }),
      annotations: { readOnlyHint: true },
    },
    async ({ type = "all" }) => {
      const bucket = createAdminClient().storage.from(SWAP_INPUTS_BUCKET);
      const { data, error } = await bucket.list(userId, { limit: 200, sortBy: { column: "created_at", order: "desc" } });
      if (error || !data) return fail("The library could not be read. Try again.");
      const files = data
        .filter((o) => o.id)
        .map((o) => {
          const mime = String((o.metadata as { mimetype?: unknown } | null)?.mimetype ?? "");
          const kind = mime.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(o.name) ? "video" : "image";
          return { path: `${userId}/${o.name}`, type: kind, uploaded_at: o.created_at };
        })
        .filter((f) => type === "all" || f.type === type)
        .slice(0, 40);
      const { data: signed } = files.length
        ? await bucket.createSignedUrls(files.map((f) => f.path), URL_TTL_SECONDS)
        : { data: [] };
      const urlOf = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
      return ok({
        files: files.map((f) => ({ ...f, preview: urlOf.get(f.path) })),
        upload_page: `${siteUrl()}/dashboard/generate`,
      });
    },
  );

  server.registerTool(
    "import_media",
    {
      title: "Add a file from a link",
      description: "Copies a photo or video from a public https link into the user's library and returns its path. The link must point to the file itself (jpg, png, webp, mp4, mov, webm).",
      inputSchema: z.object({ url: z.string().describe("Direct https link to the file.") }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ url }) => {
      const target = publicUrl(url);
      if (!target) return fail("Give a public https link to the file itself.");
      const res = await fetch(target, { redirect: "follow", signal: AbortSignal.timeout(60_000) }).catch(() => null);
      if (!res?.ok || !res.body) return fail("The file could not be downloaded from this link.");
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      const ext = EXT[type];
      if (!ext) return fail("This link is not a photo or a video (jpg, png, webp, mp4, mov, webm).");
      const limit = type.startsWith("video/") ? SWAP_MAX_BYTES : IMAGE_MAX_BYTES;
      if (Number(res.headers.get("content-length") ?? 0) > limit) return fail("This file is too large.");
      const data = await res.arrayBuffer();
      if (data.byteLength > limit) return fail("This file is too large.");
      const path = `${userId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const { error } = await createAdminClient()
        .storage.from(SWAP_INPUTS_BUCKET)
        .upload(path, data, { contentType: type, upsert: false });
      if (error) return fail("The file could not be saved. Try again.");
      return ok({ path, type: type.startsWith("video/") ? "video" : "image" });
    },
  );

  server.registerTool(
    "swap_character",
    {
      title: "Swap a character into a clip",
      description:
        "Owarde's main feature: replaces the person in a filmed clip with the character in the photos, keeping gestures, set, camera and sound. Both engines also change the background or objects when instructions ask for it, or when place_photo is given. Engine 'b-effect' (default, up to 30 s, 720p only, edits in place) or 'b-effect-2' (up to 15 s, 720p or 1080p, high_fidelity available, rebuilds the whole scene in the place_photo). Call with confirm=false first to get the price, then confirm=true once the user agrees.",
      inputSchema: z.object({
        video: z.string().describe("Path of the clip in the library (list_media)."),
        photos: z.array(z.string()).max(8).describe("Paths of the character photos in the library (first = main view). Can be empty if place_photo is given."),
        instructions: z.string().max(2000).optional().describe("Optional extra requests, e.g. who replaces whom when several photos, or 'turn the chair into a sports car'."),
        engine: z.enum(["b-effect", "b-effect-2"]).optional(),
        quality: z.enum(["720p", "1080p"]).optional(),
        high_fidelity: z.boolean().optional().describe("Two passes (neutral mannequin first), closer to the photo, double price."),
        place_photo: z.string().optional().describe("Path of a photo of a new place: the scene is rebuilt there."),
        start: z.number().min(0).optional().describe("Start of the part to keep, in seconds."),
        seconds: z.number().positive().optional().describe("Length of the part to keep, in seconds."),
        confirm: z.boolean().default(false).describe("false: price only. true: launch and spend the credits."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const paths = [input.video, ...input.photos, ...(input.place_photo ? [input.place_photo] : [])];
      if (!paths.every((p) => own(userId, p))) return fail("Use paths from list_media.");
      if (!input.photos.length && !input.place_photo) return fail("Give at least one character photo or a place photo.");
      const model = input.engine === "b-effect-2" ? "max" : "standard";
      // B-Effect (Muse) : 720p seulement, pas de méthode du mannequin.
      const quality = model === "standard" ? "720p" : (input.quality ?? "720p");
      const vessel = input.high_fidelity === true && model === "max";
      // Abonnement du compte : un réglage trop cher pour le mois est refusé
      // (voir plan-access.ts), au devis comme au lancement.
      const plan = await currentPlan(createAdminClient(), userId);
      if (plan && !planAllows(plan, swapTypicalCredits({ model, quality }, vessel))) {
        return fail(
          `Not included in the user's ${planLabel(plan, { basic: "Basic", pro: "Pro", creator: "Creator" })} plan: a 5 s render would cost more than a third of the monthly credits. Higher plans are at ${siteUrl()}/dashboard/credits.`,
        );
      }

      if (!input.confirm) {
        const url = await signedInput(input.video);
        const probe = url ? await probeVideo(url).catch(() => null) : null;
        if (!probe) return fail("This clip could not be read.");
        const maxSeconds = swapModelMaxSeconds(model);
        const start = Math.min(input.start ?? 0, Math.max(0, probe.seconds - 1));
        const clip = Math.min(input.seconds ?? probe.seconds - start, probe.seconds - start, maxSeconds);
        if (clip < GENJUTSU_MIN_SECONDS - 0.5) return fail(`The part kept must last at least ${Math.ceil(GENJUTSU_MIN_SECONDS - 0.5)} s.`);
        const credits = swapCredits(
          Math.max(1, Math.round(clip)),
          "genjutsu",
          // Même calcul que startSwap.
          swapBackend({ model }) === "muse" ? museSeconds(clip) : Math.ceil(clip - 0.01),
          Math.max(1, input.photos.length),
          { model, quality },
          false,
          vessel,
        );
        return ok({
          price_credits: credits,
          balance: await balance(userId),
          seconds_rendered: Math.round(clip * 10) / 10,
          clip_seconds: Math.round(probe.seconds * 10) / 10,
          format: probe.aspectRatio,
          engine: model === "max" ? "B-Effect 2.0" : "B-Effect",
          quality,
          note:
            probe.seconds - start > maxSeconds
              ? `Only the first ${maxSeconds} s are rendered with this engine.`
              : undefined,
          next: "Tell the user the price; call again with confirm=true once they agree.",
        });
      }

      const result = await as(() =>
        startSwap({
          videoPath: input.video,
          characters: [],
          photos: input.photos,
          model,
          quality,
          vessel,
          decorImagePath: input.place_photo,
          instructions: input.instructions,
          start: input.start,
          seconds: input.seconds,
        }),
      );
      if (result.error !== undefined) {
        return fail(
          result.needCredits
            ? `Not enough credits: this swap costs ${result.needCredits}. Buy credits at ${siteUrl()}/dashboard/credits.`
            : result.error,
        );
      }
      return ok({
        id: result.data.generationId,
        kind: "swap",
        status: "processing",
        format: result.data.aspectRatio,
        seconds: result.data.durationSeconds,
        balance: await balance(userId),
        next: "Rendering takes a few minutes. Follow it with get_results.",
      });
    },
  );

  server.registerTool(
    "create_render",
    {
      title: "Create a video or an image",
      description:
        "Runs any model from list_models: text or image to video, image generation, or editing a clip. Settings go in params (see list_models with model=…), files in media as { field: [library paths] }. Call with confirm=false first to get the price, then confirm=true once the user agrees.",
      inputSchema: z.object({
        model: z.string().describe("Model id from list_models."),
        prompt: z.string().max(5000).optional(),
        params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("Settings such as duration, resolution, aspect_ratio."),
        media: z.record(z.string(), z.array(z.string())).optional().describe("Files per media field, e.g. { \"image_url\": [\"<path>\"] }."),
        confirm: z.boolean().default(false).describe("false: price only. true: launch and spend the credits."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const model = modelOf(input.model);
      if (!model) return fail(`Unknown model "${input.model}". Call list_models to see the ids.`);
      const media = input.media ?? {};
      for (const list of Object.values(media)) if (!list.every((p) => own(userId, p))) return fail("Use paths from list_media.");
      const params = cleanParams(model, { ...input.params, ...(input.prompt !== undefined && { prompt: input.prompt }) });

      if (!input.confirm) {
        const clip = videoFields(model).flatMap((f) => media[f.key] ?? [])[0];
        let inputSeconds: number | undefined;
        if (clip) {
          const url = await signedInput(clip);
          const probe = url ? await probeVideo(url).catch(() => null) : null;
          if (!probe) return fail("This clip could not be read.");
          inputSeconds = probe.seconds;
        }
        const missing = model.fields
          .filter((f) => f.required && (f.kind === "media" ? !(media[f.key] ?? []).length : f.kind === "prompt" && !params.prompt))
          .map((f) => f.key);
        return ok({
          price_credits: modelCredits(model, params, { inputSeconds, hasVideoInput: Boolean(clip) }),
          balance: await balance(userId),
          settings: params,
          ...(missing.length && { missing_fields: missing }),
          next: "Tell the user the price; call again with confirm=true once they agree.",
        });
      }

      const result = await as(() => startCreation({ model: model.id, params, media }));
      if (!result.ok) {
        const why: Record<typeof result.error, string> = {
          auth: "The session expired: reconnect Owarde.",
          invalid: "These settings or files are not valid for this model (a clip must be readable).",
          missing: "A required field is missing (prompt or file). See list_models with this model.",
          credits: `Not enough credits${result.need ? `: ${result.need} more needed` : ""}. Buy credits at ${siteUrl()}/dashboard/credits.`,
          too_short: "A clip is too short for this model (4 s at least).",
          too_long: "The clip is too long for this model (30 s at most).",
          failed: "The render could not start (credits refunded). Try again.",
          unavailable: "Rendering is unavailable right now. Try again later.",
          plan: `This model is not included in the user's subscription: one render would cost more than a third of the monthly credits. Higher plans are at ${siteUrl()}/dashboard/credits.`,
        };
        return fail(why[result.error]);
      }
      return ok({ ...creationOut(result.creation), balance: result.credits, next: "Follow it with get_results." });
    },
  );

  // Maquette 3D construite par l'IA : elle n'est pas gardée chez nous, elle
  // part dans un lien qui la charge dans la page Maquette 3D du client, où il
  // la vérifie, la filme et lance le rendu.
  const vec = z.tuple([z.number().min(-40).max(40), z.number().min(-40).max(40), z.number().min(-40).max(40)]);
  const spot = z.object({
    position: z.tuple([z.number().min(-20).max(20), z.number().min(0).max(20), z.number().min(-20).max(20)]).describe("[x, y, z] in metres. y = 0 is the floor; shapes stand on it."),
    turn: z.number().min(-360).max(360).optional().describe("Turn around the vertical axis, in degrees. 0 faces +z (toward the default camera), 90 faces +x."),
    scale: z.union([z.number().min(0.1).max(10), vec]).optional().describe("Size factor, one number or [x, y, z]. Default 1."),
  });
  const camSpot = z.object({ position: vec.describe("[x, y, z] in metres, eye height is about 1.6."), look_at: vec });
  server.registerTool(
    "build_blockout",
    {
      title: "Build a 3D blockout",
      description: `Builds a grey 3D blockout (people and simple shapes, a start and an end position for each, a camera move) and returns a link that opens it in the user's 3D blocking page (${siteUrl()}/dashboard/video/blocking), replacing what they had there. Costs nothing. On the page the user checks it, presses "Film the blockout", then describes what each shape becomes and launches the render (a video-edit model keeps the motion and the camera of the blockout and dresses it as a real scene).
Scale, in metres: person 1.75 tall, facing +z when turn = 0; box 1 x 1 x 1; sphere 1 across; cylinder (pillar) 0.7 across, 2 tall; wall 4 wide (along x when turn = 0), 2.6 tall, 0.15 thick. Default camera at [0, 1.6, 6] looking at [0, 1, 0], i.e. toward -z.
Every item moves from start to end over the duration (eased); leave end out for something that stays still. Give each person a pose. Use colours to tell shapes apart so the user can name them in the render prompt ("the red person becomes...").`,
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              kind: z.enum(["person", "box", "sphere", "cylinder", "wall"]),
              color: z.enum(["light_grey", "dark_grey", "red", "blue", "green", "yellow"]).optional(),
              pose: z.enum(["stand", "walk", "run", "arms_up", "sit"]).optional().describe("People only."),
              start: spot,
              end: spot.optional(),
            }),
          )
          .min(1)
          .max(MAX_ITEMS),
        camera: z.object({ start: camSpot, end: camSpot.optional() }).optional(),
        ratio: z.enum(["16:9", "9:16", "1:1"]).optional().describe("9:16 for TikTok / Reels. Default 16:9."),
        seconds: z.number().int().min(MIN_SECONDS).max(MAX_SECONDS).optional().describe("Default 5."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ items, camera, ratio, seconds }) => {
      const COLOR_NAMES = ["light_grey", "dark_grey", "red", "blue", "green", "yellow"];
      const rad = (deg = 0) => Math.round(((deg * Math.PI) / 180) * 1000) / 1000;
      const toPlace = (p: z.infer<typeof spot>): Place => ({
        p: p.position,
        r: [0, rad(p.turn), 0],
        s: typeof p.scale === "number" ? [p.scale, p.scale, p.scale] : (p.scale ?? [1, 1, 1]),
      });
      const blocking: Blocking = {
        v: 1,
        items: items.map((i) => ({
          id: newId(),
          kind: i.kind,
          color: COLORS[COLOR_NAMES.indexOf(i.color ?? (i.kind === "person" ? "blue" : "light_grey"))],
          pose: i.pose === "arms_up" ? "armsUp" : (i.pose ?? "stand"),
          a: toPlace(i.start),
          b: i.end ? toPlace(i.end) : null,
        })),
        cam: {
          a: camera ? { pos: camera.start.position, target: camera.start.look_at } : { pos: [0, 1.6, 6], target: [0, 1, 0] },
          b: camera?.end ? { pos: camera.end.position, target: camera.end.look_at } : null,
        },
        ratio: ratio ?? "16:9",
        seconds: seconds ?? 5,
      };
      if (!parseBlocking(blocking)) return fail("This blockout could not be built. Check the positions and sizes.");
      return ok({
        link: `${siteUrl()}/dashboard/video/blocking?scene=${encodeBlocking(blocking)}`,
        next: "Give the user this link. It opens the blockout in their 3D blocking page (replacing the current one). They can adjust it there, press \"Film the blockout\", then describe what each coloured shape becomes and launch the render from the page.",
      });
    },
  );

  server.registerTool(
    "get_results",
    {
      title: "Results",
      description: "Status and download links (valid one hour) of renders. Pass ids returned by swap_character or create_render, or nothing for the latest renders.",
      inputSchema: z.object({ ids: z.array(z.string()).max(20).optional() }),
      annotations: { readOnlyHint: true },
    },
    async ({ ids }) => {
      if (ids?.length) {
        const creations = await as(() => checkCreations(ids));
        const found = new Set(creations.map((c) => c.id));
        const swaps = await Promise.all(ids.filter((id) => !found.has(id)).map((id) => swapOut(userId, id)));
        return ok([...creations.map(creationOut), ...swaps.filter(Boolean)]);
      }
      const admin = createAdminClient();
      const { data: recent } = await admin
        .from("generations")
        .select("id")
        .eq("user_id", userId)
        .eq("kind", "swap")
        .order("created_at", { ascending: false })
        .limit(5);
      const [video, edit, image, swaps] = await Promise.all([
        as(() => listCreations("video")),
        as(() => listCreations("video-edit")),
        as(() => listCreations("image")),
        Promise.all((recent ?? []).map((r) => swapOut(userId, r.id))),
      ]);
      const all = [...[...video, ...edit, ...image].slice(0, 15).map(creationOut), ...swaps.filter((s) => s !== null)];
      all.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return ok(all.slice(0, 15));
    },
  );

  return server;
}
