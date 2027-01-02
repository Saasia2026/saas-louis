"use server";

import { fmt } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { connectorUserId } from "@/lib/acting-user";
import {
  SWAP_ENGINES,
  SWAP_INPUTS_BUCKET,
  SWAP_MAX_CHARACTERS,
  GENJUTSU_MAX_IMAGES,
  GENJUTSU_MIN_SECONDS,
  DEFAULT_GENJUTSU_MODEL,
  DEFAULT_SWAP_QUALITY,
  TRIAL_SECONDS,
  RESTYLE_MAX_IMAGES,
  genjutsuSettingsOf,
  isGenjutsuModel,
  isSwapQuality,
  type GenjutsuModel,
  type SwapQuality,
  museSeconds,
  photosPerCharacter,
  swapBackend,
  swapCredits,
  swapModelMaxSeconds,
  swapModelQualities,
  swapShotCredits,
  type AspectRatio,
  type SwapEngine,
} from "@/lib/generation";
import {
  MANNEQUIN_COLORS,
  mannequinSheetPath,
  higgsfieldEnabled,
  listRestyleStyles,
  uploadToHiggsfield,
  type MannequinFigure,
} from "@/lib/higgsfield";
import { presetById } from "@/lib/presets";
import {
  errorMessage,
  isContentRefused,
  isOutOfCredit,
  isRateLimited,
} from "@/lib/predictions";
import { payShortfall } from "@/lib/stripe";
import { trialsPerDay } from "@/lib/trial";
import { createAdminClient } from "@/lib/supabase/admin";
import { currentPlan } from "@/lib/current-plan";
import { planAllows, planCovering, planLabel, swapTypicalCredits } from "@/lib/plan-access";
import { createClient } from "@/lib/supabase/server";

import {
  advanceSwap,
  cancelSwap as cancelSwapGeneration,
  prepareMuseClip,
  probeVideo,
  trimClip,
  trimTrial,
  type SwapMetadata,
  type SwapPart,
} from "@/lib/swap";

// Le clip déposé, envoyé chez Higgsfield tel quel pour Genjutsu : ni découpe
// ni réencodage, Genjutsu lit lui-même les vidéos de téléphone (2026-11-08).
// Muse reçoit, lui, le passage réencodé à la seconde pleine (prepareMuseClip).
// Le dépôt Higgsfield n'accepte que le type video/mp4 (422 sur
// video/quicktime, 2026-11-08) : toute vidéo est déclarée ainsi, le fichier
// restant intact. Un .mov d'iPhone a le même conteneur qu'un .mp4, et
// Genjutsu lit le fichier d'après son contenu.
async function uploadOriginal(url: string) {
  const file = await fetch(url);
  if (!file.ok) throw new Error(`Clip déposé : ${file.status}`);
  return uploadToHiggsfield(await file.arrayBuffer(), "video/mp4");
}

// `needCredits` : refus faute de crédits, avec le prix de ce qui était demandé.
type Result<T> = { data: T; error?: never } | { data?: never; error: string; needCredits?: number };

const INPUT_URL_TTL_SECONDS = 60 * 60;



// Photos déposées par le créateur (URL signées), envoyées chez Higgsfield
// telles quelles.
async function uploadPhotos(urls: string[]) {
  return Promise.all(
    urls.map(async (url) => {
      const file = await fetch(url);
      if (!file.ok) throw new Error(`Photo du personnage : ${file.status}`);
      return uploadToHiggsfield(
        await file.arrayBuffer(),
        file.headers.get("content-type")?.split(";")[0] ?? "image/png",
      );
    }),
  );
}

// Planche d'un mannequin (voir mannequinSheetPath), envoyée chez Higgsfield.
// Introuvable : le remplacement échoue et tout est rendu, plutôt que de
// facturer une passe qui n'aurait pas lieu.
async function uploadMannequinSheet(admin: ReturnType<typeof createAdminClient>, path: string) {
  const { data, error } = await admin.storage.from(SWAP_INPUTS_BUCKET).download(path);
  if (!data) throw new Error(`Planche du mannequin ${path} : ${error?.message ?? "introuvable"}`);
  return uploadToHiggsfield(await data.arrayBuffer(), "image/png");
}

