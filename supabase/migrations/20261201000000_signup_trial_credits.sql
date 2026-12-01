-- Essai gratuit : un nouveau compte reçoit de quoi lancer un premier rendu de
-- 4 s en B-Effect 720p (9 crédits la seconde), au lieu de 12 crédits qui ne
-- permettaient aucun rendu. Aligné avec SIGNUP_CREDITS (src/lib/credit-packs.ts).
alter table public.profiles alter column credits_remaining set default 36;
