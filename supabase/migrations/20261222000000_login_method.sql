-- Page de connexion en une seule entrée : à partir de l'email, dit au serveur
-- quelle étape montrer. 'new' = pas de compte, 'google' = compte créé avec
-- Google et sans mot de passe, 'password' = compte avec mot de passe.
-- Réservée au service_role : le navigateur ne peut pas l'appeler directement.
create function public.login_method(p_email text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select case
        when coalesce(u.encrypted_password, '') = ''
          and exists (
            select 1 from auth.identities i
            where i.user_id = u.id and i.provider = 'google'
          )
        then 'google'
        else 'password'
      end
      from auth.users u
      where u.email = lower(trim(p_email))
        and u.deleted_at is null
        and not u.is_sso_user
      limit 1
    ),
    'new'
  );
$$;

revoke execute on function public.login_method(text) from public, anon, authenticated;
grant execute on function public.login_method(text) to service_role;
