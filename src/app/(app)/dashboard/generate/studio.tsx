"use client";

import { CalendarClock, Check, CirclePlay, Coins, Download, Film, History, Loader2, RefreshCw, Sparkles, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { fmt, INTL_LOCALES, plural } from "@/i18n/config";
import { formatPrice, usageCharge, type SubscriptionPlan } from "@/lib/credit-packs";
import { planAllows, planCovering, planForVideo, planLabel, swapTypicalCredits } from "@/lib/plan-access";
import { createClient } from "@/lib/supabase/client";
import { useI18n } from "@/i18n/provider";
import {
  DEFAULT_SWAP_QUALITY,
  GENJUTSU_MODELS,

  DEFAULT_GENJUTSU_MODEL,

  GENJUTSU_MAX_IMAGES,
  RESTYLE_MAX_IMAGES,
  STUDIO_QUALITIES,
  swapModelMaxSeconds,
  swapModelQualities,
  SWAP_INPUTS_BUCKET,
  SWAP_MAX_CHARACTERS,
  TRIAL_SECONDS,
  swapCredits,
  swapMethodRate,
  swapShotCredits,
  type AspectRatio,
  type GenjutsuModel,
  type GenjutsuSettings,
  type SwapEngine,
  type SwapQuality,
} from "@/lib/generation";
import { finishOnboarding } from "@/app/welcome/actions";
import { objectiveLine } from "@/app/welcome/objective";
import { WELCOME_PLAN, type OnboardingAnswers } from "@/lib/onboarding";
import type { SwapPreset } from "@/lib/presets";
import type { SwapHistoryItem } from "../swap-history";
import { getGeneration, type GenerationView } from "./actions";
import { ResultStage } from "./result-stage";
import { clearDraft, loadDraft, saveDraft, type DraftFile } from "./draft";
import { ExamplesPanel } from "./examples-panel";
import { HistoryEmpty, HistoryList } from "./history-list";
import { cancelSwap, redoSwapShot, startSwap } from "./swap-actions";
import { BarMenu, BarOption, StyleMenu } from "./bar-menus";
import { PanelTabs } from "./studio-controls";
import type { StudioStyle } from "./style-picker";
import sb from "./studio-bar.module.css";
import { readDuration } from "./media-files";
import { SwapInput, keptSeconds, uploadSwapFile, type SwapFile } from "./swap-input";
import Link from "next/link";
import { PromptText, RefStrip } from "../generation-details";
import R from "./result.module.css";
import L from "./studio-layout.module.css";
import { TrialOffer } from "./trial-offer";
import { TrialQuestions } from "./trial-questions";

const POLL_INTERVAL_MS = 5_000;
// Durée annoncée d'un rendu. Les séquences se rendent en même temps (quelques
// minutes, quelle que soit la longueur), mais la préparation, les contrôles et
// le montage croissent avec le clip.
function genjutsuMinutes(seconds: number) {
  return seconds <= 15 ? 5 : seconds <= 30 ? 6 : seconds <= 60 ? 8 : 10;
}

// Les séquences se rendent en même temps : quelques minutes, plus la file
// d'attente du fournisseur. Compter large : au-delà, la vidéo se retrouve
// dans l'historique du studio.
function pollTimeoutMs(job: Job) {
  return (30 * 60_000 + job.durationSeconds * 20_000) * (job.vessel ? 2 : 1);
}

// vessel : base neutre, deux rendus à la suite (délais doublés).
export type Job = { aspectRatio: AspectRatio; durationSeconds: number; vessel?: boolean; trial?: boolean };

// Plan prêt avec l'URL signée de son clip, pour l'aperçu (voir GeneratePage).
export type StudioPreset = SwapPreset & { previewUrl: string };

type Phase =
  | { kind: "idle" }
  | { kind: "generating"; job: Job; id: string; view?: GenerationView }
  | { kind: "done"; job: Job; id: string; view: GenerationView }
  | { kind: "error"; message: string };

type Active = { id: string; job: Job };

// Studio : un clip filmé, l'image d'un personnage, et le personnage prend la
// place de la personne du clip (voir startSwap). Rien d'autre à régler que le
// moteur, quand il y en a plusieurs.
export function Studio({
  userId,
  credits,
  trial = "none",
  wantsTrial = false,
  answers: savedAnswers = null,
  paymentsEnabled = false,
  plan = null,
  payAsYouGo = false,
  engines,
  styles = [],
  history = [],
  resume,
  reuseId,
  startImage,
}: {
  // Styles du mode Restyle (voir listRestyleStyles) ; vide : le mode n'est
  // pas proposé.
  styles?: StudioStyle[];
  // null : visiteur sans compte. Il prépare tout ; au lancement, son projet
  // est gardé dans le navigateur et il passe par la connexion (voir draft.ts).
  userId: string | null;
  credits: number;
  // Aperçu gratuit (voir trial.ts) : disponible, complet aujourd'hui, ou non.
  trial?: "available" | "full" | "none";
  // Venu de l'accueil pour son aperçu : proposé même avec assez de crédits.
  wantsTrial?: boolean;
  // Réponses déjà données au questionnaire d'accueil ; null : posées pendant
  // l'aperçu gratuit.
  answers?: OnboardingAnswers | null;
  paymentsEnabled?: boolean;
  // Abonnement du compte : un réglage dont le rendu de 5 s dépasse le tiers
  // des crédits du mois est fermé (voir plan-access.ts) ; null sans abonnement.
  plan?: SubscriptionPlan | null;
  // Paiement à l'usage : un solde trop bas ne bloque pas le lancement, la
  // carte paie ce qui manque (voir payShortfall).
  payAsYouGo?: boolean;
  // Moteurs disponibles, le meilleur en premier.
  engines: SwapEngine[];
  // Plans prêts (voir presets.ts), dont le clip est déjà signé. Aucun n'est
  // proposé pour l'instant : la barre ne les affiche pas.
  presets?: StudioPreset[];
  // Créations passées et en cours, de la plus récente à la plus ancienne.
  history?: SwapHistoryItem[];
  // Remplacement encore en cours, repris à l'ouverture de la page.
  resume?: Active;
  // Rendu à reprendre dans le studio (« Réutiliser » depuis l'historique).
  reuseId?: string;
  // Influenceur IA choisi : il devient l'image du personnage, même si un
  // brouillon revient (son clip est gardé).
  startImage?: { path: string; previewUrl: string };
}) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const guest = !userId;
  const [supabase] = useState(createClient);
  // Projet repris après connexion : ses fichiers partent dans le stockage.
  const [restoring, setRestoring] = useState(false);

  // Clip filmé et images (personnages, visage, profil…), déjà déposés, en
  // vrac : le prompt les cite (@image1…) et le serveur en tire qui remplace
  // qui (voir planSwapCast).
  const [video, setVideo] = useState<SwapFile | null>(null);
  const [images, setImages] = useState<SwapFile[]>([]);
  // B-Effect (Muse Video 2.0, par défaut) ou B-Effect 2.0 (Genjutsu Light),
  // et qualité du rendu.
  const [chosenModel, setModel] = useState<GenjutsuModel>(DEFAULT_GENJUTSU_MODEL);
  const [chosenQuality, setQuality] = useState<SwapQuality>(DEFAULT_SWAP_QUALITY);
  // Haute fidélité : méthode du mannequin, deux passes, au double du prix
  // (B-Effect 2.0 seulement ; plus de réglage dans la barre, repris des
  // brouillons et des rendus réutilisés).
  const [chosenFidelity, setFidelity] = useState(false);
  // Pas de mode à choisir : tout passe par le remplacement en place.
  // Style optionnel (Restyle) : quand un style est choisi, le rendu passe en
  // mode restyle côté API (Genjutsu, réglage « max », une passe).
  const [style, setStyle] = useState<StudioStyle | null>(null);
  const restyle = Boolean(style);
  const model: GenjutsuModel = restyle ? "max" : chosenModel;
  // Qualités du modèle choisi : B-Effect ne rend qu'en 720p.
  const qualities = swapModelQualities(model).filter((q) => STUDIO_QUALITIES.includes(q));
  const quality: SwapQuality = qualities.includes(chosenQuality) ? chosenQuality : DEFAULT_SWAP_QUALITY;
  // Réglages hors de l'abonnement du compte (voir plan-access.ts).
  const planNames = t.creditsPage.subscriptions.plans;
  const allowed = (s: GenjutsuSettings, f = false) => planAllows(plan, swapTypicalCredits(s, f));
  const offLabel = plan ? fmt(t.studio.planExcluded, { plan: planLabel(plan, planNames) }) : "";
  const fidelity = chosenFidelity && !restyle && model === "max" && allowed({ model, quality, restyle }, true);
  const settings = { model, quality, restyle };
  const planOff = !allowed(settings, fidelity);
  const planNote =
    plan && planOff
      ? (() => {
          const typical = swapTypicalCredits(settings, fidelity);
          const next = planCovering(typical);
          const vars = { plan: planLabel(plan, planNames), cost: typical };
          return next
            ? fmt(t.generateErrors.planExcluded, { ...vars, next: planLabel(next, planNames) })
            : fmt(t.generateErrors.planExcludedTop, vars);
        })()
      : null;
  // Le prompt unique : qui remplace qui et toute autre demande, reformulé
  // côté serveur (voir planSwapCast).
  const [prompt, setPrompt] = useState("");
  // Plan prêt choisi : son clip tient lieu de vidéo, ses personnes fixent
  // qui chaque personnage remplace.
  const [preset, setPreset] = useState<StudioPreset | null>(null);
  // Un seul moteur, une seule méthode (voir startSwap), d'un à trois
  // personnages.
  const engine: SwapEngine = "genjutsu";
  const available = engines.includes(engine);
  // 8 images au plus (limite de Higgsfield) ; plan prêt : une par personne.
  // Restyle : 5 images de personnage au plus, facultatives.
  const maxImages = preset ? preset.people.length : restyle ? RESTYLE_MAX_IMAGES : GENJUTSU_MAX_IMAGES;
  // Restyle (style choisi) : les images sont facultatives.
  const imagesReady = restyle ? true : preset ? images.length >= preset.people.length : images.length > 0;
  // Personnages facturés (une fiche chacun) : connus d'avance pour un plan
  // prêt ; sinon au plus un par image, trois au plus. Le serveur débite la
  // distribution retenue, jamais plus que ce prix affiché.
  const castCount = preset ? preset.people.length : Math.min(SWAP_MAX_CHARACTERS, Math.max(1, images.length));
  const castKnown = Boolean(preset) || images.length <= 1;

  const [phase, setPhase] = useState<Phase>(
    resume ? { kind: "generating", job: resume.job, id: resume.id } : { kind: "idle" },
  );
  const [active, setActive] = useState<Active | null>(resume ?? null);
  // Onglet de droite : l'historique s'il y a déjà des vidéos, sinon les exemples.
  const [tab, setTab] = useState<"history" | "examples" | "how">(history.length ? "history" : "examples");

  const resultEnd = useRef<HTMLElement>(null);
  // Appel API en cours (quelques secondes) : empêche le double-clic.
  const [launching, setLaunching] = useState(false);
  // Notification éphémère après un lancement réussi.
  const [launched, setLaunched] = useState(false);
  // Questions de l'aperçu gratuit : les réponses, et si c'est réglé.
  const [answers, setAnswers] = useState(savedAnswers);
  const [asked, setAsked] = useState(savedAnswers !== null);
  function answer(given: OnboardingAnswers | null) {
    setAsked(true);
    if (!given) return;
    setAnswers(given);
    void finishOnboarding(given);
  }
  const started = phase.kind !== "idle";
  // Secondes lues du clip, ou du passage choisi dans la fenêtre de découpe :
  // 30 s en B-Effect, 15 s en B-Effect 2.0. Même calcul que le serveur (voir
  // startSwap).
  const maxSeconds = swapModelMaxSeconds(model);
  const durationKnown = Number.isFinite(video?.seconds);
  const clipSeconds = durationKnown ? keptSeconds(video!, maxSeconds) : NaN;
  const seconds = durationKnown
    ? Math.max(1, Math.round(clipSeconds))
    : maxSeconds;
  const cost = swapCredits(seconds, engine, undefined, castCount, settings, false, fidelity);
  // Durée illisible dans le navigateur : le serveur mesure le clip et refuse
  // lui-même faute de crédits ; on ne bloque ici que sous le prix le plus bas.
  const gate = durationKnown
    ? cost
    : swapCredits(1, engine, undefined, castCount, settings, false, fidelity);
  const ready = Boolean(video) && imagesReady;
  // Connecté mais à court de crédits : « Générer » mène aux packs.
  const short = !guest && ready && credits < gate && !payAsYouGo;
  // Paiement à l'usage : ce que la carte paiera, annoncé avant de lancer.
  const byCard = !guest && ready && credits < gate && payAsYouGo;
  // Aperçu gratuit : proposé à qui n'a pas de quoi payer la vidéo. Un style ne
  // tourne que sur B-Effect 2.0, l'aperçu non.
  const canTry = trial === "available" && !restyle && !preset && (guest || wantsTrial || (!byCard && credits < gate));
  // L'aperçu passe toujours en B-Effect 720p : l'abonnement ne le bloque pas.
  const canSend = available && !launching && !restoring && ready && (canTry || !planOff);

  // Lancement, fin ou erreur : le rendu suivi revient à l'écran (sur mobile,
  // il est sous le formulaire).
  useEffect(() => {
    if (phase.kind === "idle") return;
    resultEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [phase.kind]);

  // Suivi du remplacement actif. Sans webhook joignable, c'est aussi ce suivi
  // qui le fait avancer.
  useEffect(() => {
    if (!active) return;
    const { id, job } = active;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + pollTimeoutMs(job);

    const finish = (next: Phase) => {
      setPhase(next);
      setActive(null);
      router.refresh(); // crédits à jour dans l'en-tête
    };

    async function tick() {
      const res = await getGeneration(id);
      if (stopped) return;
      if (res.error !== undefined) return finish({ kind: "error", message: res.error });

      const view = res.data;
      if (view.status === "completed" && view.mediaUrl) {
        return finish({ kind: "done", job, id, view });
      }
      if (view.status === "failed") {
        return finish({ kind: "error", message: view.error ?? t.studio.failed });
      }
      setPhase({ kind: "generating", job, id, view });
      if (Date.now() > deadline) return finish({ kind: "error", message: t.studio.tooLong });
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    }

    timer = setTimeout(tick, resume?.id === id ? 0 : POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, resume, router, t]);

  // Projet courant gardé dans le navigateur, pour la connexion ou le détour
  // par la page Crédits.
  const everHadVideo = useRef(false);
  async function keepDraft() {
    const draftFile = (f: SwapFile): DraftFile => ({
      file: f.file,
      path: f.path || undefined,
      seconds: f.seconds,
      start: f.start,
      length: f.length,
    });
    // Chaque fichier est gardé lui-même, ou par son chemin s'il vient de la
    // bibliothèque.
    const kept = (f: SwapFile) => Boolean(f.file || f.path);
    if (!video || !kept(video) || !images.every(kept)) return false;
    return saveDraft({
      video: draftFile(video),
      images: images.map(draftFile),
      decor: null,
      mode: "replace",
      styleId: style?.id,
      model: chosenModel,
      quality,
      fidelity: chosenFidelity,
      instructions: prompt,
      length: null,
    });
  }

  // Style d'un brouillon : il revient s'il est encore au catalogue.
  const restoreStyle = useEffectEvent((styleId?: string) => {
    setStyle(styles.find((s) => s.id === styleId) ?? null);
  });

  // Projet préparé avant la connexion (ou avant un achat de crédits) : il
  // revient tel quel, ses fichiers envoyés au passage.
  const startPath = startImage?.path;
  const startUrl = startImage?.previewUrl;
  useEffect(() => {
    // Un projet déjà à l'écran n'est pas remplacé par sa copie.
    if (!userId || resume || everHadVideo.current) return;
    let cancelled = false;
    const start = startPath && startUrl ? { path: startPath, previewUrl: startUrl } : null;
    (async () => {
      const draft = await loadDraft();
      if (cancelled) return;
      if (!draft) {
        if (start) setImages([start]);
        return;
      }
      setRestoring(true);
      try {
        const restore = async (d: DraftFile): Promise<SwapFile | null> => {
          const file = d.file;
          const path = d.path ?? (file ? await uploadSwapFile(supabase, userId, file) : null);
          if (!path) return null;
          // Fichier de la bibliothèque : son aperçu est une URL signée.
          const previewUrl = file
            ? URL.createObjectURL(file)
            : (await supabase.storage.from(SWAP_INPUTS_BUCKET).createSignedUrl(path, 60 * 60)).data?.signedUrl;
          if (!previewUrl) return null;
          return { path, previewUrl, seconds: d.seconds, start: d.start, length: d.length, file };
        };
        const restored = await restore(draft.video);
        // Anciens brouillons : images rangées personnage par personnage.
        const draftImages =
          draft.images ?? draft.characters?.flatMap((c) => [c.image, ...c.extras]) ?? [];
        const imgs = await Promise.all(draftImages.slice(0, GENJUTSU_MAX_IMAGES).map(restore));
        if (cancelled || !restored || imgs.some((f) => !f)) return;
        const restoredImages = imgs as SwapFile[];
        setVideo(restored);
        setImages(start ? [start] : restoredImages);
        restoreStyle(draft.styleId);
        setModel(draft.model ?? DEFAULT_GENJUTSU_MODEL);
        // Un brouillon en 480p (qualité retirée du studio) repart en 720p.
        setQuality(
          draft.quality && STUDIO_QUALITIES.includes(draft.quality)
            ? draft.quality
            : draft.hd
              ? "1080p"
              : DEFAULT_SWAP_QUALITY,
        );
        setFidelity(draft.fidelity);
        setPrompt(draft.instructions);
        // Fichiers désormais dans le stockage : un prochain retour ne les
        // renvoie pas.
        await saveDraft({
          ...draft,
          video: { ...draft.video, path: restored.path },
          characters: undefined,
          images: draftImages
            .slice(0, GENJUTSU_MAX_IMAGES)
            .map((d, i) => ({ ...d, path: restoredImages[i].path })),
          decor: null,
        });
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, resume, supabase, startPath, startUrl]);

  // Clip retiré : le projet gardé s'efface. Pas à l'ouverture de la page, où le
  // clip n'est pas encore revenu.
  useEffect(() => {
    if (video) everHadVideo.current = true;
    else if (everHadVideo.current) clearDraft();
  }, [video]);


  // Reprendre une démo : son clip entre dans le studio comme s'il venait
  // d'être déposé, il ne reste qu'à ajouter son personnage.
  async function recreateDemo({ url, name }: { url: string; name: string }) {
    const res = await fetch(url).catch(() => null);
    if (!res?.ok) return false;
    const file = new File([await res.blob()], `${name}.mp4`, { type: "video/mp4" });
    const previewUrl = URL.createObjectURL(file);
    const [seconds, path] = await Promise.all([
      readDuration(previewUrl),
      userId ? uploadSwapFile(supabase, userId, file) : "",
    ]);
    if (path === null) {
      URL.revokeObjectURL(previewUrl);
      return false;
    }
    if (video) URL.revokeObjectURL(video.previewUrl);
    setVideo({ path, previewUrl, seconds, start: 0, file });
    setPreset(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }

  // Reprendre un rendu : son clip (avec le passage gardé), ses images, son
  // prompt et ses réglages reviennent dans le studio, prêts à relancer.
  async function reuse(item: SwapHistoryItem) {
    const source = item.source;
    if (source) {
      const seconds = await readDuration(source.url);
      setVideo((current) => {
        if (current) URL.revokeObjectURL(current.previewUrl);
        return { path: source.path, previewUrl: source.url, seconds, start: source.start, length: source.seconds };
      });
      setPreset(null);
    }
    setImages(item.refs.map((r) => ({ path: r.path, previewUrl: r.url })));
    // Rendu Restyle : son style revient s'il est encore au catalogue.
    const itemStyle = item.restyle ? styles.find((s) => s.id === item.restyle!.id) : undefined;
    setStyle(itemStyle ?? null);
    setModel(item.settings.model);
    setQuality(STUDIO_QUALITIES.includes(item.settings.quality) ? item.settings.quality : DEFAULT_SWAP_QUALITY);
    setFidelity(item.fidelity);
    setPrompt(item.prompt);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Lien vers une démo du fil (?reel=…) : l'onglet Exemples l'ouvre.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("reel")) return;
    const timer = setTimeout(() => setTab("examples"), 0);
    return () => clearTimeout(timer);
  }, []);

  // « Réutiliser » depuis l'historique : le rendu demandé est repris une fois.
  const reuseOnOpen = useEffectEvent(async () => {
    const item = history.find((h) => h.id === reuseId);
    if (!item) return;
    await reuse(item);
    router.replace("/dashboard/generate", { scroll: false });
  });
  useEffect(() => {
    if (!reuseId) return;
    const timer = setTimeout(reuseOnOpen, 0);
    return () => clearTimeout(timer);
  }, [reuseId]);

  // À court de crédits : le projet est gardé, direction les packs, avec ce
  // qui manque.
  async function goPay(missing: number) {
    await keepDraft();
    router.push(`/dashboard/credits?need=${Math.max(1, missing)}#packs`);
  }

  // Aperçu gratuit : un vrai rendu de quelques secondes. Le projet est gardé,
  // pour lancer ensuite la vidéo complète.
  async function launchTrial() {
    if (!canSend || !video) return;
    setLaunching(true);
    try {
      await keepDraft();
      const res = await startSwap({
        videoPath: video.path,
        characters: [],
        photos: images.map((f) => f.path),
        instructions: prompt.trim() || undefined,
        start: video.start ?? 0,
        trial: true,
      });
      router.refresh();
      if (res.error !== undefined) {
        setPhase({ kind: "error", message: res.error });
        return;
      }
      const job: Job = { aspectRatio: res.data.aspectRatio, durationSeconds: res.data.durationSeconds, trial: true };
      setPhase({ kind: "generating", job, id: res.data.generationId });
      setActive({ id: res.data.generationId, job });
    } finally {
      setLaunching(false);
    }
  }

  // « Débloquer » sous un aperçu : la vidéo complète part si le solde suffit,
  // sinon direction les crédits, avec ce qui manque.
  async function unlock() {
    if (video && imagesReady) return launch(true);
    // Page rechargée entre-temps : le projet reviendra de lui-même.
    router.push("/dashboard/credits#packs");
  }

  async function launch(full = false) {
    if (!canSend || !video) return;
    if (canTry && !guest && !full) return launchTrial();
    // Visiteur : le projet est gardé, la connexion d'abord.
    if (guest) {
      await keepDraft();
      router.push(`/login?next=${encodeURIComponent(`/dashboard/generate${canTry ? "?trial=1" : ""}`)}&from=studio`);
      return;
    }
    if (short) {
      await goPay(gate - credits);
      return;
    }
    setLaunching(true);
    try {
      const res = await startSwap({
        videoPath: video.path,
        presetId: preset?.id,
        ...(preset
          ? { characters: images.slice(0, preset.people.length).map((f) => ({ imagePath: f.path })) }
          : { characters: [], photos: images.map((f) => f.path) }),
        model,
        quality,
        vessel: fidelity,
        ...(restyle && style && { restyle: { presetId: style.id } }),
        instructions: prompt.trim() || undefined,
        // Passage choisi dans la fenêtre de découpe ; sans lui, le clip entier.
        ...(!preset && video.length !== undefined && { start: video.start ?? 0, seconds: video.length }),
      });
      if (res.error !== undefined) {
        if (res.needCredits !== undefined) {
          await goPay(res.needCredits - credits);
          return;
        }
        setPhase({ kind: "error", message: res.error });
        return;
      }
      clearDraft();
      router.refresh();
      setTab("history");
      setLaunched(true);
      setTimeout(() => setLaunched(false), 4000);
    } finally {
      setLaunching(false);
    }
  }

  // Ctrl/⌘ + Entrée lance le rendu.
  const onShortcut = useEffectEvent(() => launch());
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onShortcut();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function cancel() {
    if (phase.kind !== "generating" || !phase.id || !window.confirm(t.studio.cancelConfirm)) return;
    const { id, job } = phase;
    const res = await cancelSwap(id);
    if (res.error !== undefined) {
      // Déjà au montage : le suivi continue jusqu'à la vidéo.
      window.alert(res.error);
      return;
    }
    setActive(null);
    // Plan refait annulé : la vidéo d'avant reste.
    const latest = await getGeneration(id);
    router.refresh();
    setPhase(
      latest.data?.status === "completed" && latest.data.mediaUrl
        ? { kind: "done", job, id, view: latest.data }
        : { kind: "error", message: t.studio.cancelled },
    );
  }

  async function redo(index: number) {
    if (phase.kind !== "done") return;
    const id = phase.id;
    const res = await redoSwapShot({ generationId: id, index });
    router.refresh();
    if (res.error !== undefined) {
      setPhase({ kind: "error", message: res.error });
      return;
    }
    setPhase({ kind: "generating", job: res.data, id });
    setActive({ id, job: res.data });
  }

  // Prix affiché dans le bouton : le plus bas possible, connu une fois le clip
  // découpé (voir swapCredits) ; borne haute si la durée est illisible.
  const costLabel = durationKnown && castKnown ? String(cost) : `≤ ${cost}`;

  const modelName = (m: GenjutsuModel) => (m === "max" ? t.studio.modelMax : t.studio.modelStandard);
  const modelTagline = (m: GenjutsuModel) => (m === "max" ? t.studio.modelMaxTagline : t.studio.modelStandardTagline);
  const rate = (r: number) => fmt(t.studio.perSecond, { rate: r.toLocaleString(locale) });

  // La barre du studio : les deux dépôts et le prompt (SwapInput), puis les
  // réglages en pastilles et le seul bouton rose, prix compris.
  const composer = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        launch();
      }}
      className={sb.wrap}
    >
      <h1 className="sr-only">{t.studio.createTitle}</h1>
      <SwapInput
        userId={userId}
        video={video}
        onVideo={(file) => {
          setVideo(file);
          // Autre clip : un plan prêt laisse la place au clip déposé.
          if (file?.path !== video?.path && preset) setPreset(null);
        }}
        images={images}
        onImages={setImages}
        maxImages={maxImages}
        imagesOptional={restyle}
        canTrim={!preset}
        maxSeconds={preset ? preset.seconds : maxSeconds}
        prompt={prompt}
        onPrompt={setPrompt}
        pills={
          <>
            {/* Un style ne tourne que sur B-Effect 2.0 : le moteur est alors fixé. */}
            <BarMenu
              icon={<Sparkles className={sb.accentIcon} />}
              label={modelName(model)}
              title={t.studio.modelLabel}
              disabled={restyle}
            >
              {(close) =>
                GENJUTSU_MODELS.map((m) => (
                  <BarOption
                    key={m}
                    selected={model === m}
                    title={modelName(m)}
                    detail={modelTagline(m)}
                    aside={allowed({ model: m, quality, restyle }, fidelity) ? rate(swapMethodRate({ model: m, quality, restyle }, fidelity)) : offLabel}
                    disabled={!allowed({ model: m, quality, restyle }, fidelity)}
                    onSelect={() => {
                      setModel(m);
                      close();
                    }}
                  />
                ))
              }
            </BarMenu>
            {styles.length > 0 && (
              <StyleMenu
                styles={styles}
                value={style}
                onChange={(next) => {
                  setStyle(next);
                  if (next) setImages((list) => list.slice(0, RESTYLE_MAX_IMAGES));
                }}
                label={t.studio.styleLabel}
                title={t.studio.styleSelect}
                noneLabel={t.studioBar.styleNone}
                disabled={!restyle && !allowed({ model: "max", quality, restyle: true })}
              />
            )}
            {/* B-Effect ne rend qu'en 720p : le menu n'a alors rien à choisir. */}
            <BarMenu label={quality} title={t.studio.qualityLabel} disabled={qualities.length < 2}>
              {(close) =>
                qualities.map((q) => (
                  <BarOption
                    key={q}
                    selected={quality === q}
                    title={q}
                    aside={allowed({ model, quality: q, restyle }, fidelity) ? rate(swapMethodRate({ model, quality: q, restyle }, fidelity)) : offLabel}
                    disabled={!allowed({ model, quality: q, restyle }, fidelity)}
                    onSelect={() => {
                      setQuality(q);
                      close();
                    }}
                  />
                ))
              }
            </BarMenu>
          </>
        }
        action={
          // Le prix est dans le bouton : rien d'autre à lire avant de lancer.
          <button
            type="submit"
            disabled={!canSend}
            title={
              video && !canTry ? fmt(t.studio.costFrom, { cost, credits: plural(cost, t.common.credit, t.common.credits) }) : undefined
            }
            className={`btn btn-accent ${sb.generate}`}
          >
            <span className={sb.generateLabel}>
              {launching && <Loader2 className="animate-spin" />}
              {canTry ? t.trial.launch : t.studio.launch}
            </span>
            <span className={sb.price}>
              {canTry ? (
                fmt(t.trial.free, { s: TRIAL_SECONDS })
              ) : (
                <>
                  <Coins aria-hidden />
                  {video ? costLabel : rate(swapMethodRate(settings, fidelity))}
                </>
              )}
            </span>
          </button>
        }
      />

      {/* Ce qu'il faut savoir avant de lancer, sous la barre. */}
      {(restoring || canTry || trial === "full" || short || byCard || planNote) && (
        <div className={sb.notes}>
          {restoring && <p>{t.studio.restoring}</p>}
          {canTry && <p>{fmt(t.trial.note, { s: TRIAL_SECONDS })}</p>}
          {canTry && !guest && ready && !planOff && (
            <button type="button" onClick={() => launch(true)} className="underline underline-offset-4">
              {fmt(t.trial.skip, { cost: costLabel })}
            </button>
          )}
          {planNote && !canTry && <p className={sb.danger}>{planNote}</p>}
          {trial === "full" && (guest || credits < gate) && <p>{t.trial.full}</p>}
          {short && !canTry && <p className={sb.danger}>{fmt(t.studio.notEnoughCredits, { n: gate - credits })}</p>}
          {byCard && (
            <p>
              {fmt(t.studio.payByCard, {
                n: gate - credits,
                price: formatPrice(usageCharge(gate - credits).amount, INTL_LOCALES[locale]),
              })}
            </p>
          )}

        </div>
      )}
    </form>
  );

  // Le rendu suivi est affiché en tête, pas une seconde fois dans l'historique.
  const shownId = phase.kind === "generating" || phase.kind === "done" ? phase.id : null;
  const pastItems = history.filter((item) => item.id !== shownId);

  // Le générateur, large et centré ; dessous, sur toute la largeur, le rendu
  // en cours puis les onglets (historique, exemples, démo).
  return (
    <>
    {launched && (
      <div className="fixed inset-x-0 top-4 z-50 flex justify-center animate-fade-up pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black shadow-[0_20px_50px_-15px_rgb(0_0_0/0.7)]">
          <Check className="size-4" />
          {t.studio.launched}
        </div>
      </div>
    )}
    <div className={L.page}>
      <div className="relative z-20 animate-fade-up">{composer}</div>

      <section ref={resultEnd} className={`${L.below} scroll-mt-24 space-y-3`}>
        {started && (
          <Result
            phase={phase}
            credits={credits}
            sourcePreview={video?.previewUrl}
            characterPreview={images[0]?.previewUrl}
            prompt={prompt}
            references={{
              clip: video ? { path: video.path, url: video.previewUrl } : undefined,
              refs: images.map((img) => ({ path: img.path, url: img.previewUrl })),
              decor: undefined,
            }}
            onReset={() => setPhase({ kind: "idle" })}
            onRedo={redo}
            onCancel={cancel}
            onUnlock={unlock}
            unlockCost={video ? costLabel : undefined}
            answers={answers}
            onAnswer={asked ? undefined : answer}
            offer={
              paymentsEnabled && !payAsYouGo && (!video || credits < gate) ? (
                <TrialOffer
                  plan={(video && planForVideo(gate, swapTypicalCredits(settings, fidelity))) || WELCOME_PLAN}
                  cost={video ? costLabel : undefined}
                  keepDraft={keepDraft}
                  onAllOffers={() => (video ? goPay(gate - credits) : router.push("/dashboard/credits#packs"))}
                />
              ) : undefined
            }
          />
        )}
        {/* Les onglets posés sur la page, sans cadre autour : chaque rendu
            est déjà sa propre carte. */}
        <div className="animate-fade-up">
          <PanelTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "history", label: t.studio.tabHistory, icon: History },
              { value: "examples", label: t.studio.tabExamples, icon: Film },
              { value: "how", label: t.studio.tabHow, icon: CirclePlay },
            ]}
          />
          <div className="mt-4">
            {tab === "history" &&
              (pastItems.length > 0 ? (
                <HistoryList items={pastItems} onReuse={reuse} />
              ) : (
                <p className="panel py-16 text-center text-sm text-muted">{t.studio.historyNone}</p>
              ))}
            {tab === "examples" && (
              <div className="panel p-4 sm:p-6">
                <ExamplesPanel onRecreate={recreateDemo} />
              </div>
            )}
            {tab === "how" && <HistoryEmpty />}
          </div>
        </div>
      </section>
    </div>
    </>
  );
}

