import "server-only";
import type { SubscriptionPlan } from "./credit-packs";
import { planFromPurchase } from "./plan-access";
import type { createAdminClient } from "./supabase/admin";

// Abonnement en cours d'un compte : le dernier paiement d'abonnement
// (credit_purchases, pack_id « sub-<abonnement>-<intervalle> ») tant que sa
// période court (subscription_credits_expire_at, posée à chaque facture par
// apply_subscription_credits). Sans abonnement, ou période finie : null,
// donc aucune restriction (voir plan-access.ts).
export async function currentPlan(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
): Promise<SubscriptionPlan | null> {
  const [{ data: profile }, { data: purchases }] = await Promise.all([
    admin.from("profiles").select("subscription_credits_expire_at").eq("id", userId).single(),
    admin
      .from("credit_purchases")
      .select("pack_id")
      .eq("user_id", userId)
      .like("pack_id", "sub-%")
      .order("created_at", { ascending: false })
      .limit(1),
  ]);
  const until = profile?.subscription_credits_expire_at;
  if (!until || new Date(until).getTime() <= Date.now()) return null;
  const packId = purchases?.[0]?.pack_id;
  return packId ? planFromPurchase(packId) : null;
}
