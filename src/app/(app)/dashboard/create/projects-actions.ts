"use server";

import { GENERATIONS_BUCKET } from "@/lib/generation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Projets et dossiers du Cinema Studio : créer, renommer, supprimer, ranger
// des rendus, corbeille. Chaque écriture vérifie que tout appartient bien à
// l'utilisateur. Supprimer un projet ou un dossier ne supprime aucun rendu.

export type ProjectView = { id: string; name: string; updatedAt: string };
export type FolderView = { id: string; projectId: string; name: string; color: FolderColor };
export type FolderColor = "blue" | "green" | "violet" | "pink" | "orange" | "yellow";
export type ProjectData = { ready: boolean; projects: ProjectView[]; folders: FolderView[] };

const COLORS: FolderColor[] = ["blue", "green", "violet", "pink", "orange", "yellow"];

async function currentUserId() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

const cleanName = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

// Projets et dossiers de l'utilisateur. « ready » est faux tant que la
// migration n'est pas passée : le studio cache alors le panneau.
export async function listProjectData(): Promise<ProjectData> {
  const userId = await currentUserId();
  if (!userId) return { ready: false, projects: [], folders: [] };
  const admin = createAdminClient();
  const [projects, folders] = await Promise.all([
    admin.from("projects").select("id, name, updated_at").eq("user_id", userId).order("updated_at", { ascending: false }),
    admin.from("project_folders").select("id, project_id, name, color").eq("user_id", userId).order("created_at"),
  ]);
  if (projects.error || folders.error) return { ready: false, projects: [], folders: [] };
  return {
    ready: true,
    projects: projects.data.map((p) => ({ id: p.id, name: p.name, updatedAt: p.updated_at })),
    folders: folders.data.map((f) => ({
      id: f.id,
      projectId: f.project_id,
      name: f.name,
      color: (COLORS as string[]).includes(f.color) ? (f.color as FolderColor) : "blue",
    })),
  };
}

export async function createProject(name: unknown): Promise<ProjectView | null> {
  const userId = await currentUserId();
  const clean = cleanName(name, 80);
  if (!userId || !clean) return null;
  const { data } = await createAdminClient()
    .from("projects")
    .insert({ user_id: userId, name: clean })
    .select("id, name, updated_at")
    .single();
  return data ? { id: data.id, name: data.name, updatedAt: data.updated_at } : null;
}

export async function renameProject(id: unknown, name: unknown) {
  const userId = await currentUserId();
  const clean = cleanName(name, 80);
  if (!userId || !isId(id) || !clean) return false;
  const { error } = await createAdminClient()
    .from("projects")
    .update({ name: clean, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId);
  return !error;
}

// Ses rendus reviennent hors projet (la base les détache), ses dossiers
// disparaissent avec lui.
export async function deleteProject(id: unknown) {
  const userId = await currentUserId();
  if (!userId || !isId(id)) return false;
  const { error } = await createAdminClient().from("projects").delete().eq("id", id).eq("user_id", userId);
  return !error;
}

export async function createFolder(projectId: unknown, name: unknown, color: unknown): Promise<FolderView | null> {
  const userId = await currentUserId();
  const clean = cleanName(name, 60);
  if (!userId || !isId(projectId) || !clean) return null;
  const admin = createAdminClient();
  const { data: project } = await admin.from("projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
  if (!project) return null;
  const tint = (COLORS as unknown[]).includes(color) ? (color as FolderColor) : "blue";
  const { data } = await admin
    .from("project_folders")
    .insert({ user_id: userId, project_id: projectId, name: clean, color: tint })
    .select("id, project_id, name")
    .single();
  return data ? { id: data.id, projectId: data.project_id, name: data.name, color: tint } : null;
}

export async function updateFolder(id: unknown, changes: { name?: unknown; color?: unknown }) {
  const userId = await currentUserId();
  if (!userId || !isId(id)) return false;
  const update: { name?: string; color?: string } = {};
  const clean = cleanName(changes.name, 60);
  if (clean) update.name = clean;
  if ((COLORS as unknown[]).includes(changes.color)) update.color = changes.color as string;
  if (!Object.keys(update).length) return false;
  const { error } = await createAdminClient().from("project_folders").update(update).eq("id", id).eq("user_id", userId);
  return !error;
}

// Ses rendus restent dans le projet, hors dossier.
export async function deleteFolder(id: unknown) {
  const userId = await currentUserId();
  if (!userId || !isId(id)) return false;
  const { error } = await createAdminClient().from("project_folders").delete().eq("id", id).eq("user_id", userId);
  return !error;
}

const ownIds = (ids: unknown) => (Array.isArray(ids) ? ids.filter(isId).slice(0, 100) : []);

// Range des rendus : dans un projet (et un dossier de ce projet), ou hors
// projet avec projectId nul.
export async function moveCreations(ids: unknown, projectId: unknown, folderId: unknown) {
  const userId = await currentUserId();
  const list = ownIds(ids);
  if (!userId || !list.length) return false;
  const admin = createAdminClient();
  let project: string | null = null;
  let folder: string | null = null;
  if (projectId !== null) {
    if (!isId(projectId)) return false;
    const { data } = await admin.from("projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (!data) return false;
    project = data.id;
    if (folderId !== null) {
      if (!isId(folderId)) return false;
      const { data: f } = await admin
        .from("project_folders")
        .select("id")
        .eq("id", folderId)
        .eq("project_id", project)
        .eq("user_id", userId)
        .maybeSingle();
      if (!f) return false;
      folder = f.id;
    }
  }
  const { error } = await admin
    .from("creations")
    .update({ project_id: project, folder_id: folder })
    .eq("user_id", userId)
    .in("id", list);
  if (!error && project) await admin.from("projects").update({ updated_at: new Date().toISOString() }).eq("id", project);
  return !error;
}

// Corbeille : un rendu en cours n'y va pas (ses crédits seraient perdus s'il
// était ensuite effacé).
export async function trashCreations(ids: unknown, trashed: boolean) {
  const userId = await currentUserId();
  const list = ownIds(ids);
  if (!userId || !list.length) return false;
  let query = createAdminClient()
    .from("creations")
    .update({ trashed_at: trashed ? new Date().toISOString() : null })
    .eq("user_id", userId)
    .in("id", list);
  if (trashed) query = query.in("status", ["ready", "failed"]);
  const { error } = await query;
  return !error;
}

// Efface pour de bon des rendus de la corbeille, fichiers compris.
export async function purgeCreations(ids: unknown) {
  const userId = await currentUserId();
  const list = ownIds(ids);
  if (!userId || !list.length) return [];
  const admin = createAdminClient();
  const { data } = await admin
    .from("creations")
    .select("id, outputs")
    .eq("user_id", userId)
    .in("id", list)
    .not("trashed_at", "is", null);
  const rows = data ?? [];
  if (!rows.length) return [];
  const files = rows.flatMap((r) => r.outputs);
  if (files.length) await admin.storage.from(GENERATIONS_BUCKET).remove(files);
  await admin
    .from("creations")
    .delete()
    .eq("user_id", userId)
    .in(
      "id",
      rows.map((r) => r.id),
    );
  return rows.map((r) => r.id);
}
