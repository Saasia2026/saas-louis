-- Rendus des pages Image, Vidéo, Modifier une vidéo et Cinéma : un modèle du
-- catalogue (src/lib/model-catalog.json), ses réglages, la requête envoyée et
-- les fichiers rendus (rangés dans le bucket generations, sous le dossier de
-- l'utilisateur).
create table if not exists public.creations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  model text not null,
  page text not null check (page in ('image', 'video', 'video-edit', 'cinema')),
  output text not null check (output in ('image', 'video')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'failed')),
  prompt text,
  params jsonb not null default '{}'::jsonb,
  request_id text,
  outputs text[] not null default '{}',
  credits_cost integer not null default 0 check (credits_cost >= 0),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists creations_user_created_idx on public.creations (user_id, created_at desc);

alter table public.creations enable row level security;

create policy "creations: lecture des siens" on public.creations
  for select using ((select auth.uid()) = user_id);
create policy "creations: suppression des siens" on public.creations
  for delete using ((select auth.uid()) = user_id);

-- Débit puis création, d'un seul bloc : sans crédits, rien n'est créé. Le
-- prix est calculé par le serveur d'après le barème du catalogue.
create or replace function public.start_creation(
  p_user_id uuid,
  p_model text,
  p_page text,
  p_output text,
  p_prompt text,
  p_params jsonb,
  p_credits integer
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if p_credits < 1 or p_credits > 5000 then
    raise exception 'invalid_cost' using errcode = 'P0001';
  end if;
  if not public.spend_credits(p_user_id, p_credits) then
    raise exception 'insufficient_credits' using errcode = 'P0001';
  end if;
  insert into public.creations (user_id, model, page, output, prompt, params, credits_cost)
  values (p_user_id, p_model, p_page, p_output, left(p_prompt, 5000), coalesce(p_params, '{}'::jsonb), p_credits)
  returning id into v_id;
  return v_id;
end;
$$;

-- Échec du rendu : crédits rendus une seule fois.
create or replace function public.fail_creation(p_id uuid, p_error text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user_id uuid;
  v_credits integer;
begin
  select user_id, credits_cost into v_user_id, v_credits
  from public.creations
  where id = p_id and status in ('pending', 'processing')
  for update;
  if not found then
    return;
  end if;
  update public.creations
  set status = 'failed', credits_cost = 0, error = left(p_error, 300), updated_at = now()
  where id = p_id;
  if v_credits > 0 then
    update public.profiles set credits_remaining = credits_remaining + v_credits where id = v_user_id;
  end if;
end;
$$;

revoke all on function public.start_creation(uuid, text, text, text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.start_creation(uuid, text, text, text, text, jsonb, integer) to service_role;
revoke all on function public.fail_creation(uuid, text) from public, anon, authenticated;
grant execute on function public.fail_creation(uuid, text) to service_role;
