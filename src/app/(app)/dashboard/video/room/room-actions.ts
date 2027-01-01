"use server";

import { cleanup, describeVideo, prepareRoomSource, renderRoomExport, type ExportInput } from "@/lib/edit-room";
import {
  extendInput,
  extensionPart,
  replacePieces,
  roomTool,
  ROOM_MAX_SECONDS,
  ROOM_MIN_SECONDS,
  segmentLimits,
  type RoomEdit,
} from "@/lib/edit-room-rules";
import { GENERATIONS_BUCKET, SWAP_INPUTS_BUCKET } from "@/lib/generation";
import { findModel } from "@/lib/model-catalog";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { probeVideo, trimClip } from "@/lib/swap";
import { checkCreations, startCreation, type CreationView } from "../../create/actions";
import { readFile } from "node:fs/promises";

// Editing Room : montages (une vidéo déposée, ses plans, ses modifications),
// lancement d'une modification sur un passage, export. Une modification est
// un rendu ordinaire (startCreation : prix, crédits, remboursement en cas
// d'échec) ; le montage ne fait que retenir où il se place.

const URL_TTL_SECONDS = 60 * 60 * 3;

export type RoomSummary = { id: string; name: string; seconds: number; createdAt: string; posterUrl: string | null };
export type RoomView = {
  id: string;
  name: string;
  seconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
  sourceUrl: string;
  stripUrl: string | null;
  posterUrl: string | null;
  cuts: number[];
  edits: RoomEdit[];
  creations: CreationView[];
  exportUrl: string | null;
};

async function currentUserId() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const roomDir = (userId: string, roomId: string) => `${userId}/rooms/${roomId}`;

type Admin = ReturnType<typeof createAdminClient>;

async function sign(admin: Admin, bucket: string, path: string | null, download?: string) {
  if (!path) return null;
  const { data } = await admin.storage
    .from(bucket)
    .createSignedUrl(path, URL_TTL_SECONDS, download ? { download } : undefined);
  return data?.signedUrl ?? null;
}

function editsOf(value: unknown): RoomEdit[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (e): e is RoomEdit =>
      Boolean(e) && typeof e === "object" && isId((e as RoomEdit).id) && isId((e as RoomEdit).creationId),
  );
}
function cutsOf(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((c): c is number => typeof c === "number" && Number.isFinite(c)) : [];
}

async function loadRoom(admin: Admin, userId: string, id: unknown) {
  if (!isId(id)) return null;
  const { data } = await admin.from("edit_rooms").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  return data;
}

// Montages de l'utilisateur ; « ready » est faux tant que la table n'existe
// pas (migration à passer).
export async function listRooms(): Promise<{ ready: boolean; rooms: RoomSummary[] }> {
  const userId = await currentUserId();
  if (!userId) return { ready: false, rooms: [] };
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("edit_rooms")
    .select("id, name, seconds, created_at, poster_path")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(60);
  if (error) return { ready: false, rooms: [] };
  const paths = data.map((r) => r.poster_path).filter((p): p is string => Boolean(p));
  const { data: signed } = paths.length
    ? await admin.storage.from(SWAP_INPUTS_BUCKET).createSignedUrls(paths, URL_TTL_SECONDS)
    : { data: [] };
  const urlOf = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return {
    ready: true,
    rooms: data.map((r) => ({
      id: r.id,
      name: r.name,
      seconds: r.seconds,
      createdAt: r.created_at,
      posterUrl: r.poster_path ? (urlOf.get(r.poster_path) ?? null) : null,
    })),
  };
}

export async function openRoom(id: unknown): Promise<RoomView | null> {
  const userId = await currentUserId();
  if (!userId) return null;
  const admin = createAdminClient();
  const row = await loadRoom(admin, userId, id);
  if (!row) return null;
  const edits = editsOf(row.edits);
  const [sourceUrl, stripUrl, posterUrl, exportUrl, creations] = await Promise.all([
    sign(admin, SWAP_INPUTS_BUCKET, row.source_path),
    sign(admin, SWAP_INPUTS_BUCKET, row.strip_path),
    sign(admin, SWAP_INPUTS_BUCKET, row.poster_path),
    sign(admin, SWAP_INPUTS_BUCKET, row.export_path, `${row.name || "owarde"}.mp4`),
    edits.length ? checkCreations(edits.slice(-20).map((e) => e.creationId)) : Promise.resolve([]),
  ]);
  if (!sourceUrl) return null;
  return {
    id: row.id,
    name: row.name,
    seconds: row.seconds,
    width: row.width,
    height: row.height,
    hasAudio: row.has_audio,
    sourceUrl,
    stripUrl,
    posterUrl,
    cuts: cutsOf(row.cuts),
    edits,
    creations,
    exportUrl,
  };
}

