"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { fmt } from "@/i18n/config";
import { getDictionary, getLocale } from "@/i18n/server";
import {
  CREDIT_CURRENCY,
  findCreditPack,
  findSubscriptionPlan,
  planCredits,
  STARTER_PACK,
  welcomeBonus,
  type BillingInterval,
  type CreditPack,
} from "@/lib/credit-packs";
import {
  activeSubscription,
  chargeSavedCard,
  createStripe,
  firstPurchaseOffer,
  getOrCreateCustomer,
  savedCard,
  stripeEnabled,
} from "@/lib/stripe";
import { isCancelReason, isPauseMonths, RETENTION_COUPON_ID, RETENTION_OFF_PERCENT } from "@/lib/retention";
import { safeNextPath } from "@/lib/safe-next-path";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const PAGE = "/dashboard/credits";

async function currentUser() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) redirect(`/login?next=${PAGE}`);
  return {
    id: auth.claims.sub,
    email: typeof auth.claims.email === "string" ? auth.claims.email : undefined,
  };
}

// Retour Stripe réussi : la page des crédits ajoute les crédits puis renvoie
// vers `next` (le studio, depuis le tunnel d'accueil).
function successUrl(base: string, formData: FormData) {
  const next = safeNextPath(formData.get("next"), "");
  return `${base}${PAGE}?session_id={CHECKOUT_SESSION_ID}${next ? `&next=${encodeURIComponent(next)}` : ""}`;
}

async function origin() {
  return (
    (await headers()).get("origin") ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
  );
}

// Ce qu'une recharge livre en plus : le bonus de bienvenue d'une première
// recharge faite dans les 48 h. La recharge découverte ne se prend qu'une
// fois, au premier achat : sinon retour à la page avec un message.
async function purchaseBonus(userId: string, pack: CreditPack) {
  const offer = await firstPurchaseOffer(userId);
  if (pack.id === STARTER_PACK.id && !offer.first) redirect(`${PAGE}?error=starter`);
  return offer.welcome ? welcomeBonus(pack) : 0;
}

// Ouvre la page de paiement Stripe pour un pack de crédits. La carte est
// enregistrée pour les achats suivants et le paiement à l'usage. Les
// crédits sont ajoutés au retour (voir page.tsx) et par le webhook.
export async function buyCredits(formData: FormData) {
  const pack = findCreditPack(formData.get("pack"));
  if (!pack || !stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  const bonus = await purchaseBonus(user.id, pack);

  const [t, locale, base] = await Promise.all([
    getDictionary().then((d) => d.creditsPage),
    getLocale(),
    origin(),
  ]);
  let url: string | null;
  try {
    const customer = await getOrCreateCustomer(user.id, user.email);
    const session = await createStripe().checkout.sessions.create({
      mode: "payment",
      // Page de paiement Stripe dans la langue du site.
      locale,
      customer,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: CREDIT_CURRENCY,
            unit_amount: pack.amount,
            product_data: {
              name: fmt(t.productName, { credits: pack.credits + bonus }),
            },
          },
        },
      ],
      // Carte gardée pour payer ensuite sans la ressaisir.
      payment_intent_data: { setup_future_usage: "off_session" },
      client_reference_id: user.id,
      metadata: { user_id: user.id, pack_id: pack.id, ...(bonus ? { bonus_credits: String(bonus) } : {}) },
      success_url: successUrl(base, formData),
      cancel_url: `${base}${PAGE}`,
    });
    url = session.url;
  } catch (e) {
    console.error("buyCredits", e instanceof Error ? e.message : e);
    url = null;
  }

  redirect(url ?? `${PAGE}?error=checkout`);
}

