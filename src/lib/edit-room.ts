import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { stripTiles as tilesFor, type Piece } from "@/lib/edit-room-rules";
import { detectCuts } from "@/lib/swap";

// Editing Room, côté serveur : la vidéo déposée est ramenée une fois pour
// toutes en H.264 (lecture dans tous les navigateurs, montage à l'image
// près), avec sa bande d'aperçu et ses plans ; l'export remonte le clip
// avec les modifications, sur son son d'origine. Rien n'est facturé ici.

const execFileAsync = promisify(execFile);

function ffmpeg() {
  if (!ffmpegPath) throw new Error("ffmpeg indisponible sur cette plateforme");
  return ffmpegPath;
}

// Jamais la commande dans l'erreur (elle porte des URL signées).
async function run(args: string[], timeout: number, label: string) {
  try {
    return await execFileAsync(ffmpeg(), ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      timeout,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (e) {
    const err = e as { code?: unknown; signal?: unknown; stderr?: unknown };
    const stderr = typeof err.stderr === "string" ? err.stderr.trim().slice(-300) : "";
    throw new Error(`ffmpeg (${label}) : code ${String(err.code)}, signal ${String(err.signal)}${stderr ? ` · ${stderr}` : ""}`);
  }
}

// Description d'un fichier par ffmpeg : durée, taille de l'image, son.
export async function describeVideo(input: string) {
  const stderr = await execFileAsync(ffmpeg(), ["-hide_banner", "-i", input], { timeout: 30_000 }).then(
    (r) => r.stderr,
    (e: { stderr?: string }) => e.stderr ?? "",
  );
  const d = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const size = stderr.match(/Stream #.*Video:.*?, (\d{2,5})x(\d{2,5})[ ,[]/);
  if (!d || !size) return null;
  let width = Number(size[1]);
  let height = Number(size[2]);
  if (/rotation of -?90|rotate\s*:\s*-?(90|270)/.test(stderr)) [width, height] = [height, width];
  return {
    seconds: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    width,
    height,
    hasAudio: /Stream #.*Audio:/.test(stderr),
    hdr: /Video:.*(arib-std-b67|smpte2084)/.test(stderr),
  };
}

// Côté court ramené à 1080 au plus, dimensions paires.
const FIT =
  "scale='if(lt(iw,ih),trunc(min(iw,1080)/2)*2,-2)':'if(lt(iw,ih),-2,trunc(min(ih,1080)/2)*2)'";
const TONEMAP =
  "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv";

export type PreparedSource = {
  dir: string;
  video: string;
  strip: string;
  poster: string;
  stripTiles: number;
  seconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
  cuts: number[];
};

// Vidéo déposée → copie de travail (H.264 30 i/s, son AAC), bande d'aperçu
// (une image toutes les ~2 s, mises bout à bout), affiche et coupes. Le
// dossier temporaire est à effacer par l'appelant (cleanup).
export async function prepareRoomSource(url: string, hdr: boolean): Promise<PreparedSource> {
  const dir = await mkdtemp(path.join(tmpdir(), "owarde-room-"));
  const video = path.join(dir, "source.mp4");
  const strip = path.join(dir, "strip.jpg");
  const poster = path.join(dir, "poster.jpg");
  try {
    const encode = (filter: string) =>
      run(
        [
          "-i", url,
          "-map", "0:v:0",
          "-map", "0:a:0?",
          "-vf", `${filter},fps=30,setsar=1,format=yuv420p`,
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-crf", "21",
          "-maxrate", "6M",
          "-bufsize", "12M",
          "-threads", "2",
          "-c:a", "aac",
          "-b:a", "160k",
          "-ar", "48000",
          "-ac", "2",
          "-movflags", "+faststart",
          video,
        ],
        280_000,
        "préparation",
      );
    if (hdr) await encode(`${FIT},${TONEMAP}`).catch(() => encode(FIT));
    else await encode(FIT);

    const info = await describeVideo(video);
    if (!info) throw new Error("ffmpeg (préparation) : vidéo illisible");
    const stripTiles = tilesFor(info.seconds);
    await run(
      ["-i", video, "-vf", `fps=${(stripTiles / info.seconds).toFixed(5)},scale=-2:96,tile=${stripTiles}x1`, "-frames:v", "1", "-q:v", "5", strip],
      60_000,
      "bande",
    );
    await run(
      ["-ss", Math.min(1, info.seconds / 2).toFixed(2), "-i", video, "-frames:v", "1", "-vf", "scale=-2:360", "-q:v", "4", poster],
      30_000,
      "affiche",
    );
    const cuts = await detectCuts(video, 0, info.seconds).catch(() => []);
    return { dir, video, strip, poster, stripTiles, ...info, cuts: cuts.map((c) => Math.round(c * 100) / 100) };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

export async function cleanup(dir: string) {
  await rm(dir, { recursive: true, force: true });
}

// Une entrée du montage : le clip d'origine, ou le rendu d'une modification.
export type ExportInput = { url: string; hasAudio: boolean };

// Export : chaque pièce (passage d'origine ou rendu) ramenée à la taille du
// clip, 30 i/s, mises bout à bout ; un rendu trop court tient sa dernière
// image. Son : celui du clip d'origine sur toute sa durée, puis celui de la
// prolongation (ou un silence).
export async function renderRoomExport(input: {
  source: ExportInput;
  seconds: number;
  width: number;
  height: number;
  pieces: Piece[];
  edits: Record<string, ExportInput>;
  extension?: { input: ExportInput; offset: number; length: number };
}) {
  const dir = await mkdtemp(path.join(tmpdir(), "owarde-export-"));
  const output = path.join(dir, "export.mp4");
  try {
    const inputs: ExportInput[] = [input.source];
    const indexOf = new Map<string, number>();
    for (const p of input.pieces) {
      if (p.src !== "edit" || indexOf.has(p.editId)) continue;
      const e = input.edits[p.editId];
      if (!e) continue;
      indexOf.set(p.editId, inputs.length);
      inputs.push(e);
    }
    let extIndex = -1;
    if (input.extension) {
      extIndex = inputs.length;
      inputs.push(input.extension.input);
    }

    const W = input.width;
    const H = input.height;
    const shape = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p`;
    const filters: string[] = [];
    const labels: string[] = [];
    // Une entrée lue par plusieurs pièces est d'abord dédoublée.
    const uses = new Map<number, number>();
    const plan: { index: number; label: string; filter: (src: string) => string }[] = [];
    input.pieces.forEach((p, i) => {
      const len = (p.to - p.from).toFixed(3);
      const index = p.src === "source" ? 0 : indexOf.get(p.editId);
      if (index === undefined) {
        // Rendu introuvable : le passage d'origine à la place.
        plan.push({
          index: 0,
          label: `v${i}`,
          filter: (src) => `${src}trim=start=${p.from.toFixed(3)}:duration=${len},setpts=PTS-STARTPTS,${shape}[v${i}]`,
        });
      } else if (p.src === "source") {
        plan.push({
          index,
          label: `v${i}`,
          filter: (src) => `${src}trim=start=${p.from.toFixed(3)}:duration=${len},setpts=PTS-STARTPTS,${shape}[v${i}]`,
        });
      } else {
        plan.push({
          index,
          label: `v${i}`,
          filter: (src) =>
            `${src}trim=start=${p.offset.toFixed(3)},setpts=PTS-STARTPTS,${shape},tpad=stop_mode=clone:stop_duration=3,trim=duration=${len},setpts=PTS-STARTPTS[v${i}]`,
        });
      }
      labels.push(`[v${i}]`);
    });
    if (input.extension) {
      const { offset, length } = input.extension;
      plan.push({
        index: extIndex,
        label: "vx",
        filter: (src) =>
          `${src}trim=start=${offset.toFixed(3)}:duration=${length.toFixed(3)},setpts=PTS-STARTPTS,${shape}[vx]`,
      });
      labels.push("[vx]");
    }
    for (const step of plan) uses.set(step.index, (uses.get(step.index) ?? 0) + 1);
    const taken = new Map<number, number>();
    for (const [index, count] of uses) {
      if (count > 1) filters.push(`[${index}:v]split=${count}${Array.from({ length: count }, (_, k) => `[s${index}_${k}]`).join("")}`);
    }
    for (const step of plan) {
      const count = uses.get(step.index) ?? 1;
      const k = taken.get(step.index) ?? 0;
      taken.set(step.index, k + 1);
      filters.push(step.filter(count > 1 ? `[s${step.index}_${k}]` : `[${step.index}:v]`));
    }
    filters.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[vout]`);

    const audio = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
    const S = input.seconds.toFixed(3);
    filters.push(
      input.source.hasAudio
        ? `[0:a]atrim=0:${S},asetpts=PTS-STARTPTS,${audio},apad=whole_dur=${S}[a0]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${S},${audio}[a0]`,
    );
    let aout = "[a0]";
    if (input.extension) {
      const { offset, length } = input.extension;
      const L = length.toFixed(3);
      filters.push(
        input.extension.input.hasAudio
          ? `[${extIndex}:a]atrim=start=${offset.toFixed(3)}:duration=${L},asetpts=PTS-STARTPTS,${audio},apad=whole_dur=${L}[ax]`
          : `anullsrc=r=48000:cl=stereo,atrim=duration=${L},${audio}[ax]`,
      );
      filters.push(`[a0][ax]concat=n=2:v=0:a=1[aout]`);
      aout = "[aout]";
    }

    await run(
      [
        ...inputs.flatMap((i) => ["-i", i.url]),
        "-filter_complex", filters.join(";"),
        "-map", "[vout]",
        "-map", aout,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "19",
        "-threads", "2",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        output,
      ],
      285_000,
      "export",
    );
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
