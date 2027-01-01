"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { SubscriptionPlan } from "@/lib/credit-packs";
import { planAllows, planCovering, planLabel } from "@/lib/plan-access";
import {
  defaultParams,
  draftFinalizer,
  finalParams,
  billsInputVideo,
  modelCredits,
  needsAnyMedia,
  startingCredits,
  type CatalogModel,
  type CreatePage,
  type MediaKind,
  type ModelFamily,
  type ModelField,
  type ModelParams,
} from "@/lib/model-rules";
import { createClient } from "@/lib/supabase/client";
import { uploadSwapFile } from "../generate/swap-input";
import { checkCreations, deleteCreation, finalizeDraft, startCreation, type CreationView } from "./actions";

// Ce que partagent les écrans de création (panneau, zone de saisie
// flottante, Cinema Studio) : modèle choisi, réglages, fichiers déposés,
// prix, lancement et suivi des rendus.

export type Upload = { path: string; url: string; kind: MediaKind; seconds?: number };
// Brouillon à finir en 1080p : prix et lancement.
export type Finalize = { cost: number; pending: boolean; run: () => void };
export type MediaField = Extract<ModelField, { kind: "media" }>;

export const ACCEPT: Record<MediaKind, string> = {
  image: "image/jpeg,image/png,image/webp",
  video: "video/*",
  audio: "audio/*",
};

// Durée d'un clip lue par le navigateur, pour afficher le prix (le serveur
// la remesure au lancement).
function readSeconds(url: string) {
  return new Promise<number | undefined>((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) ? v.duration : undefined);
    v.onerror = () => resolve(undefined);
    v.src = url;
  });
}

// Modèle demandé dans l'adresse (?model=) : un identifiant de modèle ou de
// famille.
export function findStart(families: ModelFamily[], wanted?: string) {
  if (wanted) {
    for (const f of families) {
      const m = f.variants.find((v) => v.id === wanted);
      if (m) return m;
    }
    const fam = families.find((f) => f.family === wanted);
    if (fam) return fam.variants[0];
  }
  return families[0]?.variants[0];
}

