-- Aperçu gratuit : chaque compte peut voir une fois son propre remplacement,
-- sur 4 secondes et avec un filigrane, avant d'acheter. Rien n'est débité au
-- créateur, mais Higgsfield facture le rendu : un essai par compte, adresse
-- confirmée, et un nombre d'essais par jour fixé par le serveur
-- (SWAP_TRIALS_PER_DAY).

-- Un aperçu ne coûte aucun crédit.
alter table public.generations drop constraint if exists generations_credits_cost_check;
alter table public.generations add constraint generations_credits_cost_check check (credits_cost >= 0);

-- Registre des essais, séparé des rendus : effacer un rendu (ou son compte) ne
-- rend ni l'essai ni la place prise dans la journée.
create table if not exists public.swap_trials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  generation_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists swap_trials_user_id_idx on public.swap_trials (user_id);
create index if not exists swap_trials_created_at_idx on public.swap_trials (created_at);

-- Lu et écrit par le serveur seulement.
alter table public.swap_trials enable row level security;
revoke all on public.swap_trials from anon, authenticated;
grant select, insert on public.swap_trials to service_role;

-- Réserve l'essai et crée son rendu, d'un seul tenant. Un essai dont le rendu a
-- échoué ne compte pas pour le compte (trois tentatives au plus), mais compte
-- toujours dans la journée.
create or replace function public.start_swap_trial(
  p_user_id uuid,
  p_duration_seconds integer,
  p_daily_limit integer,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_generation_id uuid;
begin
  if p_duration_seconds is null or p_duration_seconds < 1 or p_duration_seconds > 5 then
    raise exception 'invalid_duration' using errcode = 'P0001';
  end if;

  -- Un essai à la fois : deux lancements simultanés ne passent pas la limite.
  perform pg_advisory_xact_lock(hashtext('public.start_swap_trial'));

  if not exists (
    select 1 from auth.users u where u.id = p_user_id and u.email_confirmed_at is not null
  ) then
    raise exception 'trial_unconfirmed' using errcode = 'P0001';
  end if;

  if (select count(*) from public.swap_trials s where s.user_id = p_user_id) >= 3
     or exists (
       select 1
       from public.swap_trials s
       left join public.generations g on g.id = s.generation_id
       where s.user_id = p_user_id and g.status is distinct from 'failed'
     ) then
    raise exception 'trial_used' using errcode = 'P0001';
  end if;

  if (
    select count(*) from public.swap_trials s
    where s.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
  ) >= coalesce(p_daily_limit, 0) then
    raise exception 'trial_full' using errcode = 'P0001';
  end if;

  insert into public.generations
    (user_id, prompt, metadata, kind, stage, credits_cost, duration_seconds)
  values
    (p_user_id, 'Aperçu gratuit', coalesce(p_metadata, '{}') || '{"trial": true}'::jsonb, 'swap', 'image',
     0, p_duration_seconds)
  returning id into v_generation_id;

  insert into public.swap_trials (user_id, generation_id) values (p_user_id, v_generation_id);
  return v_generation_id;
end;
$function$;

revoke all on function public.start_swap_trial(uuid, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.start_swap_trial(uuid, integer, integer, jsonb) to service_role;
