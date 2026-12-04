"use server";

import { GENERATIONS_BUCKET, SWAP_INPUTS_BUCKET } from "@/lib/generation";
import {
  getHiggsfieldModelRequest,
  higgsfieldEnabled,
  submitHiggsfieldModel,
  uploadToHiggsfield,
} from "@/lib/higgsfield";
import {
  cleanParams,
  findModel,
  modelCredits,
  videoFields,
  type CatalogModel,
  type CreatePage,
  type ModelParams,
} from "@/lib/model-catalog";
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
};

export type StartResult =
  | { ok: true; creation: CreationView; credits: number }
  | {
      ok: false;
      error: "auth" | "invalid" | "missing" | "credits" | "too_long" | "failed" | "unavailable";
      need?: number;
    };

const URL_TTL_SECONDS = 60 * 60;
// Clip lu par un modèle sans réglage de durée : 30 s au plus.
const MAX_INPUT_SECONDS = 30;

async function currentUserId() {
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
  }));
}

const COLUMNS = "id, model, page, output, status, prompt, params, outputs, credits_cost, created_at, error";

// Historique d'une page, les plus récents d'abord ; les rendus encore en
// cours sont relus chez le fournisseur au passage.
export async function listCreations(page: CreatePage): Promise<CreationView[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  const admin = createAdminClient();
  const { data } = await admin
    .from("creations")
    .select(COLUMNS)
    .eq("user_id", userId)
    .eq("page", page)
    .order("created_at", { ascending: false })
    .limit(60);
  const rows = (data ?? []) as Row[];
  await Promise.all(rows.filter((r) => r.status === "processing").map((r) => advance(r.id, userId)));
  const { data: fresh } = await admin
    .from("creations")
    .select(COLUMNS)
    .eq("user_id", userId)
    .eq("page", page)
    .order("created_at", { ascending: false })
    .limit(60);
  return toViews((fresh ?? []) as Row[]);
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
function pageFor(model: CatalogModel, asked: unknown): CreatePage {
  if (asked === "cinema" && (model.page === "video" || model.page === "cinema")) return "cinema";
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
  const promptField = model.fields.find((f) => f.kind === "prompt");
  if (promptField?.required && !params.prompt) return { ok: false, error: "missing" };

  const admin = createAdminClient();

  // Clip fourni : sa durée, mesurée ici, fixe le prix des modèles sans durée.
  const clipPaths = videoFields(model).flatMap((f) => media[f.key] ?? []);
  let inputSeconds: number | undefined;
  if (clipPaths.length) {
    const { data: signed } = await admin.storage.from(SWAP_INPUTS_BUCKET).createSignedUrl(clipPaths[0], URL_TTL_SECONDS);
    const probe = signed?.signedUrl ? await probeVideo(signed.signedUrl).catch(() => null) : null;
    if (!probe) return { ok: false, error: "invalid" };
    inputSeconds = probe.seconds;
    if (!params.duration && probe.seconds > MAX_INPUT_SECONDS + 0.5) return { ok: false, error: "too_long" };
  }
  const cost = modelCredits(model, params, { inputSeconds, hasVideoInput: clipPaths.length > 0 });

  const { data: id, error } = await admin.rpc("start_creation", {
    p_user_id: userId,
    p_model: model.id,
    p_page: pageFor(model, input.page),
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

  try {
    const urls: Record<string, string[]> = {};
    for (const f of model.fields) {
      if (f.kind !== "media" || !media[f.key]) continue;
      urls[f.key] = await Promise.all(media[f.key].map((p) => sendToProvider(admin, p, f.media)));
    }
    const requestId = await submitHiggsfieldModel(model.id, apiBody(model, params, urls));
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

  const { data: row } = await admin.from("creations").select(COLUMNS).eq("id", id).single();
  const { data: profile } = await admin.from("profiles").select("credits_remaining").eq("id", userId).single();
  const [creation] = await toViews([row as Row]);
  return { ok: true, creation, credits: profile?.credits_remaining ?? 0 };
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
  const { data } = await admin.from("creations").select(COLUMNS).eq("user_id", userId).in("id", list);
  return toViews((data ?? []) as Row[]);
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
