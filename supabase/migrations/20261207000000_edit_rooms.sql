-- Editing Room : une vidéo déposée (ramenée en H.264 pour la lecture et le
-- montage), ses plans (coupes en secondes) et les modifications posées sur
-- la timeline. Chaque modification renvoie à un rendu de `creations` (payé
-- comme les autres) : edits = [{ id, creationId, tool, start, end, visible,
-- seconds? }]. Supprimer un montage ne supprime jamais ses rendus.
create table if not exists public.edit_rooms (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 100),
  source_path text not null,
  strip_path text,
  poster_path text,
  seconds real not null check (seconds > 0),
  width integer not null,
  height integer not null,
  has_audio boolean not null default true,
  cuts jsonb not null default '[]'::jsonb,
  edits jsonb not null default '[]'::jsonb,
  export_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists edit_rooms_user_idx on public.edit_rooms (user_id, updated_at desc);

alter table public.edit_rooms enable row level security;

-- Lecture seule côté navigateur : les écritures passent par le serveur.
drop policy if exists "edit_rooms: lecture des siens" on public.edit_rooms;
create policy "edit_rooms: lecture des siens" on public.edit_rooms
  for select using ((select auth.uid()) = user_id);