// Enregistre une carte sans rien débiter (Checkout en mode setup) : Stripe
// l'attache au client, savedCard() la retrouve ensuite. Le bouton dit
// qu'enregistrer la carte, c'est accepter le paiement à l'usage : il est
// activé ici (sans carte, il ne débite rien).
export async function addCard() {
  if (!stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  const [locale, base] = await Promise.all([getLocale(), origin()]);
  let url: string | null;
  try {
    const customer = await getOrCreateCustomer(user.id, user.email);
    const session = await createStripe().checkout.sessions.create({
      mode: "setup",
      locale,
      customer,
      currency: CREDIT_CURRENCY,
      payment_method_types: ["card"],
      client_reference_id: user.id,
      metadata: { user_id: user.id },
      success_url: `${base}${PAGE}?added=1`,
      cancel_url: `${base}${PAGE}`,
    });
    url = session.url;
    await createAdminClient()
      .from("profiles")
      .update({ pay_as_you_go: true, auto_recharge_failed: false })
      .eq("id", user.id);
  } catch (e) {
    console.error("addCard", e instanceof Error ? e.message : e);
    url = null;
  }

  redirect(url ?? `${PAGE}?error=checkout`);
}

// Achat en un clic avec la carte enregistrée. Si la banque demande une
// vérification, le client y est envoyé puis revient sur la page des crédits.
// `nonce` : posé à l'affichage de la page, il empêche un double clic de payer
// deux fois.
export async function buyWithSavedCard(formData: FormData) {
  const pack = findCreditPack(formData.get("pack"));
  const nonce = String(formData.get("nonce") ?? "").slice(0, 64);
  if (!pack || !nonce || !stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();

  const { data: profile } = await createAdminClient()
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", user.id)
    .single();
  const customerId = profile?.stripe_customer_id;
  const card = customerId ? await savedCard(customerId).catch(() => null) : null;
  // Plus de carte : on repasse par la page de paiement.
  if (!customerId || !card) return buyCredits(formData);

  const bonus = await purchaseBonus(user.id, pack);
  const t = await getDictionary();
  const result = await chargeSavedCard({
    userId: user.id,
    customerId,
    card,
    pack,
    kind: "oneclick",
    bonusCredits: bonus,
    description: fmt(t.creditsPage.productName, { credits: pack.credits + bonus }),
    returnUrl: `${await origin()}${PAGE}`,
    idempotencyKey: `oneclick-${user.id}-${nonce}`,
  });
  if (result.status === "action") redirect(result.url);
  redirect(result.status === "paid" ? `${PAGE}?paid=1` : `${PAGE}?error=card`);
}

// Abonnement mensuel ou annuel, payé par Stripe Checkout. Les crédits
// arrivent avec chaque facture payée (voir fulfillInvoice).
export async function subscribe(formData: FormData) {
  const plan = findSubscriptionPlan(formData.get("plan"));
  const interval: BillingInterval = formData.get("interval") === "year" ? "year" : "month";
  if (!plan || !stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();

  const [t, locale, base] = await Promise.all([getDictionary(), getLocale(), origin()]);
  const S = t.creditsPage.subscriptions;
  const customer = await getOrCreateCustomer(user.id, user.email).catch((e) => {
    console.error("subscribe", e instanceof Error ? e.message : e);
    return null;
  });
  if (!customer) redirect(`${PAGE}?error=checkout`);
  // Déjà abonné : changement ou résiliation dans l'espace client Stripe
  // (hors du try : redirect() lève une exception).
  if (await activeSubscription(customer).catch(() => null)) return openBillingPortal();

  let url: string | null;
  try {
    const metadata = { user_id: user.id, plan_id: plan.id, interval };
    const session = await createStripe().checkout.sessions.create({
      mode: "subscription",
      locale,
      customer,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: CREDIT_CURRENCY,
            unit_amount: plan[interval],
            recurring: { interval },
            product_data: {
              name: fmt(S.productName, {
                label: S.plans[plan.tier],
                credits: planCredits(plan, interval),
                period: interval === "year" ? S.perYear : S.perMonth,
              }),
            },
          },
        },
      ],
      subscription_data: { metadata },
      metadata,
      client_reference_id: user.id,
      success_url: successUrl(base, formData),
      cancel_url: `${base}${PAGE}?billing=${interval}`,
    });
    url = session.url;
  } catch (e) {
    console.error("subscribe", e instanceof Error ? e.message : e);
    url = null;
  }
  redirect(url ?? `${PAGE}?error=checkout`);
}

// Espace client Stripe : changer de carte, de formule, résilier, factures.
export async function openBillingPortal() {
  if (!stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  let url: string | null = null;
  try {
    const customer = await getOrCreateCustomer(user.id, user.email);
    const session = await createStripe().billingPortal.sessions.create({
      customer,
      locale: await getLocale(),
      return_url: `${await origin()}${PAGE}`,
    });
    url = session.url;
  } catch (e) {
    console.error("openBillingPortal", e instanceof Error ? e.message : e);
  }
  redirect(url ?? `${PAGE}?error=portal`);
}

// Abonnement du client connecté, lu chez Stripe à partir de son profil :
// aucun identifiant ne vient du navigateur.
async function ownSubscription(userId: string) {
  const { data: profile } = await createAdminClient()
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", userId)
    .single();
  return activeSubscription(profile?.stripe_customer_id);
}

// Résiliation depuis le site. Abonnement à jour : il s'arrête à la fin de la
// période payée, les crédits restent jusque-là et « Reprendre » l'annule.
// Paiement en échec : rien n'est payé pour la période en cours, il s'arrête
// tout de suite et Stripe ne retente plus la carte.
// La raison choisie (facultative) part chez Stripe, dans les détails de la
// résiliation.
export async function cancelSubscription(formData?: FormData) {
  if (!stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  const reason = formData?.get("reason");
  const comment = String(formData?.get("comment") ?? "").trim().slice(0, 500) || undefined;
  const feedback = isCancelReason(reason) ? reason : undefined;
  const details = feedback || comment
    ? { cancellation_details: { ...(feedback && { feedback }), ...(comment && { comment }) } }
    : {};
  let target = PAGE;
  try {
    const sub = await ownSubscription(user.id);
    if (sub) {
      const stripe = createStripe();
      if (sub.status !== "active" && sub.status !== "trialing") {
        await stripe.subscriptions.cancel(sub.id, details);
      } else if (!sub.ending) {
        await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true, ...details });
      }
      target = `${PAGE}?canceled=1`;
    }
  } catch (e) {
    console.error("cancelSubscription", e instanceof Error ? e.message : e);
    target = `${PAGE}?error=cancel`;
  }
  redirect(target);
}

