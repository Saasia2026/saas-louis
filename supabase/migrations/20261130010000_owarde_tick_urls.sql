-- Les tâches de fond appellent le site sur sa nouvelle adresse.
-- www.owarde.com directement : owarde.com répond par une redirection, que
-- pg_net ne suit pas pour un POST.

create or replace function public.swap_background_tick()
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_secret text;
begin
  if not exists (
    select 1 from public.generations
    where kind = 'swap' and status in ('processing', 'pending')
  ) then
    return;
  end if;
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'swap_tick_secret';
  if v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := 'https://www.owarde.com/api/swap/tick',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_secret,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
end;
$function$;

create or replace function public.social_background_tick()
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_secret text;
begin
  if not exists (select 1 from public.posting_plans where alert_email)
     and not exists (
       select 1 from public.scheduled_posts
       where status in ('scheduled', 'publishing') and scheduled_for < now()
     ) then
    return;
  end if;
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'swap_tick_secret';
  if v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := 'https://www.owarde.com/api/social/tick',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_secret,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
end;
$function$;
