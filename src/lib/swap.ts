import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { createFalSwap, createFalSwapKeyframe, getFalPrediction } from "@/lib/fal";
import {
  FORMATS,
  GENERATIONS_BUCKET,
  TRIAL_SECONDS,
  GENJUTSU_BLOCK_MAX_SECONDS,
  GENJUTSU_BLOCK_SECONDS,
  GENJUTSU_BLOCK_WHOLE_SECONDS,
  GENJUTSU_LONG_SHOT_PART_SECONDS,
  GENJUTSU_MIN_SECONDS,
  KLING_MIN_PART_SECONDS,
  facePassCredits,
  genjutsuFrames,
  genjutsuSettingsOf,
  type GenjutsuModel,
  type SwapQuality,
  museSeconds,
  swapBackend,
  swapShotCredits,
  SWAP_INPUTS_BUCKET,
  type AspectRatio,
  type SwapEngine,
} from "@/lib/generation";
import {
  cancelHiggsfieldRequest,
  createGenjutsuRestyle,
  createGenjutsuSwap,
  getHiggsfieldPrediction,
  mannequinTarget,
  type MannequinColor,
  type MannequinFigure,
} from "@/lib/higgsfield";
import { createMagicHourSwap, getMagicHourPrediction } from "@/lib/magichour";
import {
  CONTENT_REFUSED_ERROR,
  GENJUTSU_REFUSED_ERROR,
  GENJUTSU_UNAVAILABLE_ERROR,
  OUT_OF_CREDIT_ERROR,
  copyOutputToStorage,
  errorMessage,
  isOutOfCredit,
  isTerminal,
  outputUrlOf,
  type PredictionState,
} from "@/lib/predictions";
import { createAdminClient } from "@/lib/supabase/admin";
import { swapWebhookUrl } from "@/lib/swap-webhook";
import { WATERMARK_PNG } from "@/lib/watermark";

// Remplacement de personnage dans un vrai clip (Kling O3 Pro Edit, voir
// createFalSwap). Kling ne respecte pas les coupes d'un clip monté : il
// invente une suite au premier plan. Le passage choisi est donc découpé à
// chaque changement de plan et chaque plan est remplacé à part. Un plan de
// moins de 3 s (minimum de Kling) est complété par un aller-retour de ses
// propres images, recoupé au montage. Les plans sont remontés dans l'ordre,
// sur le son d'origine du passage.
//
// Chaque plan passe par trois étapes (voir advanceSwap) :
// 1. image clé : sa première image, personne remplacée par le personnage ;
//    celle du premier plan sert de modèle à toutes les autres ;
// 2. vidéo : Kling part de l'image clé et suit les gestes du plan ;
// 3. contrôle : Claude vérifie le plan rendu, refait une fois s'il est raté.
//
// Moteur genjutsu (Higgsfield, voir createGenjutsuSwap) : B-Effect (Muse
// Video 2.0) ou B-Effect 2.0 (Genjutsu Light), tous deux suivent les coupes
// tout seuls. Le passage part entier, en une seule séquence, à partir des
// photos déposées par le créateur, sans image clé (le découpage en séquences,
// voir groupIntoBlocks, ne sert plus qu'aux rendus d'avant). Un rendu raté
// n'est pas facturé par Higgsfield et se retente ; un rendu réussi coûte
// trop cher pour être refait d'office : le contrôle le signale, et le
// créateur peut refaire la séquence seule. Muse rend exactement la durée
// demandée, à la seconde entière : le passage lui est envoyé prolongé jusque
// là (voir prepareMuseClip) et le montage le ramène à sa durée réelle, sur
// le son d'origine (Muse resynthétise une partie du sien).
//
// Moteur magichour (Magic Hour, voir createMagicHourSwap) : seul le visage
// change. Le passage entier part en une seule requête, découpé par Magic Hour
// lui-même sur l'URL signée du clip, sans image clé ni contrôle (le contrôle
// jugerait le personnage non remplacé : corps et vêtements restent ceux du
// clip). Un rendu raté se retente une fois ; le suivi passe par la relance
// serveur, Magic Hour n'ayant pas de webhook par requête.
//
// Le remplacement avance sans page ouverte : les fournisseurs appellent
// /api/swap/webhook à la fin de chaque rendu, et /api/swap/tick relance les
// remplacements en cours toutes les 30 s (pg_cron). Le suivi du studio fait
// la même chose tant qu'il est ouvert ; le verrou d'advanceSwap rend ces
// appels simultanés sans danger.

const execFileAsync = promisify(execFile);

// Contraintes de Kling Edit sur la vidéo reçue.
export const SWAP_PART_MIN_SECONDS = 3;
const PART_MAX_SECONDS = 10;
// Durée envoyée à Kling pour un plan trop court (aller-retour).
const PART_SEND_MIN_SECONDS = KLING_MIN_PART_SECONDS;
// Changement de plan : pic du score de scène de ffmpeg, au-dessus d'un
// plancher et nettement au-dessus du mouvement autour (un fond uni donne des
// coupes à ~0,2 seulement, une caméra rapide un bruit de fond élevé).
const CUT_MIN_SCORE = 0.1;
const CUT_PEAK_RATIO = 3;
const CUT_WINDOW_SECONDS = 0.5;
const FORMAT_FILTER =
  "scale='if(lt(iw,ih),max(720,min(iw,1080)),-2)':'if(lt(iw,ih),-2,max(720,min(ih,1080)))',setsar=1,fps=30,format=yuv420p";
// Genjutsu rend en 720p ou 1080p, à 24 images/s : inutile de lui envoyer plus.
function genjutsuFormatFilter(hd?: boolean) {
  const side = hd ? 1080 : 720;
  return `scale='if(lt(iw,ih),trunc(min(iw,${side})/2)*2,-2)':'if(lt(iw,ih),-2,trunc(min(ih,${side})/2)*2)',setsar=1,fps=30,format=yuv420p`;
}
// Vidéo HDR (iPhone en HLG, Dolby Vision) ramenée en couleurs ordinaires.
// ffmpeg compilé sans zscale : le filtre échoue, l'appelant repasse sans lui.
const HDR_TO_SDR_FILTER =
  "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv";
// Magic Hour rend à la cadence du clip : le montage ramène tout à 30 images/s.
const OUTPUT_FPS: Record<SwapEngine, number> = { kling: 30, genjutsu: 24, magichour: 30 };

// Tentatives par plan (image clé comme vidéo) : un nouvel essai en cas
// d'échec ou de contrôle refusé.
const MAX_ATTEMPTS = 2;
// Contrôles par passage d'advanceSwap : chacun appelle Claude (~5-10 s).
const CHECKS_PER_CALL = 6;

// Verrou d'advanceSwap, au-delà duquel un appel bloqué est ignoré.
const LOCK_SECONDS = 150;
// Suivis en erreur d'affilée (404, clé révoquée…) avant d'abandonner un plan,
// soit environ 2 min. La requête n'est jamais relancée : elle serait payée
// deux fois.
const MAX_STATUS_ERRORS = 24;
// Compte Higgsfield saturé : essais espacés, abandon au bout de 10 min.
const GENJUTSU_RETRY_MS = 30_000;
// Séquence livrée avec ses images d'origine sans autre raison enregistrée.
export const PART_NOT_RENDERED = "non rendue";
// Montage : essais avant d'abandonner, et délai au-delà duquel un montage
// interrompu (fonction coupée) est repris. Plus long que maxDuration (300 s).
const ASSEMBLE_ATTEMPTS = 3;
const ASSEMBLE_STALE_MS = 6 * 60_000;
// Marge sous la limite de taille d'un fichier du bucket generations (100 Mo).
const MAX_VIDEO_MB = 90;
const GENJUTSU_WAIT_MAX_MS = 10 * 60_000;
// Une séquence Genjutsu ou un passage Magic Hour se rend en quelques minutes,
// file d'attente en plus. Au-delà de ce délai, le remplacement est abandonné
// et remboursé.
const RENDER_DEADLINE_MS = 60 * 60_000;
// Séquences Genjutsu rendues en même temps pour une vidéo (Higgsfield en
// accepte 20 par clé, tous utilisateurs confondus). Les envois d'un passage
// d'advanceSwap s'arrêtent au bout d'une minute : chacun peut en prendre une,
// et le verrou en dure deux et demie.
const GENJUTSU_IN_FLIGHT = 16;
const GENJUTSU_POST_WINDOW_MS = 60_000;