// Remplacement de personnage. Le clip et les photos sont déjà déposés dans
// swap-inputs par le navigateur. On mesure le clip, on le découpe au passage
// choisi, on débite, puis le passage passe par le modèle choisi : Muse Video
// 2.0 (B-Effect) ou Genjutsu Light (B-Effect 2.0), une fois par défaut, ou
// deux en haute fidélité (B-Effect 2.0 seulement), où les personnes
// deviennent d'abord des mannequins neutres, puis les mannequins les
// personnages (voir advanceParts dans swap.ts). Un à huit personnages.
export async function startSwap(input: {
  videoPath: string;
  // Chaque personnage, ses autres photos (visage, profil…) et qui il
  // remplace (facultatif s'il est seul).
  characters: { imagePath: string; extraPaths?: string[]; target?: string }[];
  // Images en vrac du prompt unique (@image1 = la première…), à la place de
  // `characters` : les photos sont groupées par le créateur.
  photos?: string[];
  // Plan prêt (voir presets.ts) : son clip tient lieu de videoPath, et qui
  // chaque personnage remplace vient de lui.
  presetId?: string;
  // Rendu en 1080p (ancien réglage, remplacé par `quality`).
  hd?: boolean;
  // B-Effect (standard, Muse) ou B-Effect 2.0 (max, Genjutsu Light), et
  // qualité du rendu (720p seulement en B-Effect).
  model?: GenjutsuModel;
  quality?: SwapQuality;
  // Haute fidélité : méthode du mannequin, deux passes, au double du prix
  // (B-Effect 2.0 seulement).
  vessel?: boolean;
  // Changement de décor : photo du lieu déposée par le créateur. B-Effect
  // (Muse) y met l'arrière-plan en place ; B-Effect 2.0 (Genjutsu)
  // reconstruit la scène dedans (Motion Transfer). Absente : le décor du clip
  // est gardé, sauf demande écrite du créateur.
  decorImagePath?: string;
  // Onglet « Transfert » : toute la scène est refaite à partir des mouvements
  // (Motion Transfer, Genjutsu seulement), avec ou sans photo de lieu.
  transfer?: boolean;
  // Onglet « Restyle » : tout le clip est refait dans le style choisi
  // (toujours par Genjutsu). Les images deviennent facultatives : sans
  // elles, les personnages du clip sont restylés.
  restyle?: { presetId: string };
  // Consignes libres, facultatives : demandes en plus du remplacement
  // (« transforme la chaise en voiture de sport »), dans la langue du
  // créateur. Vides : seuls les références et les champs remplis comptent.
  instructions?: string;
  // Début du passage gardé, en secondes, pour un clip trop long.
  start?: number;
  // Durée du passage voulue, en secondes (au plus celle du moteur).
  seconds?: number;
  // Aperçu gratuit : TRIAL_SECONDS secondes depuis `start`, B-Effect en 720p,
  // filigrane, une fois par compte (voir trial.ts). Les réglages sont ignorés.
  trial?: boolean;
}): Promise<Result<{ generationId: string; aspectRatio: AspectRatio; durationSeconds: number }>> {
  const t = await getDictionary();
  const errors = t.generateErrors;

  // Appel du connecteur (Claude, ChatGPT…) : utilisateur de son jeton.
  const viaConnector = connectorUserId();
  const userId = viaConnector ?? (await (await createClient()).auth.getClaims()).data?.claims?.sub;
  if (!userId) return { error: t.common.sessionExpired };
  if (!higgsfieldEnabled()) return { error: errors.startFailed };
  const engine: SwapEngine = "genjutsu";
  // L'essai ne se lance que depuis le studio, avec un clip et des photos déposés.
  const trial = input.trial === true;
  if (
    trial &&
    (viaConnector || input.presetId !== undefined || input.restyle || input.decorImagePath || input.transfer ||
      !Array.isArray(input.photos) || !input.photos.length)
  ) {
    return { error: errors.swapFiles };
  }
  // Restyle : le style doit être dans le catalogue du moment ; ce mode
  // n'existe que par Genjutsu (réglage « max »), en une passe.
  const restyleId = typeof input.restyle?.presetId === "string" ? input.restyle.presetId : undefined;
  const restyle = restyleId !== undefined;
  const style = restyle
    ? (await listRestyleStyles().catch(() => [])).find((s) => s.id === restyleId)
    : undefined;
  if (restyle && (!style || input.presetId !== undefined)) return { error: errors.restyleStyle };
  // Restyle : ni photo de lieu ni transfert, le style refait toute l'image.
  const decorImagePath =
    !restyle && typeof input.decorImagePath === "string" ? input.decorImagePath : undefined;
  // Le Restyle et le Motion Transfer (onglet « Transfert ») n'existent que
  // chez Genjutsu : réglage « max » (B-Effect 2.0). La photo de lieu, elle,
  // passe partout : Muse change l'arrière-plan en place, Genjutsu reconstruit
  // la scène dedans (Motion Transfer).
  // L'aperçu gratuit passe toujours en B-Effect 720p.
  const model: GenjutsuModel = trial
    ? DEFAULT_GENJUTSU_MODEL
    : restyle || input.transfer === true 
      ? "max"
      : isGenjutsuModel(input.model)
        ? input.model
        : DEFAULT_GENJUTSU_MODEL;
  const transfer = !restyle && model === "max" && (input.transfer === true || Boolean(decorImagePath));
  const askedQuality: SwapQuality = trial
    ? DEFAULT_SWAP_QUALITY
    : isSwapQuality(input.quality)
      ? input.quality
      : input.hd === true
        ? "1080p"
        : DEFAULT_SWAP_QUALITY;
  // Muse ne rend qu'en 720p.
  const quality: SwapQuality = swapModelQualities(model).includes(askedQuality) ? askedQuality : DEFAULT_SWAP_QUALITY;
  const hd = quality === "1080p";
  const settings = { model, quality, restyle };
  const muse = swapBackend(settings) === "muse";
  // Haute fidélité (méthode du mannequin) : Genjutsu seulement.
  let vessel = input.vessel === true && !restyle && !muse && !trial;

  // Chemins sous le dossier de l'utilisateur uniquement.
  const own = (p: unknown) =>
    typeof p === "string" && p.startsWith(`${userId}/`) && !p.includes("..");
  const preset = input.presetId !== undefined ? presetById(input.presetId) : undefined;
  if (input.presetId !== undefined && !preset) return { error: errors.swapFiles };
  const videoPath = preset ? preset.path : input.videoPath;
  const list = Array.isArray(input.characters) ? input.characters : [];
  // Images par personnage : 8 au plus en tout chez Higgsfield.
  const perCharacter = photosPerCharacter(list.length);
  let characters = list.map((c, i) => ({
    imagePath: c?.imagePath,
    extraPaths: (Array.isArray(c?.extraPaths) ? c.extraPaths : []).slice(0, perCharacter - 1),
    object: false,
    // Plan prêt : qui remplacer est fixé par le plan, personne par personne.
    target: preset
      ? (preset.people[i]?.target ?? "")
      : typeof c?.target === "string"
        ? c.target.trim().slice(0, 200)
        : "",
  }));
  // Le prompt du créateur, tel qu'il l'a écrit (vide s'il n'a rien écrit).
  const rawInstructions =
    typeof input.instructions === "string" && input.instructions.trim() ? input.instructions : "";
  // Images en vrac (mode « photos »). Deux cas :
  // — avec consignes + plusieurs photos : chaque photo = une image de
  //   référence distincte ; les consignes disent qui remplacer par quelle
  //   image, exactement comme l'interface Higgsfield.
  // — sans consignes ou une seule photo : toutes les photos sont des vues
  //   du même personnage.
  const flatPhotos =
    !preset && Array.isArray(input.photos)
      ? input.photos
          .filter((p): p is string => typeof p === "string")
          .slice(0, restyle ? RESTYLE_MAX_IMAGES : GENJUTSU_MAX_IMAGES)
      : [];
  const flat = flatPhotos.length > 0;
  // Studio : la vidéo et les images partent dans l'ordre du dépôt (8 au plus).
  // Le prompt du créateur, s'il en a écrit un, est intégré dans le prompt
  // structuré comme REQUESTED CHANGES. Sans consignes, le prompt structuré
  // assure l'intégration du personnage (sinon Genjutsu le « détoure »).
  const directMode = flat;
  if (flat) {
    if (rawInstructions && flatPhotos.length > 1) {
      characters = flatPhotos.map((p) => ({ imagePath: p, extraPaths: [] as string[], target: "", object: false }));
    } else {
      characters = [{ imagePath: flatPhotos[0], extraPaths: flatPhotos.slice(1), target: "", object: false }];
    }
  }
  // Sans image dans la case principale, seul le lieu change ; en Restyle, les
  // personnages du clip sont restylés.
  if (!characters.length && !decorImagePath && !restyle) return { error: errors.swapFiles };
  if (characters.length > (directMode ? GENJUTSU_MAX_IMAGES : SWAP_MAX_CHARACTERS)) {
    return { error: fmt(errors.swapTooManyCharacters, { max: SWAP_MAX_CHARACTERS }) };
  }
  if (preset && characters.length > preset.people.length) return { error: errors.swapFiles };
  if (
    (!preset && !own(input.videoPath)) ||
    !characters.every((c) => own(c.imagePath) && c.extraPaths.every(own)) ||
    (decorImagePath !== undefined && !own(decorImagePath))
  ) {
    return { error: errors.swapFiles };
  }

  const admin = createAdminClient();
  // Abonnement du compte : un réglage dont le rendu de 5 s dépasse le tiers
  // des crédits du mois est refusé (voir plan-access.ts), quoi qu'affiche le
  // navigateur.
  const plan = await currentPlan(admin, userId);
  if (plan && !planAllows(plan, swapTypicalCredits(settings, vessel))) {
    const typical = swapTypicalCredits(settings, vessel);
    const names = t.creditsPage.subscriptions.plans;
    const next = planCovering(typical);
    const vars = { plan: planLabel(plan, names), cost: typical };
    return {
      error: next
        ? fmt(errors.planExcluded, { ...vars, next: planLabel(next, names) })
        : fmt(errors.planExcludedTop, vars),
    };
  }
  // Le clip, puis toutes les photos (personnage par personnage), puis le lieu.
  const allPhotoPaths = characters.flatMap((c) => [c.imagePath as string, ...c.extraPaths]);
  const extraPaths = decorImagePath ? [decorImagePath] : [];
  const { data: signed } = await admin.storage
    .from(SWAP_INPUTS_BUCKET)
    .createSignedUrls([videoPath, ...allPhotoPaths, ...extraPaths], INPUT_URL_TTL_SECONDS);
  const [sourceUrl, ...rest] = (signed ?? []).map((s) => s.signedUrl);
  // Toutes non nulles, vérifié juste après.
  const allPhotoUrls = rest.slice(0, allPhotoPaths.length) as string[];
  const decorSignedUrl = decorImagePath ? rest[allPhotoPaths.length] : undefined;
  if (!sourceUrl || rest.length !== allPhotoPaths.length + extraPaths.length || rest.some((u) => !u)) {
    return { error: errors.swapFiles };
  }

  const probe = await probeVideo(sourceUrl).catch((e) => {
    console.error("probeVideo", errorMessage(e));
    return null;
  });
  if (!probe) return { error: errors.swapUnreadable };

  // Sans découpe, le clip part entier, en un seul envoi : 4 s au moins, et
  // seules les premières secondes que le modèle lit comptent (30 en B-Effect,
  // 15 en B-Effect 2.0), seules facturées. Avec la fenêtre de découpe du
  // studio, seul le passage choisi part (voir trimClip). Muse reçoit dans
  // tous les cas le passage réencodé à la seconde pleine (prepareMuseClip).
  const maxSeconds = Math.min(swapModelMaxSeconds(model), SWAP_ENGINES[engine].maxSeconds);
  const asked = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  // Aperçu : le début recule s'il ne reste pas TRIAL_SECONDS secondes après lui.
  const askedStart = preset
    ? 0
    : Math.min(asked(input.start) ?? 0, Math.max(0, probe.seconds - (trial ? TRIAL_SECONDS : 1)));
  const start = askedStart < 0.05 ? 0 : askedStart;
  const remaining = probe.seconds - start;
  const askedSeconds = preset ? undefined : trial ? TRIAL_SECONDS : asked(input.seconds);
  // Découpe : un début choisi, ou une fin avant celle du clip.
  const trimmed = trial || start > 0 || (askedSeconds !== undefined && askedSeconds < remaining - 0.15);
  let clipSeconds = Math.min(
    trimmed ? (askedSeconds ?? remaining) : probe.seconds,
    remaining,
    maxSeconds,
    // Plan prêt : sa durée annoncée, donc son prix.
    preset?.seconds ?? Infinity,
  );
  if (clipSeconds < GENJUTSU_MIN_SECONDS - 0.5 - (trial ? 0.1 : 0)) {
    return { error: fmt(errors.swapTooShort, { min: Math.ceil(GENJUTSU_MIN_SECONDS - 0.5) }) };
  }
  // Le passage est découpé avant le débit : le prix suit sa durée réelle.
  const cut = trimmed
    ? await (trial
        ? trimTrial(sourceUrl, start, probe.hdr)
        : trimClip(sourceUrl, start, clipSeconds, probe.hdr)
      ).catch((e) => {
        console.error("trimClip", errorMessage(e));
        return null;
      })
    : undefined;
  if (cut === null) return { error: errors.swapUnreadable };
  if (cut) clipSeconds = cut.seconds;
  const durationSeconds = Math.max(1, Math.round(clipSeconds));
  const shots: SwapPart[] = [{ start: 0, seconds: clipSeconds, stage: "video" }];

  // Consignes du créateur, passées au prompt structuré (REQUESTED CHANGES).
  const instructions: string | undefined = rawInstructions || undefined;
  const directPrompt = directMode;
  const several = characters.length > 1;
  const people = characters.filter((c) => !c.object);
  // La haute fidélité passe par des mannequins de personnes.
  if (!people.length) vessel = false;
  // Toutes les images comptent comme personnages seulement si c'est le cas.
  const listed = several || people.length !== characters.length;
  // Plusieurs éléments : il faut savoir ce que chacun remplace (sauf en
  // mode vrac, où les consignes du créateur font le ciblage).
  if (several && !flat && characters.some((c) => !c.target)) return { error: errors.swapTargets };
  // Photos de chaque personnage, dans la distribution retenue.
  const urlOfPath = new Map(allPhotoPaths.map((p, i) => [p, allPhotoUrls[i]!]));
  const photoUrls = characters.map((c) => [c.imagePath as string, ...c.extraPaths].map((p) => urlOfPath.get(p)!));
  const imageUrls = photoUrls.map((urls) => urls[0]);
  const target = characters[0]?.target || undefined;

  // Haute fidélité, mannequin de chaque personnage : homme par défaut (plus de
  // détection automatique sans Claude).
  const mannequins = vessel
    ? people.map((_, i) => ({
        figure: "homme" as MannequinFigure,
        color: MANNEQUIN_COLORS[i],
      }))
    : [];

  const metadata = {
    engine,
    ...(trial && { trial: true }),
    ...(hd && { hd: true }),
    model,
    quality,
    ...(decorImagePath && { decor_image_path: decorImagePath }),
    ...(transfer && { transfer: true }),
    ...(style && { restyle: true, restyle_preset_id: style.id, restyle_preset_name: style.name }),
    ...(instructions && { instructions }),
    ...(directPrompt && { direct_prompt: true }),
    ...(vessel && { vessel: true }),
    photos: true,
    aspect_ratio: probe.aspectRatio,
    source_video_path: videoPath,
    ...(preset && { preset: preset.id }),
    source_start: start,
    character_image_path: characters[0]?.imagePath,
    photo_paths: allPhotoPaths,
    ...(cut && { source_original_path: videoPath, source_trim: { start, seconds: clipSeconds } }),
    started_at: new Date().toISOString(),
    ...(target && { target }),
  };
  // Secondes facturées par Higgsfield : la durée lue, à la seconde entamée ;
  // Muse facture la durée demandée, 4 s au moins (voir museSeconds).
  const billedSeconds = muse ? museSeconds(clipSeconds) : Math.ceil(clipSeconds - 0.01);
  const debit = () =>
    admin.rpc("start_swap_generation", {
      p_user_id: userId,
      p_duration_seconds: durationSeconds,
      p_frames_per_second: 30,
      p_metadata: metadata,
      p_engine: engine,
      p_billed_seconds: billedSeconds,
      // Le prix ne dépend pas du nombre de personnages ; la base le borne à 3.
      p_characters: Math.min(3, Math.max(1, people.length)),
      p_hd: hd,
      // Haute fidélité : la passe mannequin, au tarif de celle des personnages.
      p_vessel: vessel,
      // p_light : B-Effect (Muse depuis la migration swap_muse_light).
      ...(model === "standard" && { p_light: true }),
      ...(quality === "480p" && { p_quality: quality }),
      // Restyle : son barème est lu dans p_metadata (« restyle »), voir la
      // migration swap_restyle.
    });
  const book = () =>
    admin.rpc("start_swap_trial", {
      p_user_id: userId,
      p_duration_seconds: durationSeconds,
      p_daily_limit: trialsPerDay(),
      p_metadata: metadata,
    });
  let { data: generationId, error: rpcError } = await (trial ? book() : debit());
  if (trial && (rpcError || !generationId)) {
    const reason = rpcError?.message ?? "";
    if (reason.includes("trial_used")) return { error: t.trial.used };
    if (reason.includes("trial_full")) return { error: t.trial.full };
    if (reason.includes("trial_unconfirmed")) return { error: t.trial.unconfirmed };
    console.error("start_swap_trial", errorMessage(rpcError));
    return { error: t.trial.failed };
  }
  // Solde trop bas et paiement à l'usage accepté : la carte paie ce qui manque,
  // puis on réessaie une fois.
  if (
    rpcError?.message.includes("insufficient_credits") &&
    (await payShortfall(
      userId,
      swapCredits(durationSeconds, engine, billedSeconds, characters.length, settings, false, vessel),
    ))
  ) {
    ({ data: generationId, error: rpcError } = await debit());
  }
  if (rpcError || !generationId) {
    if (rpcError?.message.includes("insufficient_credits")) {
      return {
        error: errors.insufficientCredits,
        needCredits: swapCredits(durationSeconds, engine, billedSeconds, characters.length, settings, false, vessel),
      };
    }
    console.error("start_swap_generation", errorMessage(rpcError));
    return { error: errors.startFailed };
  }

  // Le clip chez Higgsfield : entier, ou seulement le passage choisi. Le
  // passage découpé est aussi gardé dans swap-inputs (hors de la bibliothèque
  // du créateur) : c'est lui que montre la fiche du rendu, et son son sert au
  // montage.
  // B-Effect (Muse) : ce qui part chez Higgsfield est le passage réencodé à
  // la seconde pleine, découpé ou non (voir prepareMuseClip) ; le passage
  // découpé est gardé tel quel pour la fiche et le son du montage.
  const sendMuseClip = async () =>
    uploadToHiggsfield(
      // L'aperçu est déjà coupé à la seconde pleine, en 720p (voir trimTrial).
      trial && cut ? cut.data : (await prepareMuseClip(sourceUrl, start, clipSeconds, probe.hdr)).data,
      "video/mp4",
    );
  const sendClip = async () => {
    if (!cut) return { videoUrl: muse ? await sendMuseClip() : await uploadOriginal(sourceUrl), cutPath: undefined };
    const cutPath = `${userId}/cuts/${generationId}.mp4`;
    const [videoUrl, stored] = await Promise.all([
      muse ? sendMuseClip() : uploadToHiggsfield(cut.data, "video/mp4"),
      admin.storage.from(SWAP_INPUTS_BUCKET).upload(cutPath, cut.data, { contentType: "video/mp4", upsert: true }),
    ]);
    if (stored.error) console.error("startSwap découpe", stored.error.message);
    return { videoUrl, cutPath: stored.error ? undefined : cutPath };
  };

  try {
    // En même temps, pour ne pas faire attendre : le clip et les images de
    // chaque élément, tels que déposés, la photo du lieu s'il y en a une et la
    // planche de chaque mannequin, tous transférés chez Higgsfield.
    const [clip, prepared, decorUrl, sheetUrls] = await Promise.all([
      sendClip(),
      Promise.all(
        photoUrls.map(async (urls) => ({
          sheet: { frontUrl: urls[0] },
          urls: await uploadPhotos(urls),
        })),
      ),
      decorSignedUrl ? uploadPhotos([decorSignedUrl]).then((urls) => urls[0]) : undefined,
      Promise.all(mannequins.map((m) => uploadMannequinSheet(admin, mannequinSheetPath(m.figure, m.color)))),
    ]);
    // Gardé sur « pending » : une génération déjà remboursée (préparation
    // trop longue, voir GeneratePage) n'est pas relancée.
    const { data: updated, error: updateError } = await admin
      .from("generations")
      .update({
        status: "processing",
        metadata: {
          ...metadata,
          ...(clip.cutPath && { source_video_path: clip.cutPath, source_start: 0 }),
          // Lieu seul : sa photo sert de repère au suivi.
          sheet: prepared[0]?.sheet ?? { frontUrl: decorSignedUrl },
          character_urls: prepared[0]?.urls ?? [],
          ...(decorUrl && { decor_url: decorUrl }),
          ...(vessel && {
            vessel_mannequins: mannequins.map((m, i) => ({ ...m, sheet_url: sheetUrls[i] })),
          }),
          ...((listed || !characters.length) && {
            characters: characters.map((c, i) => ({
              target: c.target,
              image_path: c.imagePath,
              front_url: prepared[i].sheet.frontUrl,
              urls: prepared[i].urls,
              ...(c.object && { object: true }),
            })),
          }),
          swap_parts: shots.map((shot) => ({ ...shot, videoUrl: clip.videoUrl })),
          rev: 0,
        },
      })
      .eq("id", generationId)
      .eq("status", "pending")
      .select("id");
    if (updateError || !updated?.length) {
      throw new Error(`generations.update : ${updateError?.message ?? "génération déjà close"}`);
    }
    // Lance tout de suite les premiers rendus ; le suivi fait le reste.
    await advanceSwap(generationId);
  } catch (e) {
    console.error("startSwap", errorMessage(e));
    await admin.rpc("fail_generation", { p_generation_id: generationId });
    if (trial) return { error: isContentRefused(e) ? t.trial.refused : t.trial.failed };
    return {
      error: isOutOfCredit(e)
        ? errors.outOfCredit
        : isContentRefused(e)
          ? errors.contentRefused
          : isRateLimited(e)
            ? errors.rateLimited
            : errors.startFailed,
    };
  }

  return { data: { generationId, aspectRatio: probe.aspectRatio, durationSeconds } };
}

