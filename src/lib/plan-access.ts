// Ce qu'un abonnement couvre, partagé client/serveur. Règle voulue par le
// propriétaire (2027-01-01) : un réglage ou un modèle est compris dans un
// abonnement si un rendu type (5 s aux réglages par défaut, ou une image)
// tient au moins PLAN_RENDERS_PER_MONTH fois dans les crédits du mois ;
// sinon il est marqué « non inclus » et son lancement est refusé côté
// serveur. Sans abonnement (recharges seules), aucune restriction : chaque
// crédit est payé.
import { SUBSCRIPTION_PLANS, findSubscriptionPlan, type SubscriptionPlan, type Tier } from "./credit-packs";
import { GENJUTSU_RATES, RESTYLE_RATES, SHORT_CLIP_SECONDS, STUDIO_QUALITIES, swapMethodRate, type GenjutsuSettings } from "./generation";

export const PLAN_RENDERS_PER_MONTH = 3;

// Prix le plus haut d'un rendu type compris dans l'abonnement.
export function planRenderCap(plan: SubscriptionPlan) {
  return Math.floor(plan.credits / PLAN_RENDERS_PER_MONTH);
}

export function planAllows(plan: SubscriptionPlan | null | undefined, typicalCredits: number) {
  return !plan || typicalCredits <= planRenderCap(plan);
}

// Abonnement le moins cher qui comprend ce rendu ; aucun s'il dépasse tout.
export function planCovering(typicalCredits: number): SubscriptionPlan | undefined {
  return SUBSCRIPTION_PLANS.find((p) => planAllows(p, typicalCredits));
}

// Offre sous un aperçu gratuit : l'abonnement le moins cher dont les crédits
// du mois paient cette vidéo, et qui comprend ses réglages.
export function planForVideo(cost: number, typicalCredits: number): SubscriptionPlan | undefined {
  return SUBSCRIPTION_PLANS.find((p) => p.credits >= cost && planAllows(p, typicalCredits));
}

// Rendu type d'un remplacement : 5 s au tarif du réglage.
export function swapTypicalCredits(settings: GenjutsuSettings, fidelity = false) {
  return SHORT_CLIP_SECONDS * swapMethodRate(settings, fidelity);
}

// Abonnement d'un paiement enregistré sous « sub-<abonnement>-<intervalle> »
// (voir apply_subscription_credits dans stripe.ts).
export function planFromPurchase(packId: string): SubscriptionPlan | null {
  const m = /^sub-(.+)-(month|year)$/.exec(packId);
  return m ? (findSubscriptionPlan(m[1]) ?? null) : null;
}

// Nom affiché : « Basic », « Pro », « Creator 3K ».
export function planLabel(plan: SubscriptionPlan, names: Record<Tier, string>) {
  return plan.tier === "creator" ? `${names[plan.tier]} ${plan.credits / 1000}K` : names[plan.tier];
}

// Réglages du remplacement que l'abonnement ne comprend pas, pour la carte
// de l'offre. Seules les qualités du studio comptent.
export type SwapExclusion = "restyle" | "restyle1080" | "max1080" | "fidelity720" | "fidelity1080";

export function swapExclusions(plan: SubscriptionPlan): SwapExclusion[] {
  const out: SwapExclusion[] = [];
  const restyleOut = STUDIO_QUALITIES.filter((q) => !planAllows(plan, SHORT_CLIP_SECONDS * RESTYLE_RATES[q]));
  if (restyleOut.length === STUDIO_QUALITIES.length) out.push("restyle");
  else if (restyleOut.includes("1080p")) out.push("restyle1080");
  if (!planAllows(plan, SHORT_CLIP_SECONDS * GENJUTSU_RATES.max["1080p"])) out.push("max1080");
  if (!planAllows(plan, 2 * SHORT_CLIP_SECONDS * GENJUTSU_RATES.max["720p"])) out.push("fidelity720");
  else if (!planAllows(plan, 2 * SHORT_CLIP_SECONDS * GENJUTSU_RATES.max["1080p"])) out.push("fidelity1080");
  return out;
}
