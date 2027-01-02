"use server";

import { connectorUserId } from "@/lib/acting-user";
import { GENERATIONS_BUCKET, SWAP_INPUTS_BUCKET } from "@/lib/generation";
import {
  getHiggsfieldModelRequest,
  higgsfieldEnabled,
  submitHiggsfieldModel,
  uploadToHiggsfield,
} from "@/lib/higgsfield";
import {
  billsInputVideo,
  cleanParams,
  clipProblem,
  defaultParams,
  draftFinalizer,
  finalParams,
  findModel,
  limitsClips,
  modelCredits,
  needsAnyMedia,
  startingCredits,
  videoFields,
  type CatalogModel,
  type CreatePage,
  type ModelParams,
} from "@/lib/model-catalog";
import { currentPlan } from "@/lib/current-plan";
import { planAllows } from "@/lib/plan-access";
import { copyOutputToStorage } from "@/lib/predictions";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { probeVideo } from "@/lib/swap";

export type CreationView = {
  id: string;
  model: string;
  page: CreatePage;
  output: "image" | "video";
  status: "pending" | "processing" | "ready" | "failed";
  prompt: string | null;
  params: ModelParams;
  urls: string[];
  credits: number;
  createdAt: string;
  error: string | null;
  // Rangement (Cinema Studio) : projet, dossier, corbeille. Nuls tant que la
  // migration des projets n'est pas passée.
  projectId: string | null;
  folderId: string | null;
  trashedAt: string | null;
};

export type StartResult =
  | { ok: true; creation: CreationView; credits: number }
  | {
      ok: false;
      // plan : modèle hors de l'abonnement du compte (voir plan-access.ts).
      error: "auth" | "invalid" | "missing" | "credits" | "too_short" | "too_long" | "failed" | "unavailable" | "plan";
      need?: number;
    };

const URL_TTL_SECONDS = 60 * 60;
// Clip lu par un modèle sans réglage de durée : 30 s au plus.
const MAX_INPUT_SECONDS = 30;