// Refait un seul plan d'un remplacement terminé : avec kling, une nouvelle
// image clé (fidèle à celle du premier plan) ; avec genjutsu, la séquence. Le plan est débité à part ; s'il rate,
// la vidéo garde l'ancien plan et son prix est rendu (voir abandonRedo).
export async function redoSwapShot(input: {
  generationId: string;
  index: number;
}): Promise<Result<{ aspectRatio: AspectRatio; durationSeconds: number }>> {
  const t = await getDictionary();
  const errors = t.generateErrors;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return { error: t.common.sessionExpired };

  const admin = createAdminClient();
  const { data: generation } = await admin
    .from("generations")
    .select("id, status, duration_seconds, metadata")
    .eq("id", input.generationId)
    .eq("user_id", userId)
    .eq("kind", "swap")
    .maybeSingle();
  const metadata = (generation?.metadata ?? {}) as SwapMetadata & { aspect_ratio?: AspectRatio };
  const parts = metadata.swap_parts ?? [];
  const part = parts[input.index];
  if (!generation || metadata.trial || generation.status !== "completed" || !part?.clipPath || !part.videoUrl) {
    return { error: errors.swapRedoUnavailable };
  }
  const genjutsu = metadata.engine === "genjutsu";

  const credits = swapShotCredits(
    part.seconds,
    genjutsu ? "genjutsu" : "kling",
    genjutsuSettingsOf(metadata),
    Boolean(metadata.face),
  );
  const debit = () =>
    admin.rpc("start_swap_redo", {
      p_user_id: userId,
      p_generation_id: generation.id,
      p_credits: credits,
    });
  let { error: rpcError } = await debit();
  if (rpcError?.message.includes("insufficient_credits") && (await payShortfall(userId, credits))) {
    ({ error: rpcError } = await debit());
  }
  if (rpcError) {
    if (rpcError.message.includes("insufficient_credits")) {
      return { error: errors.insufficientCredits };
    }
    console.error("start_swap_redo", errorMessage(rpcError));
    return { error: errors.swapRedoUnavailable };
  }

  // L'échec d'un plan refait avant celui-ci n'est plus à signaler.
  for (const p of parts) delete p.redoFailed;
  parts[input.index] = {
    start: part.start,
    seconds: part.seconds,
    videoUrl: part.videoUrl,
    // Base neutre : le mannequin déjà rendu sert de départ, seule la passe
    // du personnage est refaite (et facturée).
    vesselUrl: part.vesselUrl,
    firstFrameUrl: part.firstFrameUrl,
    width: part.width,
    height: part.height,
    // Genjutsu repart de la séquence d'origine, sans image clé.
    stage: genjutsu ? "video" : "keyframe",
    redo: { previousClipPath: part.clipPath, credits, original: part.original, check: part.check },
  };
  const { error: updateError } = await admin
    .from("generations")
    .update({
      metadata: {
        ...metadata,
        swap_parts: parts,
        started_at: new Date().toISOString(),
        busy_until: null,
      },
    })
    .eq("id", generation.id);
  if (updateError) {
    // Plan non relancé : son prix est rendu, la vidéo reste terminée.
    console.error("redoSwapShot", updateError.message);
    await admin.rpc("refund_swap_redo", { p_generation_id: generation.id, p_credits: credits });
    await admin
      .from("generations")
      .update({ status: "completed" })
      .eq("id", generation.id)
      .eq("status", "processing");
    return { error: errors.swapRedoUnavailable };
  }
  await advanceSwap(generation.id).catch((e) => console.error("redoSwapShot", errorMessage(e)));

  return {
    data: {
      aspectRatio: metadata.aspect_ratio ?? "9:16",
      durationSeconds: generation.duration_seconds ?? 15,
    },
  };
}

// Arrête un remplacement en cours (voir cancelSwap dans swap.ts).
export async function cancelSwap(generationId: string): Promise<Result<null>> {
  const t = await getDictionary();
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return { error: t.common.sessionExpired };
  const cancelled = await cancelSwapGeneration(generationId, userId).catch((e) => {
    console.error("cancelSwap", errorMessage(e));
    return false;
  });
  return cancelled ? { data: null } : { error: t.generateErrors.cancelUnavailable };
}
