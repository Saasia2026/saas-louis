-- Projets et dossiers du Cinema Studio (comme sur l'outil de référence) :
-- un projet regroupe des rendus, rangés au besoin dans des dossiers de
-- couleur ; un rendu supprimé passe d'abord par la corbeille (trashed_at).
-- Supprimer un projet ou un dossier ne supprime jamais de rendu payé : ses
-- rendus reviennent hors projet, ou dans « Tous les rendus » du projet.
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_user_idx on public.projects (user_id, updated_at desc);

create table if not exists public.project_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  color text not null default 'blue',
  created_at timestamptz not null default now()
);

create index if not exists project_folders_project_idx on public.project_folders (project_id, created_at);
create index if not exists project_folders_user_idx on public.project_folders (user_id);

alter table public.creations
  add column if not exists project_id uuid references public.projects (id) on delete set null,
  add column if not exists folder_id uuid references public.project_folders (id) on delete set null,
  add column if not exists trashed_at timestamptz;

create index if not exists creations_project_idx on public.creations (project_id) where project_id is not null;
create index if not exists creations_folder_idx on public.creations (folder_id) where folder_id is not null;

alter table public.projects enable row level security;
alter table public.project_folders enable row level security;

-- Lecture seule côté navigateur : les écritures passent par le serveur.
create policy "projects: lecture des siens" on public.projects
  for select using ((select auth.uid()) = user_id);
create policy "project_folders: lecture des siens" on public.project_folders
  for select using ((select auth.uid()) = user_id);