// Plan du passage : début relatif au passage et durée, puis son avancement.
// Les fichiers envoyés à fal (vidéo du plan, première image) sont chez fal :
// Kling ne lit pas les URLs signées de Supabase.
export type SwapPart = {
  start: number;
  seconds: number;
  videoUrl?: string;
  // Base neutre : la séquence rendue avec le mannequin (URL Higgsfield),
  // point de départ de la passe du personnage. Absente : passe mannequin à faire.
  vesselUrl?: string;
  firstFrameUrl?: string;
  width?: number;
  height?: number;
  // face : option « + visage exact », passe Magic Hour sur le morceau rendu.
  stage?: "keyframe" | "video" | "face" | "check" | "done";
  keyframeRequest?: string;
  keyframeUrl?: string;
  keyframeAttempts?: number;
  predictionId?: string;
  attempts?: number;
  statusErrors?: number;
  // Genjutsu : compte Higgsfield saturé, en attente d'une place.
  waitingSince?: number;
  retryAt?: number;
  // Genjutsu : envoi en cours. Resté vrai au suivi suivant, son résultat n'a
  // jamais été connu : la séquence n'est pas renvoyée (elle serait payée deux fois).
  posting?: boolean;
  // Genjutsu : séquence non rendue, livrée avec ses images d'origine (prix rendu).
  original?: boolean;
  clipPath?: string;
  // Raison du dernier contrôle refusé.
  check?: string;
  // Début du dernier message d'erreur du fournisseur, pour le diagnostic.
  lastError?: string;
  // Plan refait à la demande (voir redoSwapShot) : l'ancien plan est gardé
  // si le nouveau rate, avec son état (images d'origine, signalement), et
  // son prix rendu.
  redo?: { previousClipPath: string; credits: number; original?: boolean; check?: string };
  // Dernier plan refait qui a raté : raison (message enregistré, voir
  // predictions.ts), montrée au créateur jusqu'au plan refait suivant.
  redoFailed?: string;
  // Passe visage (voir advanceParts) : sa requête Magic Hour, ses essais.
  // skipped : passe abandonnée, morceau livré tel quel et prix de la passe
  // rendu (refunded, une seule fois).
  face?: {
    predictionId?: string;
    attempts?: number;
    posting?: boolean;
    statusErrors?: number;
    done?: boolean;
    skipped?: boolean;
    refunded?: boolean;
  };
};

export type SwapMetadata = {
  // Absent : remplacement lancé avant le choix du moteur (kling).
  engine?: SwapEngine;
  // Aperçu gratuit (voir trial.ts) : livré avec un filigrane, et son rendu brut
  // rangé hors du dossier de l'utilisateur.
  trial?: boolean;
  // Genjutsu en 1080p (remplacements d'avant `quality`).
  hd?: boolean;
  // B-Effect (standard : Muse Video 2.0 depuis le 2026-12-30, Genjutsu Light
  // avant) ou B-Effect 2.0 (max : Genjutsu Light depuis le 2026-12-30, le
  // Genjutsu complet avant), et qualité du rendu. Absents : max, qualité
  // tirée de `hd` (voir genjutsuSettingsOf).
  model?: GenjutsuModel;
  quality?: SwapQuality;
  // Format du clip (voir probeVideo), demandé tel quel à Muse.
  aspect_ratio?: AspectRatio;
  // Option « + visage exact » : passe Magic Hour sur chaque morceau rendu,
  // avec la photo du visage si elle est donnée, sinon celle du personnage.
  face?: boolean;
  face_image_path?: string;
  // Changement de décor (moteur genjutsu) : photo du lieu déposée par le
  // créateur, et son URL chez Higgsfield. Muse (B-Effect) y met
  // l'arrière-plan en place ; Genjutsu (B-Effect 2.0) reconstruit la scène
  // dedans via Motion Transfer (voir createGenjutsuSwap) ; absent, le décor
  // du clip est gardé.
  decor_image_path?: string;
  decor_url?: string;
  // Onglet « Transfert » du studio : Motion Transfer, avec ou sans photo de
  // lieu. Absent avec une photo de lieu : rendus d'avant le 2026-11-15.
  transfer?: boolean;
  // Onglet « Restyle » : tout le clip est refait dans un style (voir
  // createGenjutsuRestyle). Le nom du style est gardé pour l'historique.
  restyle?: boolean;
  restyle_preset_id?: string;
  restyle_preset_name?: string;
  // Consignes libres du créateur (genjutsu), dans sa langue.
  instructions?: string;
  // Mode vrac multi-personnage : les consignes sont le prompt principal
  // (comme sur l'interface Higgsfield).
  direct_prompt?: boolean;
  // Méthode du mannequin (genjutsu) : chaque séquence passe d'abord par des
  // mannequins neutres, un par personnage (silhouette du personnage, couleur
  // propre, planche déjà chez Higgsfield), puis par les personnages.
  vessel?: boolean;
  vessel_mannequins?: { figure: MannequinFigure; color: MannequinColor; sheet_url: string }[];
  // Genjutsu : les références sont les photos déposées par le créateur, pas
  // une fiche redessinée (depuis le 2026-09-26).
  photos?: boolean;
  character_image_path?: string;
  swap_parts?: SwapPart[];
  source_video_path?: string;
  source_start?: number;
  // Passage découpé au studio : `source_video_path` est alors le passage
  // envoyé, et voici le clip déposé et la fenêtre gardée dedans.
  source_original_path?: string;
  source_trim?: { start: number; seconds: number };
  // Toutes les images de référence déposées, dans l'ordre (@image1…).
  photo_paths?: string[];
  target?: string;
  // Fiche personnage (voir createFalCharacterSheet).
  sheet?: { frontUrl: string; sideUrl?: string };
  // Images de la fiche déposées chez Higgsfield (moteur genjutsu).
  character_urls?: string[];
  // Plusieurs éléments, ou des objets (moteur genjutsu seulement) : chacun avec
  // ce qu'il remplace et ses images. Le premier est aussi dans target, sheet
  // et character_urls.
  // `object` : objet ou tenue, pas un personnage.
  characters?: { target: string; image_path: string; front_url: string; urls: string[]; object?: boolean }[];
  // Image clé du premier plan, modèle des suivantes.
  anchor_url?: string;
  // Début du remplacement, ou du dernier plan refait (échéance, voir advanceSwap).
  started_at?: string;
  assemble_attempts?: number;
  assembling_since?: string | null;
  rev?: number;
  busy_until?: string | null;
};

// Durée et format d'un clip, lus par ffmpeg sur son URL signée : le débit des
// crédits se fonde sur cette mesure, pas sur celle annoncée par le navigateur.
export async function probeVideo(url: string) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  // Sans fichier de sortie, ffmpeg décrit l'entrée puis sort en erreur : la
  // description est dans stderr dans les deux cas.
  const stderr = await execFileAsync(ffmpegPath, ["-hide_banner", "-i", url], {
    timeout: 30_000,
  }).then(
    (r) => r.stderr,
    (e: { stderr?: string }) => e.stderr ?? "",
  );

  const duration = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const size = stderr.match(/Stream #.*Video:.*?, (\d{2,5})x(\d{2,5})[ ,[]/);
  if (!duration || !size) return null;

  const seconds = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  let width = Number(size[1]);
  let height = Number(size[2]);
  // Vidéos de téléphone : l'image est stockée couchée, avec une rotation.
  if (/rotation of -?90|rotate\s*:\s*-?(90|270)/.test(stderr)) {
    [width, height] = [height, width];
  }
  // Vidéo HDR (iPhone en HLG, Dolby Vision) : à ramener en couleurs
  // ordinaires quand elle est réencodée (voir trimClip).
  const hdr = /Video:.*(arib-std-b67|smpte2084)/.test(stderr);
  return { seconds, aspectRatio: nearestFormat(width / height), hdr };
}


