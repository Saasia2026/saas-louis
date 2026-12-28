import "server-only";
import { welcomeDeadline } from "@/lib/credit-packs";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Ce que montre le cercle de compte : la photo, le nom, le solde, et la base
// du cercle (100 %) : les crédits du forfait, sinon ceux de la dernière
// recharge, sinon le solde lui-même.
export type AccountSummary = {
  name: string;
  email: string;
  avatarUrl: string | null;
  credits: number;
  full: number;
  plan: string | null;
  // Fin de l'offre de bienvenue (ms) ; 0 si le compte a déjà acheté, a un
  // abonnement, ou si les 48 h sont passées.
  welcomeUntil: number;
};

export async function getAccountSummary(): Promise<AccountSummary | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return null;

  const [{ data: profile }, { data: lastPurchase }] = await Promise.all([
    supabase
      .from("profiles")
      .select("email, full_name, avatar_url, credits_remaining, plan, subscription_credits, created_at")
      .eq("id", userId)
      .single(),
    createAdminClient()
      .from("credit_purchases")
      .select("credits")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  // Connecté mais sans profil (création en retard) : un compte vide plutôt
  // que null, qui renverrait à la connexion en boucle.
  if (!profile) {
    const email = typeof data.claims.email === "string" ? data.claims.email : "";
    return { name: email.split("@")[0], email, avatarUrl: null, credits: 0, full: 1, plan: null, welcomeUntil: 0 };
  }

  const credits = profile.credits_remaining ?? 0;
  const first = !lastPurchase && !profile.subscription_credits;
  const until = welcomeDeadline(profile.created_at);
  const base = profile.subscription_credits || lastPurchase?.credits || credits;
  const email = profile.email ?? "";
  return {
    name: profile.full_name?.trim() || email.split("@")[0] || "",
    email,
    avatarUrl: profile.avatar_url,
    credits,
    full: Math.max(base, credits, 1),
    plan: profile.plan,
    welcomeUntil: first && until > Date.now() ? until : 0,
  };
}