export type CreateRoomResult =
  | { ok: true; room: RoomView }
  | { ok: false; error: "auth" | "unavailable" | "too_long" | "too_short" | "invalid" | "failed" };

// Nouveau montage sur une vidéo déposée par le navigateur (swap-inputs) :
// copie de travail, bande d'aperçu, affiche et coupes, puis la ligne.
export async function createRoom(input: { path?: unknown; name?: unknown }): Promise<CreateRoomResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: "auth" };
  const path = input.path;
  if (typeof path !== "string" || !path.startsWith(`${userId}/`) || path.includes("..")) return { ok: false, error: "invalid" };
  const admin = createAdminClient();
  const ready = await admin.from("edit_rooms").select("id").limit(1);
  if (ready.error) return { ok: false, error: "unavailable" };

  const url = await sign(admin, SWAP_INPUTS_BUCKET, path);
  const probe = url ? await probeVideo(url).catch(() => null) : null;
  if (!url || !probe) return { ok: false, error: "invalid" };
  if (probe.seconds > ROOM_MAX_SECONDS + 0.5) return { ok: false, error: "too_long" };
  if (probe.seconds < ROOM_MIN_SECONDS) return { ok: false, error: "too_short" };

  const id = crypto.randomUUID();
  const dir = roomDir(userId, id);
  let prepared: Awaited<ReturnType<typeof prepareRoomSource>> | null = null;
  try {
    prepared = await prepareRoomSource(url, probe.hdr);
    const upload = async (file: string, name: string, type: string) => {
      const { error } = await admin.storage
        .from(SWAP_INPUTS_BUCKET)
        .upload(`${dir}/${name}`, await readFile(file), { contentType: type, upsert: true });
      if (error) throw new Error(`dépôt ${name} : ${error.message}`);
      return `${dir}/${name}`;
    };
    const [source, strip, poster] = await Promise.all([
      upload(prepared.video, "source.mp4", "video/mp4"),
      upload(prepared.strip, "strip.jpg", "image/jpeg"),
      upload(prepared.poster, "poster.jpg", "image/jpeg"),
    ]);
    const name =
      typeof input.name === "string" ? input.name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/\s+/g, " ").trim().slice(0, 100) : "";
    const { error } = await admin.from("edit_rooms").insert({
      id,
      user_id: userId,
      name,
      source_path: source,
      strip_path: strip,
      poster_path: poster,
      seconds: prepared.seconds,
      width: prepared.width,
      height: prepared.height,
      has_audio: prepared.hasAudio,
      cuts: prepared.cuts,
    });
    if (error) throw new Error(error.message);
    // La vidéo déposée n'est plus utile : la copie de travail la remplace.
    await admin.storage.from(SWAP_INPUTS_BUCKET).remove([path]);
  } catch (e) {
    console.error("createRoom", e instanceof Error ? e.message.slice(0, 300) : e);
    return { ok: false, error: "failed" };
  } finally {
    if (prepared) await cleanup(prepared.dir);
  }
  const room = await openRoom(id);
  return room ? { ok: true, room } : { ok: false, error: "failed" };
}

export async function renameRoom(id: unknown, name: unknown) {
  const userId = await currentUserId();
  if (!userId || !isId(id) || typeof name !== "string") return false;
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 100);
  const { error } = await createAdminClient()
    .from("edit_rooms")
    .update({ name: clean, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId);
  return !error;
}

// Coupes (plans) choisies dans la timeline.
export async function setRoomCuts(id: unknown, cuts: unknown) {
  const userId = await currentUserId();
  if (!userId) return false;
  const admin = createAdminClient();
  const row = await loadRoom(admin, userId, id);
  if (!row) return false;
  const clean = [...new Set(cutsOf(cuts).map((c) => Math.round(c * 100) / 100))]
    .filter((c) => c > 0.1 && c < row.seconds - 0.1)
    .sort((a, b) => a - b)
    .slice(0, 400);
  const { error } = await admin.from("edit_rooms").update({ cuts: clean, updated_at: new Date().toISOString() }).eq("id", row.id);
  return !error;
}

export async function updateRoomEdit(roomId: unknown, editId: unknown, change: { visible?: unknown; remove?: unknown }) {
  const userId = await currentUserId();
  if (!userId) return false;
  const admin = createAdminClient();
  const row = await loadRoom(admin, userId, roomId);
  if (!row) return false;
  const edits = editsOf(row.edits);
  const next = change.remove
    ? edits.filter((e) => e.id !== editId)
    : edits.map((e) => (e.id === editId && typeof change.visible === "boolean" ? { ...e, visible: change.visible } : e));
  const { error } = await admin.from("edit_rooms").update({ edits: next, updated_at: new Date().toISOString() }).eq("id", row.id);
  return !error;
}