async function currentUserId() {
  // Appel du connecteur (Claude, ChatGPT…) : utilisateur de son jeton.
  const viaConnector = connectorUserId();
  if (viaConnector) return viaConnector;
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

type Row = {
  id: string;
  model: string;
  page: string;
  output: string;
  status: string;
  prompt: string | null;
  params: unknown;
  outputs: string[];
  credits_cost: number;
  created_at: string;
  error: string | null;
  project_id?: string | null;
  folder_id?: string | null;
  trashed_at?: string | null;
};

async function toViews(rows: Row[]): Promise<CreationView[]> {
  const admin = createAdminClient();
  const paths = rows.flatMap((r) => r.outputs);
  const { data: signed } = paths.length
    ? await admin.storage.from(GENERATIONS_BUCKET).createSignedUrls(paths, URL_TTL_SECONDS)
    : { data: [] };
  const urlOf = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return rows.map((r) => ({
    id: r.id,
    model: r.model,
    page: r.page as CreatePage,
    output: r.output === "video" ? "video" : "image",
    status: r.status as CreationView["status"],
    prompt: r.prompt,
    params: (r.params ?? {}) as ModelParams,
    urls: r.outputs.map((p) => urlOf.get(p)).filter((u): u is string => Boolean(u)),
    credits: r.credits_cost,
    createdAt: r.created_at,
    error: r.error,
    projectId: r.project_id ?? null,
    folderId: r.folder_id ?? null,
    trashedAt: r.trashed_at ?? null,
  }));
}

const COLUMNS = "id, model, page, output, status, prompt, params, outputs, credits_cost, created_at, error";
const PLACED = `${COLUMNS}, project_id, folder_id, trashed_at`;

type Admin = ReturnType<typeof createAdminClient>;
type Query = ReturnType<ReturnType<Admin["from"]>["select"]>;

// Lit des rendus avec leur rangement ; sans la migration des projets (colonnes
// absentes), relit sans, pour que le studio marche comme avant.
async function readRows(admin: Admin, build: (q: Query, placed: boolean) => PromiseLike<{ data: unknown; error: unknown }>) {
  const placed = await build(admin.from("creations").select(PLACED) as unknown as Query, true);
  if (!placed.error) return (placed.data ?? []) as Row[];
  const plain = await build(admin.from("creations").select(COLUMNS) as unknown as Query, false);
  return (plain.data ?? []) as Row[];
}

// Historique d'une page, les plus récents d'abord ; les rendus encore en
// cours sont relus chez le fournisseur au passage.
export async function listCreations(page: CreatePage): Promise<CreationView[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  const admin = createAdminClient();
  // Le Cinema Studio range ses rendus (projets, dossiers, corbeille) : il lit
  // aussi ceux de la corbeille, et plus loin dans le temps. Les autres pages
  // ne montrent jamais la corbeille.
  const cinema = page === "cinema";
  const read = () =>
    readRows(admin, (q, placed) => {
      let query = q.eq("user_id", userId).eq("page", page);
      if (placed && !cinema) query = query.is("trashed_at", null);
      return query.order("created_at", { ascending: false }).limit(cinema ? 300 : 60);
    });
  const rows = await read();
  const running = rows.filter((r) => r.status === "processing");
  if (!running.length) return toViews(rows);
  await Promise.all(running.map((r) => advance(r.id, userId)));
  return toViews(await read());
}

// Fichiers déposés par le navigateur : seulement ceux du dossier de
// l'utilisateur.
function ownPaths(userId: string, value: unknown) {
  const list = Array.isArray(value) ? value : [];
  return list.filter(
    (p): p is string => typeof p === "string" && p.startsWith(`${userId}/`) && !p.includes(".."),
  );
}

// Valeurs envoyées à l'API, dans les types attendus.
function apiBody(model: CatalogModel, params: ModelParams, media: Record<string, string[]>) {
  const body: Record<string, unknown> = {};
  for (const f of model.fields) {
    if (f.kind === "media") {
      const urls = media[f.key] ?? [];
      if (!urls.length) continue;
      body[f.key] = f.max === 1 && !f.key.endsWith("s") ? urls[0] : urls.slice(0, f.max);
      continue;
    }
    const v = params[f.key];
    if (v === undefined) continue;
    if (f.kind === "int" || (f.kind === "enum" && f.numeric)) body[f.key] = Number(v);
    else if (f.kind === "bool") body[f.key] = v === "true";
    else body[f.key] = v;
  }
  return body;
}

async function sendToProvider(admin: ReturnType<typeof createAdminClient>, path: string, kind: string) {
  const { data, error } = await admin.storage.from(SWAP_INPUTS_BUCKET).download(path);
  if (!data) throw new Error(`Fichier déposé ${path} : ${error?.message ?? "introuvable"}`);
  // Le dépôt du fournisseur n'accepte les vidéos qu'en video/mp4 (le fichier
  // reste intact, voir swap-actions.ts).
  const type = kind === "video" ? "video/mp4" : data.type || (kind === "audio" ? "audio/mpeg" : "image/png");
  return uploadToHiggsfield(await data.arrayBuffer(), type);
}

// Page où le rendu est rangé : celle du modèle, sauf les modèles vidéo
// lancés depuis le Cinema Studio, qui restent dans son historique.
// Un rendu se range sur la page d'où il est lancé (bascule Image / Vidéo :
// une vidéo faite depuis la page Image y reste), sauf « Modifier une vidéo ».
function pageFor(model: CatalogModel, asked: unknown): CreatePage {
  if (asked === "cinema" || asked === "image" || asked === "video") return asked;
  return model.page;
}

// Lance un rendu : réglages nettoyés, prix calculé ici d'après le barème
// (jamais celui du navigateur), crédits débités, fichiers envoyés, requête
// partie. En cas d'échec, les crédits sont rendus.
export async function startCreation(input: {
  page?: unknown;
  model?: unknown;
  params?: unknown;
  media?: unknown;
  projectId?: unknown;
  folderId?: unknown;
}): Promise<StartResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: "auth" };
  if (!higgsfieldEnabled()) return { ok: false, error: "unavailable" };
  const model = findModel(input.model);
  if (!model) return { ok: false, error: "invalid" };
  const params = cleanParams(model, input.params);
  const given = input.media && typeof input.media === "object" ? (input.media as Record<string, unknown>) : {};
  const media: Record<string, string[]> = {};
  for (const f of model.fields) {
    if (f.kind !== "media") continue;
    const paths = ownPaths(userId, given[f.key]).slice(0, f.max);
    if (paths.length) media[f.key] = paths;
    if (f.required && !paths.length) return { ok: false, error: "missing" };
  }
  if (needsAnyMedia(model) && !Object.keys(media).length) return { ok: false, error: "missing" };
  const promptField = model.fields.find((f) => f.kind === "prompt");
  if (promptField?.required && !params.prompt) return { ok: false, error: "missing" };

  const admin = createAdminClient();
  // Modèle hors de l'abonnement du compte : refusé avant toute mesure.
  if (!planAllows(await currentPlan(admin, userId), startingCredits(model))) return { ok: false, error: "plan" };

  // Clip fourni : sa durée, mesurée ici, fixe le prix des modèles sans durée.
  const clipPaths = videoFields(model).flatMap((f) => media[f.key] ?? []);
  let inputSeconds: number | undefined;
  if (clipPaths.length) {
    // Modèle qui facture ou limite toutes les vidéos fournies : on les mesure
    // toutes.
    const measured = billsInputVideo(model) || limitsClips(model) ? clipPaths : clipPaths.slice(0, 1);
    const seconds: number[] = [];
    for (const path of measured) {
      const { data: signed } = await admin.storage.from(SWAP_INPUTS_BUCKET).createSignedUrl(path, URL_TTL_SECONDS);
      const probe = signed?.signedUrl ? await probeVideo(signed.signedUrl).catch(() => null) : null;
      if (!probe) return { ok: false, error: "invalid" };
      seconds.push(probe.seconds);
    }
    if (!params.duration && seconds[0] > MAX_INPUT_SECONDS + 0.5) return { ok: false, error: "too_long" };
    const problem = clipProblem(model, seconds);
    if (problem) return { ok: false, error: problem };
    inputSeconds = seconds.reduce((a, b) => a + b, 0);
  }
  const cost = modelCredits(model, params, { inputSeconds, hasVideoInput: clipPaths.length > 0 });

  return launch(admin, userId, {
    model,
    page: pageFor(model, input.page),
    params,
    cost,
    projectId: input.projectId,
    folderId: input.folderId,
    submit: async () => {
      const urls: Record<string, string[]> = {};
      for (const f of model.fields) {
        if (f.kind !== "media" || !media[f.key]) continue;
        urls[f.key] = await Promise.all(media[f.key].map((p) => sendToProvider(admin, p, f.media)));
      }
      return submitHiggsfieldModel(model.id, apiBody(model, params, urls));
    },
  });
}