// Pause de l'abonnement : Stripe cesse de facturer pendant 1 ou 2 mois,
// puis reprend automatiquement. Les crédits existants restent utilisables.
export async function pauseSubscription(formData: FormData) {
  if (!stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  const months = Number(formData.get("months"));
  if (!isPauseMonths(months)) redirect(`${PAGE}?error=unavailable`);
  let target = PAGE;
  try {
    const sub = await ownSubscription(user.id);
    if (sub && sub.status === "active" && !sub.ending) {
      const resumesAt = new Date();
      resumesAt.setMonth(resumesAt.getMonth() + months);
      await createStripe().subscriptions.update(sub.id, {
        pause_collection: { behavior: "void", resumes_at: Math.floor(resumesAt.getTime() / 1000) },
        metadata: { pause_months: String(months) },
      });
      target = `${PAGE}?paused=${months}`;
    }
  } catch (e) {
    console.error("pauseSubscription", e instanceof Error ? e.message : e);
    target = `${PAGE}?error=cancel`;
  }
  redirect(target);
}

// Offre de fidélité du parcours de résiliation : remise sur la prochaine
// facture d'un abonnement mensuel à jour, une seule fois par abonnement.
// Le coupon est créé chez Stripe à sa première utilisation.
export async function acceptRetentionOffer() {
  if (!stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  let target = PAGE;
  try {
    const sub = await ownSubscription(user.id);
    if (sub && sub.interval === "month" && sub.status === "active" && !sub.ending && !sub.retentionOfferUsed) {
      const stripe = createStripe();
      await stripe.coupons.retrieve(RETENTION_COUPON_ID).catch(() =>
        stripe.coupons.create({
          id: RETENTION_COUPON_ID,
          percent_off: RETENTION_OFF_PERCENT,
          duration: "once",
          name: `Fidélité -${RETENTION_OFF_PERCENT} %`,
        }),
      );
      await stripe.subscriptions.update(sub.id, {
        discounts: [{ coupon: RETENTION_COUPON_ID }],
        metadata: { retention_offer: "used" },
      });
      target = `${PAGE}?offer=1`;
    }
  } catch (e) {
    console.error("acceptRetentionOffer", e instanceof Error ? e.message : e);
    target = `${PAGE}?error=cancel`;
  }
  redirect(target);
}

// Annule une résiliation tant que la période payée court encore.
export async function resumeSubscription() {
  if (!stripeEnabled()) redirect(`${PAGE}?error=unavailable`);
  const user = await currentUser();
  let target = PAGE;
  try {
    const sub = await ownSubscription(user.id);
    if (sub?.ending) {
      await createStripe().subscriptions.update(
        sub.id,
        sub.cancelAtPeriodEnd ? { cancel_at_period_end: false } : { cancel_at: "" },
      );
      target = `${PAGE}?resumed=1`;
    }
  } catch (e) {
    console.error("resumeSubscription", e instanceof Error ? e.message : e);
    target = `${PAGE}?error=cancel`;
  }
  redirect(target);
}

// Paiement à l'usage, activé ou coupé. L'activer suppose une carte
// enregistrée ; le réactiver après un refus de la banque efface le refus.
export async function savePayAsYouGo(formData: FormData) {
  const user = await currentUser();
  const enabled = formData.get("enabled") === "on";
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", user.id)
    .single();
  if (enabled && !(await savedCard(profile?.stripe_customer_id).catch(() => null))) {
    redirect(`${PAGE}?error=nocard`);
  }
  const { error } = await admin
    .from("profiles")
    .update({ pay_as_you_go: enabled, auto_recharge_failed: false })
    .eq("id", user.id);
  if (error) {
    console.error("savePayAsYouGo", error.message);
    redirect(`${PAGE}?error=unavailable`);
  }
  redirect(`${PAGE}?saved=1#auto`);
}

// Retire la carte enregistrée (et donc le paiement à l'usage). Refusé
// pendant un abonnement : il la débite à chaque renouvellement.
export async function removeCard() {
  const user = await currentUser();
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", user.id)
    .single();
  const customerId = profile?.stripe_customer_id;
  if (!customerId) redirect(PAGE);
  if (await activeSubscription(customerId)) redirect(`${PAGE}?error=subscribed#auto`);

  const stripe = createStripe();
  const { data: cards } = await stripe.paymentMethods.list({ customer: customerId, type: "card", limit: 20 });
  await Promise.all(cards.map((c) => stripe.paymentMethods.detach(c.id)));
  await admin
    .from("profiles")
    .update({ pay_as_you_go: false, auto_recharge_pack: null, auto_recharge_failed: false })
    .eq("id", user.id);
  redirect(`${PAGE}?removed=1#auto`);
}