export async function deleteRoom(id: unknown) {
  const userId = await currentUserId();
  if (!userId || !isId(id)) return false;
  const admin = createAdminClient();
  const row = await loadRoom(admin, userId, id);
  if (!row) return false;
  const files = [row.source_path, row.strip_path, row.poster_path, row.export_path].filter((p): p is string => Boolean(p));
  const { data: segments } = await admin.storage.from(SWAP_INPUTS_BUCKET).list(roomDir(userId, row.id), { limit: 1000 });
  for (const f of segments ?? []) files.push(`${roomDir(userId, row.id)}/${f.name}`);
  if (files.length) await admin.storage.from(SWAP_INPUTS_BUCKET).remove([...new Set(files)]);
  const { error } = await admin.from("edit_rooms").delete().eq("id", row.id);
  return !error;
}

export type StartEditResult =
  | { ok: true; edit: RoomEdit; creation: CreationView; credits: number }
  | { ok: false; error: "auth" | "invalid" | "missing" | "credits" | "too_long" | "too_short" | "failed" | "unavailable" | "plan"; need?: number };

// Lance une modification sur un passage : le passage est découpé dans la
// copie de travail et envoyé au modèle de l'outil avec la consigne.
export async function startRoomEdit(input: {
  roomId?: unknown;
  tool?: unknown;
  model?: unknown;
  start?: unknown;
  end?: unknown;
  prompt?: unknown;
  imagePath?: unknown;
  settings?: unknown;
}): Promise<StartEditResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: "auth" };
  const tool = roomTool(input.tool);
  const model = findModel(input.model);
  if (!tool || !model || !tool.models.includes(model.id)) return { ok: false, error: "invalid" };
  const admin = createAdminClient();
  const row = await loadRoom(admin, userId, input.roomId);
  if (!row) return { ok: false, error: "invalid" };

  let start: number;
  let end: number;
  if (tool.kind === "extend") {
    ({ start, end } = extendInput(row.seconds));
  } else {
    start = Math.max(0, Number(input.start));
    end = Math.min(row.seconds, Number(input.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return { ok: false, error: "invalid" };
    const { min, max } = segmentLimits(model.id);
    if (end - start < min) return { ok: false, error: "too_short" };
    if (end - start > max + 0.05) return { ok: false, error: "too_long" };
  }

  const text = typeof input.prompt === "string" ? input.prompt.replace(/\s+/g, " ").trim().slice(0, 2000) : "";
  if (tool.prompt === "required" && !text) return { ok: false, error: "missing" };
  const imagePath = typeof input.imagePath === "string" ? input.imagePath : null;
  if (tool.image === "required" && !imagePath) return { ok: false, error: "missing" };

  // Passage découpé dans la copie de travail.
  const sourceUrl = await sign(admin, SWAP_INPUTS_BUCKET, row.source_path);
  if (!sourceUrl) return { ok: false, error: "failed" };
  let segmentPath: string;
  try {
    const clip = await trimClip(sourceUrl, start, end - start);
    segmentPath = `${roomDir(userId, row.id)}/seg-${crypto.randomUUID()}.mp4`;
    const { error } = await admin.storage
      .from(SWAP_INPUTS_BUCKET)
      .upload(segmentPath, clip.data, { contentType: "video/mp4" });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("startRoomEdit découpe", e instanceof Error ? e.message.slice(0, 300) : e);
    return { ok: false, error: "failed" };
  }

  // Consigne envoyée au modèle, selon l'outil.
  const keep = "Keep the exact same body motion, gestures, timing, camera movement, framing and lighting.";
  const prompt =
    tool.id === "swap"
      ? `Replace the main person in the video with the person shown in the reference image, same face, hair, body and outfit. ${keep}${text ? ` ${text}` : ""}`
      : tool.id === "scene"
        ? `${text} Keep the people, their motion and timing, and the camera movement exactly as in the original video.`
        : tool.id === "motion"
          ? text || "The character from the image performs exactly the motion of the video."
          : text || "Continue the scene naturally: same people, same place, same camera style and lighting.";

  // Champs du modèle : le passage dans son champ vidéo, la photo dans son
  // champ image.
  const mediaFields = model.fields.filter((f) => f.kind === "media");
  const videoField =
    mediaFields.find((f) => f.kind === "media" && f.media === "video" && f.required) ??
    mediaFields.find((f) => f.kind === "media" && f.media === "video");
  const imageField = mediaFields.find((f) => f.kind === "media" && f.media === "image");
  if (!videoField) return { ok: false, error: "invalid" };
  const media: Record<string, string[]> = { [videoField.key]: [segmentPath] };
  if (imagePath && imageField) media[imageField.key] = [imagePath];

  const given = input.settings && typeof input.settings === "object" ? (input.settings as Record<string, unknown>) : {};
  const params: Record<string, string> = { prompt };
  for (const key of ["resolution", "mode", "duration"]) if (given[key] !== undefined) params[key] = String(given[key]);
  if (model.fields.some((f) => f.key === "generate_audio")) params.generate_audio = tool.kind === "extend" ? "true" : "false";
  if (model.fields.some((f) => f.key === "keep_original_sound")) params.keep_original_sound = "yes";
  if (model.fields.some((f) => f.key === "character_orientation")) params.character_orientation = "video";

  const res = await startCreation({ page: "video-edit", model: model.id, params, media });
  if (!res.ok) {
    await admin.storage.from(SWAP_INPUTS_BUCKET).remove([segmentPath]);
    return { ok: false, error: res.error === "too_long" ? "too_long" : res.error, need: res.need };
  }

  const edit: RoomEdit = {
    id: crypto.randomUUID(),
    creationId: res.creation.id,
    tool: tool.id,
    start: Math.round(start * 1000) / 1000,
    end: Math.round(end * 1000) / 1000,
    visible: true,
    ...(tool.kind === "extend" ? { seconds: Number(res.creation.params.duration ?? 5) } : {}),
  };
  // Relu juste avant l'écriture : une autre modification a pu s'ajouter.
  const fresh = await loadRoom(admin, userId, row.id);
  await admin
    .from("edit_rooms")
    .update({ edits: [...editsOf(fresh?.edits ?? row.edits), edit], updated_at: new Date().toISOString() })
    .eq("id", row.id);
  return { ok: true, edit, creation: res.creation, credits: res.credits };
}

// Export du montage : les modifications visibles et prêtes, posées sur le
// clip, puis la dernière prolongation. Gratuit.
export async function exportRoom(id: unknown): Promise<{ ok: true; url: string } | { ok: false }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false };
  const admin = createAdminClient();
  const row = await loadRoom(admin, userId, id);
  if (!row) return { ok: false };
  const edits = editsOf(row.edits).filter((e) => e.visible);
  const { data: rows } = edits.length
    ? await admin
        .from("creations")
        .select("id, status, outputs")
        .eq("user_id", userId)
        .in(
          "id",
          edits.map((e) => e.creationId),
        )
    : { data: [] };
  const outputOf = new Map(
    (rows ?? []).filter((r) => r.status === "ready" && r.outputs.length).map((r) => [r.id, r.outputs[0]]),
  );
  const ready = edits.filter((e) => outputOf.has(e.creationId));
  const replace = ready.filter((e) => roomTool(e.tool)?.kind === "replace");
  const extend = ready.filter((e) => roomTool(e.tool)?.kind === "extend").at(-1);

  try {
    const sourceUrl = await sign(admin, SWAP_INPUTS_BUCKET, row.source_path);
    if (!sourceUrl) return { ok: false };
    const pieces = replacePieces(row.seconds, replace);
    const used = new Set(pieces.flatMap((p) => (p.src === "edit" ? [p.editId] : [])));
    const editInputs: Record<string, ExportInput> = {};
    for (const e of replace) {
      if (!used.has(e.id)) continue;
      const url = await sign(admin, GENERATIONS_BUCKET, outputOf.get(e.creationId)!);
      if (url) editInputs[e.id] = { url, hasAudio: false };
    }
    let extension: { input: ExportInput; offset: number; length: number } | undefined;
    if (extend) {
      const url = await sign(admin, GENERATIONS_BUCKET, outputOf.get(extend.creationId)!);
      const info = url ? await describeVideo(url) : null;
      if (url && info) extension = { input: { url, hasAudio: info.hasAudio }, ...extensionPart(info.seconds, extend) };
    }
    const data = await renderRoomExport({
      source: { url: sourceUrl, hasAudio: row.has_audio },
      seconds: row.seconds,
      width: row.width,
      height: row.height,
      pieces,
      edits: editInputs,
      extension,
    });
    const path = `${roomDir(userId, row.id)}/export-${Date.now()}.mp4`;
    const { error } = await admin.storage.from(SWAP_INPUTS_BUCKET).upload(path, data, { contentType: "video/mp4" });
    if (error) throw new Error(error.message);
    if (row.export_path) await admin.storage.from(SWAP_INPUTS_BUCKET).remove([row.export_path]);
    await admin.from("edit_rooms").update({ export_path: path, updated_at: new Date().toISOString() }).eq("id", row.id);
    const url = await sign(admin, SWAP_INPUTS_BUCKET, path, `${row.name || "owarde"}.mp4`);
    return url ? { ok: true, url } : { ok: false };
  } catch (e) {
    console.error("exportRoom", e instanceof Error ? e.message.slice(0, 300) : e);
    return { ok: false };
  }
}