// Finit en 1080p un brouillon 480p prêt : un nouveau rendu, rangé au même
// endroit, au prix du 1080p pour la même durée. Le brouillon reste.
export async function finalizeDraft(draftId: unknown): Promise<StartResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: "auth" };
  if (!higgsfieldEnabled()) return { ok: false, error: "unavailable" };
  if (typeof draftId !== "string") return { ok: false, error: "invalid" };
  const admin = createAdminClient();
  const [draft] = await readRows(admin, (q) => q.eq("id", draftId).eq("user_id", userId));
  const model = draft && findModel(draft.model);
  if (!model || draft.status !== "ready") return { ok: false, error: "invalid" };
  const draftParams = (draft.params ?? {}) as ModelParams;
  const slug = draftFinalizer(model, draftParams);
  if (!slug) return { ok: false, error: "invalid" };
  // Déjà fini (ou en cours) : jamais facturé deux fois.
  const { data: done } = await admin
    .from("creations")
    .select("id")
    .eq("user_id", userId)
    .eq("params->>draft_of", draftId)
    .neq("status", "failed")
    .limit(1);
  if (done?.length) return { ok: false, error: "invalid" };
  const { data: sent } = await admin.from("creations").select("request_id").eq("id", draftId).maybeSingle();
  const requestId = sent?.request_id;
  if (!requestId) return { ok: false, error: "invalid" };

  const params = finalParams(draftParams);
  // Le rendu fini (1080p) doit lui aussi être compris dans l'abonnement.
  if (!planAllows(await currentPlan(admin, userId), modelCredits(model, finalParams(defaultParams(model))))) {
    return { ok: false, error: "plan" };
  }
  return launch(admin, userId, {
    model,
    page: draft.page as CreatePage,
    params: { ...params, draft_of: draftId },
    cost: modelCredits(model, params),
    projectId: draft.project_id,
    folderId: draft.folder_id,
    submit: () => submitHiggsfieldModel(slug, { draft_id: requestId }),
  });
}