export function useCreation({
  families,
  initial,
  userId,
  start,
  page,
  plan = null,
}: {
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  start?: string;
  page?: CreatePage;
  // Abonnement du compte : un modèle trop cher pour lui est fermé ici et
  // refusé par le serveur (voir plan-access.ts) ; null sans abonnement.
  plan?: SubscriptionPlan | null;
}) {
  const { t } = useI18n();
  const c = t.create;
  const router = useRouter();

  const first = findStart(families, start);
  const [modelId, setModelId] = useState(first?.id ?? "");
  const family = families.find((f) => f.variants.some((v) => v.id === modelId)) ?? families[0];
  const model: CatalogModel | undefined = family?.variants.find((m) => m.id === modelId) ?? family?.variants[0];

  const [params, setParams] = useState<ModelParams>(() => (first ? defaultParams(first) : {}));
  const [media, setMedia] = useState<Record<string, Upload[]>>({});
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [items, setItems] = useState(initial);
  const [error, setError] = useState<{ text: string; topUp?: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  // Changement de modèle : réglages par défaut du nouveau, la consigne et
  // les fichiers déjà déposés restent s'il les accepte.
  function selectModel(next: CatalogModel, keep?: ModelParams) {
    setModelId(next.id);
    const merged: ModelParams = { ...defaultParams(next) };
    for (const f of next.fields) {
      const v = keep?.[f.key] ?? params[f.key];
      if (v === undefined) continue;
      if (f.kind === "enum" && !f.options.includes(v)) continue;
      if (f.kind === "media") continue;
      merged[f.key] = v;
    }
    setParams(merged);
    setMedia((m) => {
      const out: Record<string, Upload[]> = {};
      for (const f of next.fields) if (f.kind === "media" && m[f.key]) out[f.key] = m[f.key].slice(0, f.max);
      return out;
    });
    setError(null);
  }

  function setParam(key: string, value: string | undefined) {
    setParams((p) => {
      const next = { ...p };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  // Durée du clip fourni ; pour un modèle qui facture toutes les vidéos
  // fournies (HappyWan), leur durée totale.
  const clipSeconds = useMemo(() => {
    if (!model) return undefined;
    const clips = model.fields.flatMap((f) => (f.kind === "media" && f.media === "video" ? (media[f.key] ?? []) : []));
    if (!clips.length) return undefined;
    if (!billsInputVideo(model)) return clips[0].seconds;
    const total = clips.reduce((sum, c) => sum + (c.seconds ?? 0), 0);
    return total || undefined;
  }, [model, media]);
  const hasVideoInput = Boolean(model?.fields.some((f) => f.kind === "media" && f.media === "video" && media[f.key]?.length));
  const cost = model ? modelCredits(model, params, { inputSeconds: clipSeconds, hasVideoInput }) : 0;
  // Rien de saisi (ni texte, ni image, ni vidéo) : aucun prix affiché.
  const empty = !params.prompt?.trim() && !Object.values(media).some((files) => files.length > 0);
  // Modèle hors de l'abonnement : la raison à afficher, sinon null.
  const planBlocked = (() => {
    if (!plan || !model || planAllows(plan, startingCredits(model))) return null;
    const names = t.creditsPage.subscriptions.plans;
    const next = planCovering(startingCredits(model));
    return next
      ? fmt(c.planBlocked, { plan: planLabel(plan, names), next: planLabel(next, names) })
      : fmt(c.planBlockedTop, { plan: planLabel(plan, names) });
  })();

  const missing = model
    ? model.fields.some((f) =>
        f.kind === "media" ? f.required && !media[f.key]?.length : f.kind === "prompt" && f.required && !params.prompt?.trim(),
      ) ||
      (needsAnyMedia(model) && !Object.values(media).some((files) => files.length > 0))
    : true;
  const busyUpload = Object.values(uploading).some(Boolean);

  async function addFiles(field: MediaField, files: FileList | File[] | null) {
    if (!files?.length) return;
    const room = field.max - (media[field.key]?.length ?? 0);
    const list = Array.from(files).slice(0, Math.max(0, room));
    if (!list.length) return;
    setUploading((u) => ({ ...u, [field.key]: true }));
    setError(null);
    const supabase = createClient();
    const done: Upload[] = [];
    for (const file of list) {
      const path = await uploadSwapFile(supabase, userId, file);
      if (!path) {
        setError({ text: c.errors.upload });
        continue;
      }
      const url = URL.createObjectURL(file);
      done.push({ path, url, kind: field.media, seconds: field.media === "video" ? await readSeconds(url) : undefined });
    }
    setMedia((m) => ({ ...m, [field.key]: [...(m[field.key] ?? []), ...done].slice(0, field.max) }));
    setUploading((u) => ({ ...u, [field.key]: false }));
  }

  // Fichiers déposés sans préciser le champ : chacun dans le premier champ
  // du modèle qui accepte son type et a encore de la place.
  async function addAny(files: FileList | File[] | null) {
    if (!files?.length || !model) return;
    const fields = model.fields.filter((f): f is MediaField => f.kind === "media");
    const groups = new Map<MediaField, File[]>();
    for (const file of Array.from(files)) {
      const kind: MediaKind = file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "image";
      const field = fields.find(
        (f) => f.media === kind && (media[f.key]?.length ?? 0) + (groups.get(f)?.length ?? 0) < f.max,
      );
      if (field) groups.set(field, [...(groups.get(field) ?? []), file]);
    }
    await Promise.all([...groups].map(([f, list]) => addFiles(f, list)));
  }

  function removeFile(key: string, index: number) {
    setMedia((m) => ({ ...m, [key]: (m[key] ?? []).filter((_, i) => i !== index) }));
  }

  // placement : projet et dossier ouverts dans le Cinema Studio.
  function generate(onStarted?: () => void, placement?: { projectId: string | null; folderId: string | null }) {
    if (!model || pending) return;
    setError(null);
    startTransition(async () => {
      const res = await startCreation({
        page,
        model: model.id,
        params,
        media: Object.fromEntries(Object.entries(media).map(([k, v]) => [k, v.map((u) => u.path)])),
        projectId: placement?.projectId ?? undefined,
        folderId: placement?.folderId ?? undefined,
      });
      if (!res.ok) {
        const text = res.error === "credits" ? fmt(c.errors.credits, { n: res.need ?? cost }) : c.errors[res.error];
        setError({ text, topUp: res.error === "credits" });
        return;
      }
      setItems((list) => [res.creation, ...list]);
      onStarted?.();
      router.refresh(); // crédits à jour dans l'en-tête
    });
  }

  // Brouillon prêt et pas encore fini : son prix en 1080p et le lancement.
  function finalizeOf(item: CreationView): Finalize | undefined {
    if (item.status !== "ready" || item.trashedAt) return undefined;
    const m = families.flatMap((f) => f.variants).find((v) => v.id === item.model);
    if (!m || !draftFinalizer(m, item.params)) return undefined;
    if (items.some((i) => i.params.draft_of === item.id && i.status !== "failed")) return undefined;
    const price = modelCredits(m, finalParams(item.params));
    return {
      cost: price,
      pending,
      run: () => {
        if (pending) return;
        setError(null);
        startTransition(async () => {
          const res = await finalizeDraft(item.id);
          if (!res.ok) {
            const text = res.error === "credits" ? fmt(c.errors.credits, { n: res.need ?? price }) : c.errors[res.error];
            setError({ text, topUp: res.error === "credits" });
            return;
          }
          setItems((list) => [res.creation, ...list]);
          router.refresh();
        });
      },
    };
  }

  // Suivi des rendus en cours, toutes les 5 s.
  const runningKey = items
    .filter((i) => i.status === "pending" || i.status === "processing")
    .map((i) => i.id)
    .join(",");
  useEffect(() => {
    if (!runningKey) return;
    const timer = setInterval(async () => {
      const fresh = await checkCreations(runningKey.split(","));
      if (!fresh.length) return;
      const byId = new Map(fresh.map((f) => [f.id, f]));
      setItems((list) => list.map((i) => byId.get(i.id) ?? i));
      if (fresh.some((f) => f.status === "failed")) router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [runningKey, router]);

  function reuse(item: CreationView) {
    for (const f of families) {
      const m = f.variants.find((v) => v.id === item.model);
      if (m) {
        selectModel(m, item.params);
        return true;
      }
    }
    return false;
  }

  async function remove(id: string) {
    if (await deleteCreation(id)) setItems((list) => list.filter((i) => i.id !== id));
  }

  function nameOf(item: CreationView) {
    return families.find((f) => f.variants.some((v) => v.id === item.model))?.name ?? item.model;
  }

  return {
    family,
    model,
    params,
    setParams,
    setParam,
    media,
    uploading,
    busyUpload,
    items,
    setItems,
    error,
    pending,
    cost,
    empty,
    missing: missing || planBlocked !== null,
    planBlocked,
    selectModel,
    addFiles,
    addAny,
    removeFile,
    generate,
    reuse,
    remove,
    nameOf,
    finalizeOf,
  };
}

export type Creation = ReturnType<typeof useCreation>;

// Bascule Image / Vidéo dans la même barre : les familles de la sorte
// choisie pour le menu des modèles, et le retour sur le dernier modèle pris
// de l'autre sorte (sinon le premier de la liste).
export type CreationKind = "image" | "video";

export function useKinds(all: ModelFamily[], studio: Pick<Creation, "model" | "selectModel">) {
  const kind: CreationKind = studio.model?.output ?? "video";
  const [last, setLast] = useState<Partial<Record<CreationKind, string>>>({});
  const ofKind = (k: CreationKind) => all.filter((f) => f.variants[0]?.output === k);
  const families = ofKind(kind);
  const both = ofKind("image").length > 0 && ofKind("video").length > 0;

  function pick(next: CreationKind) {
    const current = studio.model;
    if (next === kind || !current) return;
    const options = ofKind(next);
    const remembered = last[next];
    const target =
      options.flatMap((f) => f.variants).find((v) => v.id === remembered) ??
      options[0]?.variants.find((v) => v.variant === "text") ??
      options[0]?.variants[0];
    if (!target) return;
    setLast((l) => ({ ...l, [kind]: current.id }));
    studio.selectModel(target);
  }

  return { kind, families, both, pick };
}