function Result({
  phase,
  credits,
  sourcePreview,
  characterPreview,
  prompt = "",
  references,
  onReset,
  onRedo,
  onCancel,
  onUnlock,
  unlockCost,
  answers,
  onAnswer,
  offer,
}: {
  phase: Exclude<Phase, { kind: "idle" }>;
  credits: number;
  // Aperçus locaux (blob:) du clip et du personnage en cours : pendant le
  // rendu, le clip joue tamisé et la photo du personnage annonce ce qui est
  // en train de naître. Absents à la reprise d'un rendu après rechargement.
  sourcePreview?: string;
  characterPreview?: string;
  // Ce qui a servi au rendu, affiché une fois la vidéo prête : le prompt
  // et les références (clip, images, lieu).
  prompt?: string;
  references?: Pick<SwapHistoryItem, "clip" | "refs" | "decor">;
  onReset: () => void;
  // Refait une séquence d'un remplacement terminé.
  onRedo: (index: number) => void;
  onCancel: () => Promise<void>;
  // Aperçu gratuit terminé : lancer la vidéo complète, et son prix.
  onUnlock: () => void;
  unlockCost?: string;
  // Questions posées pendant l'aperçu (absent : déjà réglées), et réponses.
  answers: OnboardingAnswers | null;
  onAnswer?: (answers: OnboardingAnswers | null) => void;
  // Offre à la place du lancement, faute de crédits.
  offer?: React.ReactNode;
}) {
  const { t, locale } = useI18n();
  const [cancelling, setCancelling] = useState(false);

  // Scène du rendu, au style de la landing : l'image à gauche, à droite le
  // titre en deux temps, la fabrication (chrono, étapes) puis les actions.
  if (phase.kind === "error") {
    return (
      <section className={`${R.card} animate-fade-up`}>
        <div className="flex flex-col items-start gap-5 p-6 sm:p-8">
          <div role="alert" className="flex max-w-xl items-start gap-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <p>{phase.message}</p>
          </div>
          <button type="button" onClick={onReset} className="btn btn-primary">
            <RefreshCw />
            {t.studio.newVideo}
          </button>
        </div>
      </section>
    );
  }

  const making = phase.kind === "generating";
  // Pas pendant le montage : trop tard, la vidéo arrive.
  // Ni un aperçu gratuit : l'essai est déjà engagé.
  const trial = phase.job.trial === true;
  const asking = making && trial ? onAnswer : undefined;
  const cancellable = making && !trial && Boolean(phase.id) && phase.view?.stage !== "assembling";
  // Ambiance : la vidéo (ou le clip pendant la fabrication), très floue,
  // éclaire toute la carte.
  const ambient = phase.kind === "done" ? phase.view.mediaUrl : sourcePreview;
  const settings = phase.kind === "done" ? phase.view.settings : undefined;

  return (
    <section data-quiet-offers={trial ? "" : undefined} className={`${R.card} animate-fade-up`}>
      {ambient && (
        <video key={ambient} src={ambient} muted loop autoPlay playsInline aria-hidden className={R.ambient} />
      )}
      <span aria-hidden className={R.veil} />
      <div className={R.grid}>
        <div className="min-w-0">
          <ResultStage
            // Nouvelle scène par rendu : le fondu rejoue pour chaque vidéo.
            key={phase.id}
            aspectRatio={phase.job.aspectRatio}
            mediaUrl={phase.kind === "done" ? phase.view.mediaUrl : undefined}
            backdrop={sourcePreview}
            overlay={
              making && (
                <div className={R.making}>
                  {characterPreview && (
                    // Aperçu local (blob:) : pas d'optimisation Next.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={characterPreview} alt="" className={R.portrait} />
                  )}
                  <span aria-hidden className={R.scan} />
                </div>
              )
            }
          />
        </div>

        <aside className={`${R.side} ${asking ? R.asking : ""}`}>
          <div>
            <p className="eyebrow">{trial ? t.trial.badge : making ? t.studio.makingEyebrow : t.studio.doneEyebrow}</p>
            <h2 className={`${R.title} mt-3`}>
              {making ? t.studio.makingTop : trial ? t.trial.doneTop : t.studio.doneTop}{" "}
              <em>{making ? t.studio.makingBottom : trial ? t.trial.doneBottom : t.studio.doneBottom}</em>
            </h2>
            {trial && !making && (
              <>
                {answers && <p className="mt-3 font-semibold">{objectiveLine(t.welcome, locale, answers)}</p>}
                <p className="mt-3 text-sm text-white/75">{t.trial.doneText}</p>
              </>
            )}
          </div>

          {making ? (
            <>
              <Process phase={phase} compact={Boolean(asking)} />
              {asking && <TrialQuestions onDone={asking} />}
            </>
          ) : (
            <>
              <ul className={R.facts}>
                <li>{fmt(t.videos.seconds, { seconds: phase.job.durationSeconds })}</li>
                {settings?.quality && <li>{settings.quality}</li>}
                <li>{phase.job.aspectRatio}</li>
                {settings?.model && <li>{settings.model === "max" ? t.studio.modelMax : t.studio.modelStandard}</li>}
              </ul>
              {phase.view.unreplaced > 0 && (
                <p className={R.note}>
                  {fmt(t.studio.incomplete, {
                    done: phase.view.shotsTotal - phase.view.unreplaced,
                    total: phase.view.shotsTotal,
                  })}
                </p>
              )}
              {phase.view.notice && <p className={R.note}>{phase.view.notice}</p>}
              {/* Aperçu gratuit : la suite (lancer la vidéo) passe avant le rappel. */}
              {!trial && (
                <div className={R.block}>
                  <p className={R.label}>{t.studio.yourPrompt}</p>
                  <PromptText prompt={prompt} />
                </div>
              )}
              {!trial && references && (references.clip || references.refs.length > 0 || references.decor) && (
                <div className={R.block}>
                  <p className={R.label}>{t.studio.references}</p>
                  <RefStrip item={references} />
                </div>
              )}
              {phase.view.parts.length > 1 && (
                <details className={R.redo}>
                  <summary>{phase.view.engine === "genjutsu" ? t.studio.redoSequenceTitle : t.studio.redoTitle}</summary>
                  {phase.view.parts.map((part, i) => {
                    const sequence = phase.view.engine === "genjutsu";
                    const cost = swapShotCredits(part.seconds, phase.view.engine, phase.view.settings, phase.view.face);
                    return (
                      <button
                        key={i}
                        type="button"
                        disabled={credits < cost}
                        onClick={() => onRedo(i)}
                        title={fmt(sequence ? t.studio.redoSequence : t.studio.redo, {
                          n: i + 1,
                          cost,
                          credits: plural(cost, t.common.credit, t.common.credits),
                        })}
                        className={part.flagged ? R.flagged : undefined}
                      >
                        <span className="min-w-0 truncate">
                          {fmt(sequence ? t.studio.sequence : t.studio.shot, { n: i + 1 })} · {part.start.toFixed(1)}–
                          {(part.start + part.seconds).toFixed(1)} s{part.flagged && ` · ${part.reason ?? t.studio.shotFlagged}`}
                        </span>
                        <span className="flex shrink-0 items-center gap-1 tabular-nums opacity-70">
                          <RefreshCw className="size-3.5" />
                          {cost}
                        </span>
                      </button>
                    );
                  })}
                </details>
              )}
            </>
          )}

          <div className={R.actions}>
            {phase.kind === "done" && trial && (
              <>
                {offer ?? (
                  <button type="button" onClick={onUnlock} className="btn btn-accent">
                    <Sparkles />
                    {t.trial.unlock}
                    {unlockCost && (
                      <span className="inline-flex items-center gap-1 tabular-nums opacity-85">
                        <Coins aria-hidden />
                        {unlockCost}
                      </span>
                    )}
                  </button>
                )}
                <a href={phase.view.downloadUrl ?? phase.view.mediaUrl} className="btn btn-secondary">
                  <Download />
                  {t.trial.download}
                </a>
              </>
            )}
            {phase.kind === "done" && !trial && (
              <>
                <a href={phase.view.downloadUrl ?? phase.view.mediaUrl} className="btn btn-primary">
                  <Download />
                  {t.studio.download}
                </a>
                <Link href="/dashboard/planning" title={t.shell.navHint.planning} className="btn btn-secondary">
                  <CalendarClock />
                  {t.shell.nav.planning}
                </Link>
              </>
            )}
            {cancellable && (
              <button
                type="button"
                disabled={cancelling}
                onClick={async () => {
                  setCancelling(true);
                  await onCancel().finally(() => setCancelling(false));
                }}
                className="btn btn-secondary"
              >
                <X />
                {t.studio.cancel}
              </button>
            )}
            {!making && (
              <button type="button" onClick={onReset} className="btn btn-ghost">
                <RefreshCw />
                {t.studio.newVideo}
              </button>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

// Fabrication en cours : un chrono, une barre (remplie quand l'avancée est
// connue, sinon un trait qui court), le délai annoncé, et les quatre étapes
// qui se cochent l'une après l'autre.
// compact : sans les étapes, quand des questions suivent.
function Process({ phase, compact }: { phase: Extract<Phase, { kind: "generating" }>; compact?: boolean }) {
  const { t } = useI18n();
  const view = phase.view;
  // Passé le délai annoncé depuis que le créateur regarde ce rendu, on le dit
  // plutôt que de répéter la même estimation.
  const minutes = genjutsuMinutes(phase.job.durationSeconds) * (phase.job.vessel ? 2 : 1);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [phase.id]);
  const late = elapsed > minutes * 60;
  const assembling = view?.stage === "assembling";

  // Avancée connue : images clés puis plans (Kling), ou séquences (B-Effect).
  let progress: number | null = null;
  let label = t.studio.swapping;
  if (assembling) {
    label = t.studio.assembling;
  } else if (view && view.engine === "kling" && view.shotsTotal > 0) {
    const keyframes = view.framesDone < view.shotsTotal;
    const done = keyframes ? view.framesDone : view.shotsDone;
    progress = (done / view.shotsTotal / 2 + (keyframes ? 0 : 0.5)) * 100;
    label = `${keyframes ? t.studio.keyframes : t.studio.shots} · ${done}/${view.shotsTotal}`;
  } else if (view?.engine === "genjutsu" && view.shotsTotal > 1) {
    progress = (view.shotsDone / view.shotsTotal) * 100;
    label = `${t.studio.sequences} · ${view.shotsDone}/${view.shotsTotal}`;
  }
  const hint = late ? t.studio.lateHint : view?.engine === "genjutsu" ? fmt(t.studio.genjutsuHint, { minutes }) : t.studio.progressHint;
  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  // Étapes : images et mouvements sont prêts au lancement ; le remplacement
  // tourne jusqu'au montage, qui tourne jusqu'à la vidéo finie.
  const steps = t.landing.mockSteps;
  const state = (i: number) => (i < 2 ? "done" : i === 2 ? (assembling ? "done" : "now") : assembling ? "now" : "todo");

  return (
    <div className="grid gap-4">
      <div>
        <p className={R.clock}>
          <b>{clock}</b>
          <span>{t.studio.elapsed}</span>
        </p>
        <p className="mt-1 text-sm font-medium">{label}</p>
      </div>
      <div className={R.bar}>
        {progress === null ? <span className={R.run} /> : <span className={R.fill} style={{ width: `${Math.max(progress, 4)}%` }} />}
      </div>
      <p className={R.hint}>{hint}</p>
      {!compact && <ol className={R.steps}>
        {steps.map((step, i) => {
          const st = state(i);
          return (
            <li key={step} className={`${R.step} ${st === "done" ? R.done : st === "now" ? R.now : ""}`}>
              <span className={R.dot}>{st === "done" ? <Check /> : i + 1}</span>
              {step}
            </li>
          );
        })}
      </ol>}
    </div>
  );
}