// Débite, crée la ligne, envoie la requête ; en cas d'échec, les crédits sont
// rendus.
async function launch(
  admin: Admin,
  userId: string,
  job: {
    model: CatalogModel;
    page: CreatePage;
    params: ModelParams;
    cost: number;
    projectId?: unknown;
    folderId?: unknown;
    submit: () => Promise<string>;
  },
): Promise<StartResult> {
  const { model, params, cost } = job;
  const { data: id, error } = await admin.rpc("start_creation", {
    p_user_id: userId,
    p_model: model.id,
    p_page: job.page,
    p_output: model.output,
    p_prompt: params.prompt ?? "",
    p_params: params,
    p_credits: cost,
  });
  if (error || !id) {
    if (error?.message.includes("insufficient_credits")) {
      const { data: profile } = await admin.from("profiles").select("credits_remaining").eq("id", userId).single();
      return { ok: false, error: "credits", need: Math.max(1, cost - (profile?.credits_remaining ?? 0)) };
    }
    console.error("startCreation", error?.message);
    return { ok: false, error: "failed" };
  }

  await place(admin, userId, id, job.projectId, job.folderId);

  try {
    const requestId = await job.submit();
    await admin
      .from("creations")
      .update({ status: "processing", request_id: requestId, updated_at: new Date().toISOString() })
      .eq("id", id);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("startCreation", model.id, message.slice(0, 300));
    await admin.rpc("fail_creation", { p_id: id, p_error: message.slice(0, 300) });
    return { ok: false, error: "failed" };
  }

  const [row] = await readRows(admin, (q) => q.eq("id", id));
  const { data: profile } = await admin.from("profiles").select("credits_remaining").eq("id", userId).single();
  const [creation] = await toViews([row]);
  return { ok: true, creation, credits: profile?.credits_remaining ?? 0 };
}

// Range un rendu qui vient d'être lancé dans le projet (et le dossier)
// ouverts, s'ils sont bien à l'utilisateur. Sans la migration, rien ne se passe.
async function place(admin: Admin, userId: string, id: string, projectId: unknown, folderId: unknown) {
  if (typeof projectId !== "string") return;
  const { data: project } = await admin.from("projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
  if (!project) return;
  let folder: string | null = null;
  if (typeof folderId === "string") {
    const { data } = await admin
      .from("project_folders")
      .select("id")
      .eq("id", folderId)
      .eq("project_id", projectId)
      .eq("user_id", userId)
      .maybeSingle();
    folder = data?.id ?? null;
  }
  await admin.from("creations").update({ project_id: projectId, folder_id: folder }).eq("id", id);
  await admin.from("projects").update({ updated_at: new Date().toISOString() }).eq("id", projectId);
}

// Fait avancer un rendu en cours : fini, ses fichiers sont copiés chez nous ;
// refusé ou en échec, ses crédits sont rendus.
async function advance(id: string, userId: string) {
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("creations")
    .select("id, status, request_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!row || row.status !== "processing" || !row.request_id) return;
  try {
    const state = await getHiggsfieldModelRequest(row.request_id);
    if (state.status === "running") return;
    if (state.status === "failed") {
      await admin.rpc("fail_creation", {
        p_id: id,
        p_error: state.refused ? "refused" : (state.error ?? "failed"),
      });
      return;
    }
    const paths = await Promise.all(
      state.urls.map((url, i) => copyOutputToStorage(url, `${userId}/creations/${id}-${i}`)),
    );
    await admin
      .from("creations")
      .update({ status: "ready", outputs: paths, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "processing");
  } catch (e) {
    console.error("advanceCreation", id, e instanceof Error ? e.message.slice(0, 300) : e);
  }
}

// Suivi depuis la page : relit les rendus en cours demandés.
export async function checkCreations(ids: unknown): Promise<CreationView[]> {
  const userId = await currentUserId();
  if (!userId || !Array.isArray(ids)) return [];
  const list = ids.filter((i): i is string => typeof i === "string").slice(0, 20);
  await Promise.all(list.map((id) => advance(id, userId)));
  const admin = createAdminClient();
  return toViews(await readRows(admin, (q) => q.eq("user_id", userId).in("id", list)));
}

// Supprime un rendu et ses fichiers (un rendu en cours reste : ses crédits
// seraient perdus).
export async function deleteCreation(id: unknown) {
  const userId = await currentUserId();
  if (!userId || typeof id !== "string") return false;
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("creations")
    .select("outputs, status")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!row || row.status === "processing" || row.status === "pending") return false;
  if (row.outputs.length) await admin.storage.from(GENERATIONS_BUCKET).remove(row.outputs);
  await admin.from("creations").delete().eq("id", id);
  return true;
}