// Passage d'un aperçu gratuit : exactement TRIAL_SECONDS secondes, en 720p. Le
// nombre d'images est imposé et le son s'arrête un souffle avant : le fichier
// ne déborde pas sur une seconde de plus, que Higgsfield facturerait.
export async function trimTrial(url: string, start: number, hdr = false) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const ffmpeg = ffmpegPath;
  const dir = await mkdtemp(path.join(tmpdir(), "owarde-trial-"));
  const output = path.join(dir, "trial.mp4");
  const encode = (filter: string) =>
    execFileAsync(
      ffmpeg,
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-threads", "2",
        "-ss", start.toFixed(3),
        "-i", url,
        "-map", "0:v:0",
        "-map", "0:a:0?",
        // La dernière image comble un clip un rien trop court.
        "-vf", `${filter},tpad=stop_mode=clone:stop_duration=1`,
        "-frames:v", String(TRIAL_SECONDS * 30),
        "-af", `atrim=end=${TRIAL_SECONDS - 0.1}`,
        "-c:v", "libx264",
        "-threads", "2",
        "-preset", "veryfast",
        "-crf", "16",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        output,
      ],
      { timeout: 120_000 },
    ).catch((e) => {
      // Jamais la commande (elle porte l'URL signée) : seulement la raison.
      const stderr = (e as { stderr?: unknown }).stderr;
      throw new Error(`ffmpeg (aperçu) : ${typeof stderr === "string" ? stderr.trim().slice(-300) : "échec"}`);
    });
  try {
    const fit = genjutsuFormatFilter(false);
    if (hdr) await encode(`${HDR_TO_SDR_FILTER},${fit}`).catch(() => encode(fit));
    else await encode(fit);
    return { data: await readFile(output), seconds: TRIAL_SECONDS };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Passage du clip choisi par le créateur (fenêtre de découpe du studio),
// envoyé à la place du clip entier. Renvoie le fichier et sa durée réelle :
// Higgsfield facture la durée reçue à la seconde entamée, le débit se fonde
// donc sur elle, et la coupe s'arrête un souffle avant la seconde pleine.
// — Depuis le début du clip : les images sont recopiées telles quelles.
// — Depuis un autre point : une recopie ne peut partir que d'une image
//   entière (parfois plusieurs secondes avant le point choisi), le passage
//   est donc réencodé, à l'image près, en haute qualité (1080p au plus, ce
//   que Genjutsu rend de mieux).
export async function trimClip(url: string, start: number, seconds: number, hdr = false) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const ffmpeg = ffmpegPath;
  const dir = await mkdtemp(path.join(tmpdir(), "twinpost-trim-"));
  const output = path.join(dir, "trim.mp4");
  const length = (margin: number) => Math.max(1, seconds - margin).toFixed(3);
  const measured = async () => {
    const stderr = await execFileAsync(ffmpeg, ["-hide_banner", "-i", output]).then(
      (r) => r.stderr,
      (e: { stderr?: string }) => e.stderr ?? "",
    );
    const d = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!d) throw new Error("ffmpeg (découpe) : durée du passage illisible");
    return Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  };
  const run = (args: string[]) =>
    execFileAsync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args, "-movflags", "+faststart", output], {
      timeout: 240_000,
    }).catch((e) => {
      // Jamais la commande (elle porte l'URL signée) : seulement la raison.
      const err = e as { code?: unknown; signal?: unknown; stderr?: unknown };
      const stderr = typeof err.stderr === "string" ? err.stderr.trim().slice(-300) : "";
      throw new Error(`ffmpeg (découpe) : code ${String(err.code)}, signal ${String(err.signal)}${stderr ? ` · ${stderr}` : ""}`);
    });
  const fit = "scale='trunc(iw*min(1,1920/max(iw,ih))/2)*2':'trunc(ih*min(1,1920/max(iw,ih))/2)*2'";
  const encode = (filter: string) =>
    run([
      "-threads", "2",
      "-ss", start.toFixed(3),
      "-t", length(0.08),
      "-i", url,
      "-map", "0:v:0",
      "-map", "0:a:0?",
      "-vf", `${filter},setsar=1,format=yuv420p`,
      "-c:v", "libx264",
      "-threads", "2",
      "-preset", "veryfast",
      "-crf", "14",
      "-c:a", "aac",
      "-b:a", "192k",
    ]);
  try {
    if (start < 0.05) {
      // Un conteneur qui refuse la recopie (son PCM d'une caméra…), ou une
      // recopie qui déborde sur la seconde suivante (cadence variable) :
      // réencodé.
      const copied = await run(["-t", length(0.05), "-i", url, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy"]).then(
        measured,
        () => null,
      );
      if (copied !== null && copied <= seconds - 0.01) return { data: await readFile(output), seconds: copied };
    }
    // Sans le filtre de couleurs (ffmpeg compilé sans zscale), l'HDR sort
    // délavé mais le passage part quand même.
    if (hdr) await encode(`${fit},${HDR_TO_SDR_FILTER}`).catch(() => encode(fit));
    else await encode(fit);
    return { data: await readFile(output), seconds: await measured() };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Passage envoyé à Muse Video 2.0 (B-Effect) : Muse rend exactement
// `duration` secondes entières (4 à 30, voir museSeconds), le passage est donc
// réencodé à cette longueur, sa dernière image et un silence prolongeant la
// fin jusqu'à la seconde pleine ; le montage ramène le rendu à la durée réelle
// (voir concatenateParts). Petit côté de 720 px au plus, ce que Muse rend.
// Renvoie le fichier et la durée demandée.
export async function prepareMuseClip(url: string, start: number, seconds: number, hdr = false) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const ffmpeg = ffmpegPath;
  const whole = museSeconds(seconds);
  const dir = await mkdtemp(path.join(tmpdir(), "twinpost-muse-"));
  const output = path.join(dir, "muse.mp4");
  const fit = "scale='if(lt(iw,ih),trunc(min(iw,720)/2)*2,-2)':'if(lt(iw,ih),-2,trunc(min(ih,720)/2)*2)'";
  const encode = (filter: string) =>
    execFileAsync(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel", "error",
        "-y",
        "-threads", "2",
        "-ss", start.toFixed(3),
        "-t", seconds.toFixed(3),
        "-i", url,
        "-map", "0:v:0",
        "-map", "0:a:0?",
        // tpad : la dernière image tient jusqu'à la seconde pleine ; apad : le
        // son aussi ; -t coupe les deux à la durée demandée.
        "-vf", `${filter},setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=${whole}`,
        "-af", "apad",
        "-t", String(whole),
        "-c:v", "libx264",
        "-threads", "2",
        "-preset", "veryfast",
        "-crf", "16",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        output,
      ],
      { timeout: 240_000 },
    ).catch((e) => {
      // Jamais la commande (elle porte l'URL signée) : seulement la raison.
      const err = e as { code?: unknown; signal?: unknown; stderr?: unknown };
      const stderr = typeof err.stderr === "string" ? err.stderr.trim().slice(-300) : "";
      throw new Error(`ffmpeg (Muse) : code ${String(err.code)}, signal ${String(err.signal)}${stderr ? ` · ${stderr}` : ""}`);
    });
  try {
    if (hdr) await encode(`${fit},${HDR_TO_SDR_FILTER}`).catch(() => encode(fit));
    else await encode(fit);
    return { data: await readFile(output), seconds: whole };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function nearestFormat(ratio: number): AspectRatio {
  const value = (f: AspectRatio) => {
    const [w, h] = f.split(":").map(Number);
    return w / h;
  };
  return FORMATS.map((f) => f.value).reduce((best, f) =>
    Math.abs(Math.log(value(f) / ratio)) < Math.abs(Math.log(value(best) / ratio)) ? f : best,
  );
}

// Découpe le passage [start, start + seconds]. Kling : plan par plan, un plan
// de plus de 10 s coupé en parts égales. Genjutsu : en séquences (voir
// groupIntoBlocks).
export async function splitIntoParts(
  url: string,
  start: number,
  seconds: number,
  engine: SwapEngine = "kling",
  // Genjutsu : séquences d'au plus cette durée (Genjutsu Light : 15 s).
  maxBlockSeconds = GENJUTSU_BLOCK_MAX_SECONDS,
) {
  // Magic Hour suit les coupes tout seul et prend le passage entier.
  if (engine === "magichour") return [{ start: 0, seconds }] satisfies SwapPart[];
  const cuts = await detectCuts(url, start, seconds);

  const bounds = [0, ...cuts, seconds];
  if (engine === "genjutsu") return groupIntoBlocks(bounds, maxBlockSeconds);
  return bounds.slice(1).flatMap((end, i): SwapPart[] => {
    const length = end - bounds[i];
    const count = Math.ceil(length / PART_MAX_SECONDS);
    return Array.from({ length: count }, (_, k) => ({
      start: bounds[i] + (k * length) / count,
      seconds: length / count,
    }));
  });
}

// Changements de plan du passage [start, start + seconds] d'un clip, en
// secondes depuis le début du passage (voir CUT_MIN_SCORE).
export async function detectCuts(url: string, start: number, seconds: number) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const { stderr } = await execFileAsync(
    ffmpegPath!,
    [
      "-hide_banner",
      "-ss", start.toFixed(3),
      "-t", seconds.toFixed(3),
      "-i", url,
      "-an",
      "-vf", "scale=320:-2,select='gte(scene,0)',metadata=print:key=lavfi.scene_score",
      "-f", "null",
      "-",
    ],
    { timeout: 150_000, maxBuffer: 64 * 1024 * 1024 },
  );
  const scores: { time: number; score: number }[] = [];
  let time = 0;
  for (const line of stderr.split("\n")) {
    const t = line.match(/pts_time:([\d.]+)/);
    if (t) time = Number(t[1]);
    const score = line.match(/lavfi\.scene_score=([\d.]+)/);
    if (score) scores.push({ time, score: Number(score[1]) });
  }
  return scores
    .filter(({ time: t, score }) => {
      if (score < CUT_MIN_SCORE || t < 0.3 || t > seconds - 0.3) return false;
      const around = scores.filter((o) => o.time !== t && Math.abs(o.time - t) <= CUT_WINDOW_SECONDS);
      const mean = around.reduce((sum, o) => sum + o.score, 0) / Math.max(1, around.length);
      return score >= CUT_PEAK_RATIO * mean && around.every((o) => o.score <= score);
    })
    .map((c) => c.time);
}

// Séquences Genjutsu : plans courts regroupés en séquences d'au plus
// GENJUTSU_BLOCK_SECONDS, coupées aux changements de plan : Genjutsu suit les
// coupes à l'intérieur d'une séquence, et une jonction qui tombe sur une
// vraie coupe ne se voit pas. Un plan continu reste entier jusqu'à
// GENJUTSU_BLOCK_WHOLE_SECONDS, au-delà il est coupé en parts égales (la
// jonction peut alors se voir). Une séquence de
// moins de GENJUTSU_MIN_SECONDS rejoint sa voisine la plus courte, dans la
// limite de `maxSeconds` (GENJUTSU_BLOCK_MAX_SECONDS, ou 15 s pour Genjutsu
// Light, qui ne lit pas plus loin). Une coupe manquée par la détection ne
// gêne pas : Genjutsu la suit ; une coupe imaginée ne fait que finir une
// séquence plus tôt.
export function groupIntoBlocks(bounds: number[], maxSeconds = GENJUTSU_BLOCK_MAX_SECONDS): SwapPart[] {
  const whole = Math.min(GENJUTSU_BLOCK_WHOLE_SECONDS, maxSeconds);
  const longPart = Math.min(GENJUTSU_LONG_SHOT_PART_SECONDS, maxSeconds);
  // Plans, les plus longs coupés en parts égales.
  const pieces = bounds.slice(1).flatMap((end, i) => {
    const length = end - bounds[i];
    const count = length <= whole ? 1 : Math.ceil(length / longPart - 1e-9);
    return Array.from({ length: count }, (_, k) => ({
      start: bounds[i] + (k * length) / count,
      seconds: length / count,
    }));
  });
  // Plans consécutifs regroupés tant que la séquence reste courte.
  const blocks: SwapPart[] = [];
  for (const piece of pieces) {
    const last = blocks.at(-1);
    if (last && last.seconds + piece.seconds <= GENJUTSU_BLOCK_SECONDS + 1e-9) {
      last.seconds += piece.seconds;
    } else {
      blocks.push({ ...piece });
    }
  }
  // Séquences trop courtes fusionnées avec leur voisine la plus courte.
  for (let i = 0; i < blocks.length; ) {
    const block = blocks[i];
    const fits = (b?: SwapPart) =>
      b !== undefined && b.seconds + block.seconds <= maxSeconds + 1e-9;
    const before = fits(blocks[i - 1]) ? blocks[i - 1] : undefined;
    const after = fits(blocks[i + 1]) ? blocks[i + 1] : undefined;
    if (block.seconds >= GENJUTSU_MIN_SECONDS || (!before && !after)) {
      i++;
      continue;
    }
    if (before && (!after || before.seconds <= after.seconds)) {
      before.seconds += block.seconds;
    } else {
      after!.start = block.start;
      after!.seconds += block.seconds;
    }
    blocks.splice(i, 1);
  }
  return blocks;
}

// Un plan du passage, réencodé aux contraintes du moteur. Kling : petit côté
// entre 720 et 1080 px, 30 images/s ; sous 3 s, le plan est prolongé par un
// aller-retour de ses propres images (sans coupe, contrairement au plan
// voisin). Genjutsu : le passage entier, petit côté de 720 px au plus.
export async function preparePart(
  url: string,
  start: number,
  seconds: number,
  engine: SwapEngine = "kling",
  hd = false,
) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const dir = await mkdtemp(path.join(tmpdir(), "twinpost-swap-"));
  const format = engine === "genjutsu" ? genjutsuFormatFilter(hd) : FORMAT_FILTER;
  const pad = engine === "kling" && seconds < PART_SEND_MIN_SECONDS;
  const pingPong =
    `[0:v]${format},split[f][b];[b]reverse[r];[f][r]concat=n=2:v=1:a=0,` +
    `loop=loop=-1:size=32767,trim=duration=${PART_SEND_MIN_SECONDS},setpts=PTS-STARTPTS[v]`;
  try {
    const output = path.join(dir, "part.mp4");
    await execFileAsync(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel", "error",
        // Deux fils au plus, au décodage comme à l'encodage : par défaut
        // ffmpeg en ouvre un par cœur vu, et sa mémoire grimpe d'autant.
        "-threads", "2",
        "-ss", start.toFixed(3),
        "-t", seconds.toFixed(3),
        "-i", url,
        ...(pad
          ? [
              "-filter_complex", pingPong,
              "-map", "[v]",
              "-map", "0:a?",
              "-af", "apad",
              "-t", String(PART_SEND_MIN_SECONDS),
            ]
          : ["-vf", format]),
        // Genjutsu se paie à la seconde entamée : la coupe se fait à l'image
        // près, pour ne jamais déborder sur la seconde suivante.
        ...(engine === "genjutsu"
          ? // apad : sans lui, un passage au-delà de la fin du son serait tronqué.
            ["-af", "apad", "-frames:v", String(genjutsuFrames(seconds)), "-shortest"]
          : []),
        "-c:v", "libx264",
        "-threads", "2",
        "-preset", "veryfast",
        "-crf", "18",
        "-c:a", "aac",
        "-movflags", "+faststart",
        output,
      ],
      { timeout: 180_000 },
    ).catch((e) => {
      // Le message d'origine reprend la commande, lien signé compris, et
      // pas la raison : on garde la raison (code, signal, fin du message).
      const err = e as { code?: unknown; signal?: unknown; killed?: unknown; stderr?: unknown };
      const stderr = typeof err.stderr === "string" ? err.stderr.trim().slice(-300) : "";
      throw new Error(
        `ffmpeg (préparation ${start.toFixed(1)}s+${seconds.toFixed(1)}s) : code ${String(err.code)}, signal ${String(err.signal)}${err.killed ? ", tué" : ""}${stderr ? ` · ${stderr}` : ""}`,
      );
    });
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Première image d'un plan préparé (PNG) et sa taille, pour son image clé.
export async function firstFrame(part: Buffer) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const dir = await mkdtemp(path.join(tmpdir(), "twinpost-swap-"));
  try {
    const input = path.join(dir, "part.mp4");
    const output = path.join(dir, "first.png");
    await writeFile(input, part);
    const { stderr } = await execFileAsync(
      ffmpegPath,
      ["-hide_banner", "-i", input, "-frames:v", "1", output],
      { timeout: 60_000 },
    );
    const size = stderr.match(/Stream #.*Video:.*?, (\d{2,5})x(\d{2,5})[ ,[]/);
    return {
      png: await readFile(output),
      width: size ? Number(size[1]) : 1080,
      height: size ? Number(size[2]) : 1920,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Images JPEG (base64) réparties sur le passage [start, start + seconds] d'un
// clip (URL signée), pour le contrôle d'avant paiement (voir startSwap).
export async function sampleFrames(url: string, start: number, seconds: number, count: number) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const dir = await mkdtemp(path.join(tmpdir(), "twinpost-swap-"));
  try {
    await execFileAsync(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel", "error",
        "-ss", start.toFixed(3),
        "-t", seconds.toFixed(3),
        "-i", url,
        "-vf", `fps=${count}/${Math.max(seconds, 1).toFixed(3)},scale=512:-2`,
        "-frames:v", String(count),
        "-q:v", "4",
        path.join(dir, "f%02d.jpg"),
      ],
      { timeout: 90_000 },
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith(".jpg")).sort();
    return Promise.all(files.map(async (f) => (await readFile(path.join(dir, f))).toString("base64")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}


// Fait avancer un remplacement, plan par plan, puis le remonte. Appelé à
// chaque suivi (getGeneration). Un verrou dans les métadonnées garantit
// qu'un seul appel à la fois lance des requêtes pour cette génération.
export async function advanceSwap(generationId: string) {
  const admin = createAdminClient();
  const { data: generation } = await admin
    .from("generations")
    .select("id, user_id, stage, status, metadata, created_at")
    .eq("id", generationId)
    .eq("kind", "swap")
    .eq("status", "processing")
    .maybeSingle();
  if (!generation) return;
  if (generation.stage === "assembling") {
    // Montage interrompu (fonction coupée) : repris au bout de quelques minutes.
    const since = (generation.metadata as SwapMetadata | null)?.assembling_since;
    if (since && Date.now() - Date.parse(since) < ASSEMBLE_STALE_MS) return;
    await admin
      .from("generations")
      .update({ stage: "image" })
      .eq("id", generation.id)
      .eq("stage", "assembling")
      .eq("status", "processing");
    return;
  }
  if (generation.stage !== "image") return;

  const current = (generation.metadata ?? {}) as SwapMetadata;
  if (!current.swap_parts?.length) return;
  if (current.busy_until && Date.parse(current.busy_until) > Date.now()) return;
  const rev = current.rev ?? 0;
  const metadata: SwapMetadata = {
    ...current,
    rev: rev + 1,
    busy_until: new Date(Date.now() + LOCK_SECONDS * 1000).toISOString(),
  };
  const { data: claimed } = await admin
    .from("generations")
    .update({ metadata })
    .eq("id", generation.id)
    .eq("status", "processing")
    .eq("metadata->>rev", String(rev))
    .select("id");
  if (!claimed?.length) return;

  // Avancement enregistré sans attendre la fin du passage (même verrou).
  // Faux si l'écriture n'a pas eu lieu (verrou perdu, base injoignable).
  const persist = async (patch: Partial<SwapMetadata> = {}) => {
    for (let i = 0; i < 3; i++) {
      const { data, error } = await admin
        .from("generations")
        .update({ metadata: { ...metadata, ...patch } })
        .eq("id", generation.id)
        // Annulée en route (voir cancelSwap) : plus rien n'est envoyé.
        .eq("status", "processing")
        .eq("metadata->>rev", String(rev + 1))
        .select("id");
      if (!error) return Boolean(data?.length);
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
    return false;
  };

  // Échéance Genjutsu et Magic Hour : elle ne vise que les séquences encore en
  // attente de rendu (voir advanceParts). Un rendu fini reste récupéré par qui
  // revient tard.
  // Base neutre : deux rendus Genjutsu à la suite, deux fois plus de temps.
  const late =
    Date.now() - Date.parse(metadata.started_at ?? generation.created_at) >
    RENDER_DEADLINE_MS * (metadata.vessel ? 2 : 1);
  const expired = (metadata.engine === "genjutsu" || metadata.engine === "magichour") && late;

  let outcome: "continue" | "failed" | "assemble" = "continue";
  try {
    outcome = await advanceParts(generation, metadata, persist, expired, late);
  } catch (e) {
    console.error("advanceSwap", errorMessage(e));
    // Compte fal bloqué à l'envoi d'une image clé ou d'un plan : sans cela,
    // le remplacement réessaierait à chaque suivi, sans fin. Plan refait à la
    // demande : l'ancien reprend sa place, la vidéo reste entière.
    if (isOutOfCredit(e)) {
      const redone = metadata.swap_parts!.filter((p) => p.redo && p.stage !== "done");
      for (const part of redone) await abandonRedo(generation.id, part, OUT_OF_CREDIT_ERROR);
      outcome = redone.length ? "assemble" : await fail(generation.id, OUT_OF_CREDIT_ERROR);
    }
  }

  // Libère le verrou et enregistre l'avancement.
  await persist({ busy_until: null });

  if (outcome === "failed") {
    await removeParts(generation, metadata);
    await admin.rpc("fail_generation", { p_generation_id: generation.id });
    return;
  }
  if (outcome === "assemble") await assembleSwap(generation, metadata);
}

// Dossier des morceaux rendus. Ceux d'un aperçu gratuit n'ont pas encore leur
// filigrane : ils restent hors du dossier de l'utilisateur, qu'il peut lire.
function partsFolder(generation: { id: string; user_id: string }, metadata: SwapMetadata) {
  return metadata.trial ? `trials/${generation.id}` : `${generation.user_id}/${generation.id}`;
}

// Remplacement abandonné et remboursé : ses morceaux rendus ne restent pas
// téléchargeables.
async function removeParts(generation: { id: string; user_id: string }, metadata: SwapMetadata) {
  try {
    const bucket = createAdminClient().storage.from(GENERATIONS_BUCKET);
    const folder = partsFolder(generation, metadata);
    const { data: files } = await bucket.list(folder, { limit: 1000 });
    if (files?.length) await bucket.remove(files.map((f) => `${folder}/${f.name}`));
  } catch (e) {
    console.error("removeParts", errorMessage(e));
  }
}

async function advanceParts(
  generation: { id: string; user_id: string },
  metadata: SwapMetadata,
  persist: () => Promise<boolean>,
  // Échéance Genjutsu dépassée : les séquences encore en attente sont abandonnées.
  expired: boolean,
  // Même échéance, tous moteurs : les passes visage en attente sont abandonnées.
  late: boolean,
): Promise<"continue" | "failed" | "assemble"> {
  const parts = metadata.swap_parts!;
  const sheet = metadata.sheet!;
  const target = metadata.target;
  const genjutsu = metadata.engine === "genjutsu";
  const magichour = metadata.engine === "magichour";
  const webhookUrl = swapWebhookUrl(generation.id);
  const calledAt = Date.now();
  // Séquences Genjutsu en cours de rendu.
  let inFlight = parts.filter((p) => p.stage === "video" && p.predictionId).length;
  // Rendus finis, copiés dans le stockage tous en même temps.
  const copies: Promise<void>[] = [];

  // Passe visage abandonnée (échec, solde Magic Hour, échéance) : le morceau
  // est livré tel quel, signalé, et le prix de la passe rendu, une seule fois.
  // Vrai si l'avancement n'a pas pu être enregistré.
  const skipFace = async (part: SwapPart) => {
    const face = (part.face ??= {});
    face.predictionId = undefined;
    face.posting = false;
    face.skipped = true;
    part.stage = "check";
    if (face.refunded) return false;
    face.refunded = true;
    // Enregistré avant de rendre son prix : jamais deux fois.
    if (!(await persist())) return true;
    await createAdminClient().rpc("refund_swap_redo", {
      p_generation_id: generation.id,
      p_credits: facePassCredits(part.seconds),
    });
    return false;
  };

  // Abandon d'un plan.
  // - Refait à la demande : l'ancien reprend sa place, la vidéo reste entière.
  // - Genjutsu : un seul refus arrête tout, sans nouvel essai ni vidéo
  //   partielle ; les séquences encore en file sont annulées.
  // - Sinon tout le remplacement échoue, crédits rendus.
  const giveUp = async (part: SwapPart, error?: string) => {
    if (part.redo) {
      await abandonRedo(generation.id, part, error);
      return null;
    }
    if (genjutsu) {
      console.error("swap: refus Genjutsu, arrêt", generation.id, part.lastError ?? error ?? "");
      await cancelQueued(parts.filter((p) => p !== part));
      return fail(generation.id, error ?? GENJUTSU_UNAVAILABLE_ERROR);
    }
    return error ? fail(generation.id, error) : ("failed" as const);
  };

  for (const [i, part] of parts.entries()) {
    const stage = part.stage ?? "keyframe";

    if (stage === "keyframe") {
      // Les images clés suivantes attendent celle du premier plan.
      if (i > 0 && !metadata.anchor_url) continue;
      if (!part.keyframeRequest) {
        part.keyframeRequest = await createFalSwapKeyframe({
          firstFrameUrl: part.firstFrameUrl!,
          width: part.width ?? 1080,
          height: part.height ?? 1920,
          frontUrl: sheet.frontUrl,
          sideUrl: sheet.sideUrl,
          anchorUrl: i > 0 || part.redo ? metadata.anchor_url : undefined,
          target,
          webhookUrl,
        });
        part.keyframeAttempts = (part.keyframeAttempts ?? 0) + 1;
        continue;
      }
      const prediction = await getFalPrediction(part.keyframeRequest);
      if (!isTerminal(prediction.status)) continue;
      const url = outputUrlOf(prediction);
      if (prediction.status !== "succeeded" || !url) {
        if (prediction.outOfCredit) {
          const out = await giveUp(part, OUT_OF_CREDIT_ERROR);
          if (out) return out;
          continue;
        }
        if (part.redo && (prediction.refused || (part.keyframeAttempts ?? 1) >= MAX_ATTEMPTS)) {
          await abandonRedo(generation.id, part, prediction.refused ? CONTENT_REFUSED_ERROR : undefined);
          continue;
        }
        if (prediction.refused) return refuse(generation.id);
        if ((part.keyframeAttempts ?? 1) >= MAX_ATTEMPTS) return "failed";
        part.keyframeRequest = undefined;
        continue;
      }
      part.keyframeUrl = url;
      if (i === 0 && !part.redo) metadata.anchor_url = url;
      part.stage = "video";
    }

    if (part.stage === "video") {
      if (!part.predictionId) {
        if (genjutsu) {
          // Envoi précédent au résultat inconnu (fonction coupée en plein
          // envoi), ou échéance dépassée : on n'envoie plus.
          if (part.posting || expired) {
            const out = await giveUp(part);
            if (out) return out;
            continue;
          }
          if (part.retryAt && Date.now() < part.retryAt) continue;
          if (inFlight >= GENJUTSU_IN_FLIGHT) continue;
          if (Date.now() - calledAt > GENJUTSU_POST_WINDOW_MS) continue;
          if ((part.attempts ?? 0) >= MAX_ATTEMPTS) {
            const out = await giveUp(part);
            if (out) return out;
            continue;
          }
          // L'essai est compté et enregistré avant l'envoi : si l'appel meurt
          // pendant l'envoi, le suivi suivant ne renvoie rien. Sans cette
          // écriture (verrou perdu), rien n'est envoyé.
          part.attempts = (part.attempts ?? 0) + 1;
          part.posting = true;
          if (!(await persist())) {
            part.attempts -= 1;
            part.posting = false;
            return "continue";
          }
          try {
            // Méthode du mannequin : d'abord chaque personne du clip devient
            // son mannequin, puis chaque mannequin (repéré par sa couleur, et
            // non plus la personne) devient son personnage.
            const mannequins = metadata.vessel_mannequins;
            const people = metadata.characters?.map((c) => ({ urls: c.urls, target: c.target, object: c.object })) ?? [
              { urls: metadata.character_urls ?? [sheet.frontUrl], target, object: false },
            ];
            const mannequinPass = Boolean(metadata.vessel && mannequins?.length && !part.vesselUrl);
            part.predictionId = metadata.restyle && metadata.restyle_preset_id
              ? // Restyle : le style choisi, les images telles que déposées
                // (facultatives) et le prompt du créateur, sans réécriture.
                await createGenjutsuRestyle({
                  videoUrl: part.videoUrl!,
                  presetId: metadata.restyle_preset_id,
                  imageUrls: people.flatMap((c) => c.urls).filter(Boolean),
                  prompt: metadata.instructions,
                  quality: genjutsuSettingsOf(metadata).quality,
                  webhookUrl,
                })
              : mannequinPass
              ? await createGenjutsuSwap({
                  videoUrl: part.videoUrl!,
                  durationSeconds: part.seconds,
                  aspectRatio: metadata.aspect_ratio,
                  characters: mannequins!.map((m, k) => ({ imageUrls: [m.sheet_url], target: people[k]?.target })),
                  mannequins: mannequins!.map(({ figure, color }) => ({ figure, color })),
                  ...genjutsuSettingsOf(metadata),
                  webhookUrl,
                })
              : await createGenjutsuSwap({
                  videoUrl: part.vesselUrl ?? part.videoUrl!,
                  durationSeconds: part.seconds,
                  aspectRatio: metadata.aspect_ratio,
                  characters: people.map((c, k) => ({
                    imageUrls: c.urls,
                    target: part.vesselUrl && mannequins?.[k] ? mannequinTarget(mannequins[k].color) : c.target,
                    object: c.object,
                  })),
                  decorUrl: metadata.decor_url,
                  // Le mannequin est posé par Object Swap ; seule la passe
                  // des personnages suit le mode choisi.
                  transfer: metadata.transfer,
                  instructions: metadata.instructions,
                  directPrompt: metadata.direct_prompt,
                  ...genjutsuSettingsOf(metadata),
                  webhookUrl,
                });
          } catch (e) {
            console.error("createGenjutsuSwap", errorMessage(e));
            const status = (e as { status?: unknown } | null)?.status;
            const rejected = typeof status === "number" && status >= 400 && status < 500;
            // Refus net : rien n'a été créé ni facturé.
            if (rejected || higgsfieldBusy(e)) part.posting = false;
            if (higgsfieldBusy(e)) {
              // Compte saturé : on attend une place.
              part.attempts -= 1;
              part.waitingSince ??= Date.now();
              if (Date.now() - part.waitingSince > GENJUTSU_WAIT_MAX_MS) {
                const out = await giveUp(part);
                if (out) return out;
                continue;
              }
              part.retryAt = Date.now() + GENJUTSU_RETRY_MS;
              // Inutile d'envoyer les séquences suivantes pendant ce passage.
              inFlight = GENJUTSU_IN_FLIGHT;
              continue;
            }
            part.lastError = errorMessage(e).slice(0, 200);
            // Refus de Genjutsu (solde, contenu, requête) : on s'arrête là.
            const out = await giveUp(
              part,
              isOutOfCredit(e) ? GENJUTSU_UNAVAILABLE_ERROR : rejected ? GENJUTSU_REFUSED_ERROR : undefined,
            );
            if (out) return out;
            continue;
          }
          part.posting = false;
          part.retryAt = undefined;
          inFlight++;
          // Enregistré tout de suite : une requête perdue serait relancée,
          // donc payée deux fois.
          await persist();
          continue;
        }
        if (magichour) {
          // Envoi précédent au résultat inconnu (fonction coupée en plein
          // envoi), échéance dépassée ou essais épuisés : on n'envoie plus.
          if (part.posting || expired || (part.attempts ?? 0) >= MAX_ATTEMPTS) {
            const out = await giveUp(part);
            if (out) return out;
            continue;
          }
          // L'essai est enregistré avant l'envoi, comme pour Genjutsu.
          part.attempts = (part.attempts ?? 0) + 1;
          part.posting = true;
          if (!(await persist())) {
            part.attempts -= 1;
            part.posting = false;
            return "continue";
          }
          try {
            part.predictionId = await createMagicHourSwap(
              await magicHourInputs(metadata, part, generation.id),
            );
          } catch (e) {
            console.error("createMagicHourSwap", errorMessage(e));
            part.lastError = errorMessage(e).slice(0, 200);
            const status = (e as { status?: unknown } | null)?.status;
            const rejected = typeof status === "number" && status >= 400 && status < 500;
            // Refus net : rien n'a été créé ni facturé, on peut réessayer.
            if (rejected) part.posting = false;
            if (isOutOfCredit(e) || !rejected || part.attempts >= MAX_ATTEMPTS) {
              const out = await giveUp(part, isOutOfCredit(e) ? OUT_OF_CREDIT_ERROR : undefined);
              if (out) return out;
            }
            continue;
          }
          part.posting = false;
          // Enregistré tout de suite : une requête perdue serait relancée,
          // donc payée deux fois.
          await persist();
          continue;
        }
        part.predictionId = await createFalSwap({
          videoUrl: part.videoUrl!,
          frontUrl: sheet.frontUrl,
          sideUrl: sheet.sideUrl,
          keyframeUrl: part.keyframeUrl!,
          anchorUrl: i > 0 || part.redo ? metadata.anchor_url : undefined,
          target,
          webhookUrl,
        });
        part.attempts = (part.attempts ?? 0) + 1;
        continue;
      }
      let prediction: PredictionState;
      try {
        prediction = part.predictionId.startsWith("hf:")
          ? await getHiggsfieldPrediction(part.predictionId)
          : part.predictionId.startsWith("mh:")
            ? await getMagicHourPrediction(part.predictionId)
            : await getFalPrediction(part.predictionId);
        part.statusErrors = 0;
      } catch (e) {
        console.error("swap: suivi", errorMessage(e));
        part.statusErrors = (part.statusErrors ?? 0) + 1;
        if (part.statusErrors < MAX_STATUS_ERRORS && !expired) continue;
        const out = await giveUp(part);
        if (out) return out;
        continue;
      }
      if (!isTerminal(prediction.status)) {
        if (!expired) continue;
        // Rendu jamais revenu avant l'échéance.
        const out = await giveUp(part);
        if (out) return out;
        continue;
      }
      if (genjutsu) inFlight--;
      const url = outputUrlOf(prediction);
      if (prediction.status !== "succeeded" || !url) {
        part.lastError = prediction.error;
        // Genjutsu a refusé la séquence : tout s'arrête (voir giveUp).
        if (genjutsu) {
          const out = await giveUp(
            part,
            prediction.refused
              ? CONTENT_REFUSED_ERROR
              : prediction.outOfCredit
                ? GENJUTSU_UNAVAILABLE_ERROR
                : GENJUTSU_REFUSED_ERROR,
          );
          if (out) return out;
          continue;
        }
        if (prediction.outOfCredit) {
          const out = await giveUp(part, OUT_OF_CREDIT_ERROR);
          if (out) return out;
          continue;
        }
        if (prediction.refused || (part.attempts ?? 1) >= MAX_ATTEMPTS) {
          const out = await giveUp(part, prediction.refused ? CONTENT_REFUSED_ERROR : undefined);
          if (out) return out;
          continue;
        }
        part.predictionId = undefined;
        continue;
      }
      // Base neutre : la passe mannequin vient de finir. Son rendu devient la
      // source de la passe du personnage, envoyée au suivi suivant avec des
      // essais neufs (la passe mannequin réussie ne compte plus).
      if (genjutsu && metadata.vessel && metadata.vessel_mannequins?.length && !part.vesselUrl) {
        part.vesselUrl = url;
        part.predictionId = undefined;
        part.attempts = 0;
        part.retryAt = undefined;
        part.lastError = undefined;
        await persist();
        continue;
      }
      // Un plan refait ne prend pas le fichier de l'ancien, gardé en secours.
      const name = `part-${String(i).padStart(2, "0")}-${part.attempts ?? 1}${part.redo ? `-${Date.now()}` : ""}`;
      copies.push(
        copyOutputToStorage(url, `${partsFolder(generation, metadata)}/${name}`).then(
          (clipPath) => {
            part.clipPath = clipPath;
            part.face = undefined;
            // Magic Hour : pas de contrôle (voir l'en-tête). Option visage :
            // la passe Magic Hour d'abord.
            part.stage = magichour ? "done" : metadata.face ? "face" : "check";
          },
          // Copie ratée : le plan reste à l'étape vidéo, le suivi suivant la
          // retente sans rien renvoyer au fournisseur.
          (e) => console.error("swap: copie", errorMessage(e)),
        ),
      );
    }

    // Passe visage : Magic Hour pose le visage de la photo sur le morceau
    // rendu, puis le morceau part au contrôle. Même prudence à l'envoi que
    // pour Genjutsu ; si la passe rate, le morceau est livré sans elle.
    if (part.stage === "face") {
      const face = (part.face ??= {});
      if (!face.predictionId) {
        if (face.posting || late || (face.attempts ?? 0) >= MAX_ATTEMPTS) {
          if (await skipFace(part)) return "continue";
          continue;
        }
        face.attempts = (face.attempts ?? 0) + 1;
        face.posting = true;
        if (!(await persist())) {
          face.attempts -= 1;
          face.posting = false;
          return "continue";
        }
        try {
          face.predictionId = await createMagicHourSwap(
            await facePassInputs(metadata, part, i, generation.id),
          );
        } catch (e) {
          console.error("swap: passe visage", errorMessage(e));
          part.lastError = errorMessage(e).slice(0, 200);
          const status = (e as { status?: unknown } | null)?.status;
          const rejected = typeof status === "number" && status >= 400 && status < 500;
          if (rejected) face.posting = false;
          if (isOutOfCredit(e) || !rejected || face.attempts >= MAX_ATTEMPTS) {
            if (await skipFace(part)) return "continue";
          }
          continue;
        }
        face.posting = false;
        await persist();
        continue;
      }
      let prediction: PredictionState;
      try {
        prediction = await getMagicHourPrediction(face.predictionId);
        face.statusErrors = 0;
      } catch (e) {
        console.error("swap: suivi visage", errorMessage(e));
        face.statusErrors = (face.statusErrors ?? 0) + 1;
        if (face.statusErrors < MAX_STATUS_ERRORS && !late) continue;
        if (await skipFace(part)) return "continue";
        continue;
      }
      if (!isTerminal(prediction.status)) {
        if (!late) continue;
        if (await skipFace(part)) return "continue";
        continue;
      }
      const url = outputUrlOf(prediction);
      if (prediction.status !== "succeeded" || !url) {
        part.lastError = prediction.error;
        face.predictionId = undefined;
        if (prediction.outOfCredit || (face.attempts ?? 1) >= MAX_ATTEMPTS) {
          if (await skipFace(part)) return "continue";
        }
        continue;
      }
      const name = `part-${String(i).padStart(2, "0")}-${part.attempts ?? 1}-face${part.redo ? `-${Date.now()}` : ""}`;
      copies.push(
        copyOutputToStorage(url, `${generation.user_id}/${generation.id}/${name}`).then(
          (clipPath) => {
            part.clipPath = clipPath;
            face.done = true;
            part.stage = "check";
          },
          (e) => console.error("swap: copie visage", errorMessage(e)),
        ),
      );
    }
  }
  await Promise.all(copies);

  // Échéance dépassée et rendu fini impossible à copier : séquence abandonnée.
  if (expired) {
    for (const part of parts) {
      if (part.stage !== "video" || !part.predictionId) continue;
      const out = await giveUp(part);
      if (out) return out;
    }
  }

  // Sans Claude, les séquences passent directement en « done » sans contrôle.
  // Genjutsu : une séquence rendue est payée, rien à refaire d'office.
  for (const part of parts) {
    if (part.stage === "check") {
      part.stage = "done";
    }
  }

  if (!parts.every((p) => p.stage === "done" && p.clipPath)) return "continue";
  // Aucune séquence rendue : rien à livrer, tout est rendu.
  if (genjutsu && parts.every((p) => p.original)) return "failed";
  return "assemble";
}

// Magic Hour lit le clip et la photo du personnage sur des URLs signées
// refaites à l'envoi (celles du lancement expirent) et découpe le passage
// lui-même, à partir de son début dans le clip.
async function magicHourInputs(metadata: SwapMetadata, part: SwapPart, generationId: string) {
  const paths = [metadata.source_video_path, metadata.character_image_path];
  if (!paths.every((p): p is string => Boolean(p))) {
    throw Object.assign(new Error("clip ou photo du personnage introuvable"), { status: 400 });
  }
  const { data } = await createAdminClient()
    .storage.from(SWAP_INPUTS_BUCKET)
    .createSignedUrls(paths, 60 * 60);
  const [videoUrl, faceUrl] = (data ?? []).map((d) => d.signedUrl);
  if (!videoUrl || !faceUrl) {
    throw Object.assign(new Error("URL signée indisponible"), { status: 400 });
  }
  const startSeconds = (metadata.source_start ?? 0) + part.start;
  return {
    videoUrl,
    faceUrl,
    startSeconds,
    endSeconds: startSeconds + part.seconds,
    name: `twinpost ${generationId}`,
  };
}

// Passe visage : Magic Hour lit le morceau rendu (URL signée du stockage) et
// la photo du personnage, et traite le morceau entier. Sa durée est relue par
// ffmpeg : un plan court est prolongé, une séquence Genjutsu compte ses images.
async function facePassInputs(
  metadata: SwapMetadata,
  part: SwapPart,
  index: number,
  generationId: string,
) {
  const facePath = metadata.face_image_path ?? metadata.character_image_path;
  if (!part.clipPath || !facePath) {
    throw Object.assign(new Error("morceau ou photo du visage introuvable"), { status: 400 });
  }
  const admin = createAdminClient();
  const [clip, photo] = await Promise.all([
    admin.storage.from(GENERATIONS_BUCKET).createSignedUrl(part.clipPath, 60 * 60),
    admin.storage.from(SWAP_INPUTS_BUCKET).createSignedUrl(facePath, 60 * 60),
  ]);
  const videoUrl = clip.data?.signedUrl;
  const faceUrl = photo.data?.signedUrl;
  if (!videoUrl || !faceUrl) {
    throw Object.assign(new Error("URL signée indisponible"), { status: 400 });
  }
  const probe = await probeVideo(videoUrl).catch(() => null);
  return {
    videoUrl,
    faceUrl,
    startSeconds: 0,
    endSeconds: Math.max(0.1, probe?.seconds ?? part.seconds),
    name: `twinpost ${generationId} visage ${index}`,
  };
}

// Plan refait qui a raté : l'ancien plan reprend sa place, avec son état, et
// son prix est rendu. La raison est gardée pour prévenir le créateur : sans
// elle, il retrouve la même vidéo sans savoir pourquoi.
async function abandonRedo(generationId: string, part: SwapPart, error?: string) {
  const redo = part.redo!;
  await createAdminClient().rpc("refund_swap_redo", {
    p_generation_id: generationId,
    p_credits: redo.credits,
  });
  part.clipPath = redo.previousClipPath;
  part.original = redo.original;
  part.check = redo.check;
  part.redoFailed = error ?? "failed";
  part.stage = "done";
  part.redo = undefined;
}

// Annulation demandée par le créateur, avant le montage.
// - Plan refait : l'ancien reprend sa place, son prix est rendu, la vidéo
//   livrée reste.
// - Sinon le remplacement s'arrête, ses morceaux sont effacés et les crédits
//   rendus, sauf ceux des séquences déjà rendues (payées au fournisseur).
// Faux si rien n'a été annulé (déjà fini, en cours de montage, ou inconnu).
export async function cancelSwap(generationId: string, userId: string) {
  const admin = createAdminClient();
  const { data: generation } = await admin
    .from("generations")
    .select("id, user_id, status, stage, storage_path, credits_cost, metadata")
    .eq("id", generationId)
    .eq("user_id", userId)
    .eq("kind", "swap")
    .maybeSingle();
  if (!generation) return false;
  if (generation.status === "pending") {
    // Encore en préparation : startSwap ne la relancera pas (voir son « pending »).
    await admin.rpc("fail_generation", { p_generation_id: generation.id });
    return true;
  }
  if (generation.status !== "processing" || generation.stage !== "image") return false;

  const metadata = (generation.metadata ?? {}) as SwapMetadata;
  const parts = metadata.swap_parts ?? [];
  // Aperçu gratuit : déjà payé à Higgsfield, l'annuler rendrait l'essai.
  if (metadata.trial) return false;

  if (generation.storage_path) {
    const redone = parts.filter((p) => p.redo);
    for (const part of redone) {
      part.clipPath = part.redo!.previousClipPath;
      part.original = part.redo!.original;
      part.check = part.redo!.check;
      part.stage = "done";
    }
    const { data: claimed } = await admin
      .from("generations")
      .update({
        status: "completed",
        metadata: {
          ...metadata,
          swap_parts: parts.map((p) => ({ ...p, redo: undefined })),
          busy_until: null,
        },
      })
      .eq("id", generation.id)
      .eq("status", "processing")
      .eq("stage", "image")
      .select("id");
    if (!claimed?.length) return false;
    for (const part of redone) {
      await admin.rpc("refund_swap_redo", {
        p_generation_id: generation.id,
        p_credits: part.redo!.credits,
      });
    }
    return true;
  }

  const engine = metadata.engine ?? "kling";
  const kept = parts
    .filter((p) => p.stage === "done" && !p.original)
    .reduce(
      (sum, p) =>
        sum +
        swapShotCredits(p.seconds, engine, genjutsuSettingsOf(metadata), Boolean(metadata.face && p.face?.done)),
      0,
    );
  if (!kept) {
    await removeParts(generation, metadata);
    await admin.rpc("fail_generation", { p_generation_id: generation.id });
    return true;
  }
  const { data: claimed } = await admin
    .from("generations")
    .update({ status: "failed" })
    .eq("id", generation.id)
    .eq("status", "processing")
    .eq("stage", "image")
    .select("id");
  if (!claimed?.length) return false;
  await removeParts(generation, metadata);
  const refund = generation.credits_cost - kept;
  if (refund > 0) {
    await admin.rpc("refund_swap_redo", { p_generation_id: generation.id, p_credits: refund });
  }
  return true;
}

// Refus du filtre de contenu : message clair, crédits rendus.
function refuse(generationId: string) {
  return fail(generationId, CONTENT_REFUSED_ERROR);
}

// Séquences Genjutsu encore en file : annulées chez Higgsfield, qui ne le
// permet plus une fois le rendu commencé (celles-là restent facturées).
async function cancelQueued(parts: SwapPart[]) {
  await Promise.all(
    parts
      .filter((p) => p.stage === "video" && p.predictionId?.startsWith("hf:"))
      .map((p) => cancelHiggsfieldRequest(p.predictionId!).catch(() => false)),
  );
}

// Requête Genjutsu ni créée ni facturée : trop de requêtes en cours sur le
// compte (400), modèle verrouillé (423) ou pas encore prêt (503).
function higgsfieldBusy(e: unknown) {
  const status = (e as { status?: unknown } | null)?.status;
  return status === 423 || status === 503 || (status === 400 && /concurren/i.test(errorMessage(e)));
}

async function fail(generationId: string, error: string): Promise<"failed"> {
  await createAdminClient().from("generations").update({ error }).eq("id", generationId);
  return "failed";
}

async function assembleSwap(generation: { id: string; user_id: string }, metadata: SwapMetadata) {
  const admin = createAdminClient();
  // Verrou : un seul appelant fait le montage. Les essais sont comptés : un
  // montage coupé en route est repris (voir advanceSwap), pas indéfiniment.
  const attempts = (metadata.assemble_attempts ?? 0) + 1;
  const { data: claimed } = await admin
    .from("generations")
    .update({
      stage: "assembling",
      metadata: {
        ...metadata,
        busy_until: null,
        assemble_attempts: attempts,
        assembling_since: new Date().toISOString(),
      },
    })
    .eq("id", generation.id)
    .eq("stage", "image")
    .eq("status", "processing")
    .select("id, storage_path");
  if (!claimed?.length) return;
  // Vidéo déjà livrée : c'est un plan refait.
  const delivered = claimed[0].storage_path;
  const settled = { busy_until: null, assemble_attempts: 0, assembling_since: null };

  // Plan refait qui a raté : l'ancien a repris sa place, la vidéo livrée n'a
  // pas changé et n'est pas remontée.
  if (delivered && !metadata.swap_parts?.some((p) => p.redo)) {
    await admin
      .from("generations")
      .update({ status: "completed", metadata: { ...metadata, ...settled } })
      .eq("id", generation.id)
      .eq("status", "processing");
    return;
  }

  const giveUpAssembly = async () => {
    const parts = metadata.swap_parts ?? [];
    if (delivered) {
      // La vidéo livrée reste en place ; seul le plan refait est rendu.
      for (const part of parts.filter((p) => p.redo)) await abandonRedo(generation.id, part);
      await admin
        .from("generations")
        .update({ status: "completed", metadata: { ...metadata, ...settled } })
        .eq("id", generation.id)
        .eq("status", "processing");
      return;
    }
    // Genjutsu ou Magic Hour, une seule séquence : le rendu, déjà payé, est
    // livré tel quel plutôt que perdu.
    // Pas un aperçu gratuit : il sortirait sans filigrane.
    if (
      !metadata.trial &&
      (metadata.engine === "genjutsu" || metadata.engine === "magichour") &&
      parts.length === 1 &&
      parts[0].clipPath
    ) {
      await admin
        .from("generations")
        .update({ status: "completed", storage_path: parts[0].clipPath })
        .eq("id", generation.id)
        .eq("status", "processing");
      return;
    }
    await removeParts(generation, metadata);
    await admin.rpc("fail_generation", { p_generation_id: generation.id });
  };

  if (attempts > ASSEMBLE_ATTEMPTS) return giveUpAssembly();

  try {
    // Son d'origine du passage, continu d'un plan à l'autre.
    const { data: source } = metadata.source_video_path
      ? await admin.storage
          .from(SWAP_INPUTS_BUCKET)
          .createSignedUrl(metadata.source_video_path, 60 * 60)
      : { data: null };
    const storagePath = await concatenateParts({
      userId: generation.user_id,
      generationId: generation.id,
      fps: OUTPUT_FPS[metadata.engine ?? "kling"],
      parts: metadata.swap_parts!,
      sourceUrl: source?.signedUrl,
      sourceStart: metadata.source_start ?? 0,
      // Muse (B-Effect) : jamais tel quel. Son rendu dure la seconde pleine
      // et porte un son resynthétisé : le montage le recoupe à la durée du
      // passage, sur le son d'origine.
      asIs: !metadata.trial && metadata.engine === "genjutsu" && swapBackend(genjutsuSettingsOf(metadata)) === "genjutsu",
      watermark: metadata.trial,
    });
    for (const part of metadata.swap_parts!) part.redo = undefined;
    await admin
      .from("generations")
      .update({
        status: "completed",
        storage_path: storagePath,
        metadata: { ...metadata, ...settled },
      })
      .eq("id", generation.id)
      .eq("status", "processing");
    // Aperçu livré : le rendu brut, sans filigrane, ne sert plus.
    if (metadata.trial) await removeParts(generation, metadata);
  } catch (e) {
    console.error("advanceSwap: montage", errorMessage(e));
    if (attempts < ASSEMBLE_ATTEMPTS) {
      // Les rendus, payés, sont toujours dans le stockage : le suivi suivant
      // retente le montage.
      await admin
        .from("generations")
        .update({ stage: "image" })
        .eq("id", generation.id)
        .eq("stage", "assembling");
      return;
    }
    await giveUpAssembly();
  }
}

// Remonte les plans rendus à la taille du premier, chacun recoupé à sa durée
// d'origine, sur le son d'origine du passage (muet si le clip source n'a pas
// de son ou est introuvable).
async function concatenateParts(input: {
  userId: string;
  generationId: string;
  fps: number;
  parts: SwapPart[];
  sourceUrl?: string;
  sourceStart: number;
  // Genjutsu : une séquence seule est livrée sans être recompressée.
  asIs?: boolean;
  // Aperçu gratuit : le nom du site par-dessus l'image.
  watermark?: boolean;
}) {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  const bucket = createAdminClient().storage.from(GENERATIONS_BUCKET);
  const dir = await mkdtemp(path.join(tmpdir(), "twinpost-swap-"));
  try {
    const files = await Promise.all(
      input.parts.map(async (part, i) => {
        const { data, error } = await bucket.download(part.clipPath!);
        if (error) throw error;
        const file = path.join(dir, `${String(i).padStart(2, "0")}.mp4`);
        await writeFile(file, Buffer.from(await data.arrayBuffer()));
        return file;
      }),
    );
    const firstInfo = await execFileAsync(ffmpegPath, ["-hide_banner", "-i", files[0]]).then(
      (r) => r.stderr,
      (e: { stderr?: string }) => e.stderr ?? "",
    );
    const size = firstInfo.match(/Stream #.*Video:.*?, (\d{2,5})x(\d{2,5})[ ,[]/);
    const [width, height] = size ? [Number(size[1]), Number(size[2])] : [1080, 1920];
    const total = input.parts.reduce((sum, p) => sum + p.seconds, 0);
    const maxKbps = Math.floor(Math.min(16000, (MAX_VIDEO_MB * 8192) / Math.max(total, 1)));
    const source = input.sourceUrl
      ? ["-ss", input.sourceStart.toFixed(3), "-t", total.toFixed(3), "-i", input.sourceUrl]
      : [];
    const output = path.join(dir, "output.mp4");
    const storagePath = `${input.userId}/${input.generationId}.mp4`;
    const deliver = async () => {
      const { error } = await bucket.upload(storagePath, await readFile(output), {
        contentType: "video/mp4",
        upsert: true,
      });
      if (error) throw error;
      return storagePath;
    };

    // Une séquence Genjutsu seule, pas plus longue que le passage : l'image
    // est recopiée sans recompression, c'est le fichier que Higgsfield donne
    // sur son site. Remontée, elle perdait les trois quarts de son débit
    // (10 Mb/s rendus, 2,5 Mb/s livrés, mesuré le 2026-11-14). Le 1080p reste
    // donc en HEVC 10 bits, que certains navigateurs ne lisent pas : choix du
    // propriétaire, la qualité passe avant.
    const duration = firstInfo.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
    const rawSeconds = duration
      ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
      : Infinity;
    if (
      input.asIs &&
      files.length === 1 &&
      rawSeconds <= total + 0.1 &&
      (await stat(files[0])).size <= MAX_VIDEO_MB * 1024 * 1024
    ) {
      // Son du rendu s'il en a un, sinon celui du clip.
      const ownSound = /Stream #.*Audio:/.test(firstInfo);
      await execFileAsync(
        ffmpegPath,
        [
          "-hide_banner",
          "-loglevel", "error",
          "-i", files[0],
          ...(ownSound ? [] : source),
          "-map", "0:v:0",
          ...(ownSound
            ? ["-map", "0:a:0", "-c:a", "copy"]
            : input.sourceUrl
              ? ["-map", "1:a?", "-c:a", "aac", "-b:a", "192k", "-af", "apad", "-shortest"]
              : []),
          "-c:v", "copy",
          "-movflags", "+faststart",
          output,
        ],
        { timeout: 240_000 },
      );
      return await deliver();
    }

    // Chaque morceau occupe exactement ses images dans la vidéo finale,
    // comptées d'après ses bornes dans le passage : les arrondis ne
    // s'additionnent pas d'une jonction à l'autre, l'image reste calée sur le
    // son. Un rendu plus court que son morceau (Genjutsu rend un nombre
    // d'images imposé) est complété par sa dernière image.
    const frameAt = (seconds: number) => Math.round(seconds * input.fps);
    const filter =
      files
        .map((_, i) => {
          const part = input.parts[i];
          const frames = Math.max(1, frameAt(part.start + part.seconds) - frameAt(part.start));
          return (
            `[${i}:v]fps=${input.fps},tpad=stop_mode=clone:stop_duration=3,` +
            `trim=end_frame=${frames},setpts=PTS-STARTPTS,` +
            `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
            `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}];`
          );
        })
        .join("") +
      files.map((_, i) => `[v${i}]`).join("") +
      `concat=n=${files.length}:v=1:a=0${input.watermark ? "[joined];" : "[outv]"}` +
      // Aux deux tiers de la hauteur, sous le visage, sur 60 % de la largeur.
      (input.watermark
        ? `[${files.length + (input.sourceUrl ? 1 : 0)}:v]scale=${Math.round(width * 0.6)}:-1[mark];` +
          "[joined][mark]overlay=(W-w)/2:H*0.68-h/2[outv]"
        : "");
    const mark = path.join(dir, "mark.png");
    if (input.watermark) await writeFile(mark, WATERMARK_PNG);

    await execFileAsync(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel", "error",
        ...files.flatMap((f) => ["-i", f]),
        ...source,
        ...(input.watermark ? ["-i", mark] : []),
        "-filter_complex", filter,
        "-map", "[outv]",
        // apad : la vidéo fixe la durée, même si le son du clip s'arrête avant.
        ...(input.sourceUrl
          ? ["-map", `${files.length}:a?`, "-c:a", "aac", "-b:a", "192k", "-af", "apad", "-shortest"]
          : []),
        // Cadence imposée : en production les vidéos sortaient à 25 images/s,
        // soit une image doublée par seconde d'un rendu à 24.
        "-r", String(input.fps),
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "16",
        "-maxrate", `${maxKbps}k`,
        "-bufsize", `${maxKbps * 2}k`,
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        output,
      ],
      { timeout: 240_000 },
    );
    return await deliver();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
