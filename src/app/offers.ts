import "server-only";
import { fmt, INTL_LOCALES, type Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import {
  CREDIT_PACKS,
  SIGNUP_CREDITS,
  STARTER_PACK,
  SUBSCRIPTION_PLANS,
  WELCOME_BONUS_PERCENT,
  WELCOME_OFFER_HOURS,
  bonusCredits,
  creditsPerEuro,
  formatPrice,
  subscriptionOff,
  subscriptionYearlySaving,
  type BillingInterval,
} from "@/lib/credit-packs";

// Offres des pop-ups : uniquement de vraies offres, calculées depuis la grille
// de prix (jamais de faux prix barrés). Rangées de la moins forte à la plus
// forte : chaque page en montre une plus alléchante que la précédente, chacune
// dans un format différent (petite carte, affiche, fenêtre au centre).
export type OfferLook = "card" | "poster" | "spotlight";

// Ce qu'une annonce vend : cliquée, elle ouvre la page des crédits avec une
// fenêtre qui la reprend et propose cet achat précis (voir promoFor).
export type OfferTarget =
  | { kind: "plan"; planId: string; interval: BillingInterval }
  | { kind: "pack"; packId: string };

export type Offer = {
  id: string;
  look: OfferLook;
  kicker?: string;
  title: string;
  text: string;
  // Gros chiffre de l'affiche et de la fenêtre au centre.
  figure?: string;
  figureLabel?: string;
  cta: string;
  href: string;
  // Photo de la carte (chemin complet).
  photo: string;
  target?: OfferTarget;
};

// Annonce reprise sur la page des crédits, avec l'achat qu'elle propose.
export type Promo = Pick<Offer, "id" | "title" | "text" | "figure" | "figureLabel" | "photo"> & {
  kicker: string;
  target: OfferTarget;
};

const PAGE = "/dashboard/credits";

// Identifiant de l'offre de bienvenue dans ?promo=.
export const WELCOME_PROMO_ID = "welcome";

// Identifiant du bandeau du haut dans ?promo=.
const BAR_ID = "yearly";

const MAX_SUBSCRIPTION_OFF = Math.max(...SUBSCRIPTION_PLANS.map((plan) => subscriptionOff(plan, "year")));

// Abonnement annuel à la plus forte remise : celui du bandeau et de la carte
// « Moins cher, en abonnement ».
const TOP_OFF_PLAN = SUBSCRIPTION_PLANS.find((plan) => subscriptionOff(plan, "year") === MAX_SUBSCRIPTION_OFF)!;
const TOP_OFF_TARGET: OfferTarget = { kind: "plan", planId: TOP_OFF_PLAN.id, interval: "year" };

// Recharge mise en avant : celle qui offre le plus de crédits en plus parmi
// les tailles courantes (jusqu'à 5 000 crédits, comme sur la landing).
const BONUS_PACK = CREDIT_PACKS.filter((p) => p.credits <= 5000).sort((a, b) => bonusCredits(b) - bonusCredits(a))[0];

// Abonnement annuel qui fait économiser le plus sur un an.
const BEST_PLAN = [...SUBSCRIPTION_PLANS].sort((a, b) => subscriptionYearlySaving(b, "year") - subscriptionYearlySaving(a, "year"))[0];

// Lien d'une annonce : la page des crédits, avec ?promo= qui ouvre la fenêtre
// de cette offre. Sans compte, on passe par la connexion, qui y ramène.
function offerHref(id: string, target: OfferTarget, loggedIn: boolean) {
  const path =
    target.kind === "plan" ? `${PAGE}?billing=${target.interval}&promo=${id}` : `${PAGE}?promo=${id}#packs`;
  return loggedIn ? path : `/login?next=${encodeURIComponent(path)}`;
}

// Bandeau du haut : la plus forte remise de l'abonnement annuel.
export function offerBarFor(t: Dictionary, loggedIn: boolean) {
  const B = t.offerBar;
  const off = fmt(t.creditsPage.off, { pct: MAX_SUBSCRIPTION_OFF });
  return {
    chip: B.chip,
    text: fmt(B.text, { off }),
    short: fmt(B.short, { off }),
    cta: B.cta,
    close: B.close,
    href: offerHref(BAR_ID, TOP_OFF_TARGET, loggedIn),
  };
}

export function offersFor(t: Dictionary, locale: Locale, loggedIn: boolean): Offer[] {
  const intl = INTL_LOCALES[locale];
  const O = t.offers;
  const off = fmt(t.creditsPage.off, { pct: MAX_SUBSCRIPTION_OFF });

  const subsTarget = TOP_OFF_TARGET;
  const first: Offer = loggedIn
    ? {
        id: "subs",
        look: "card",
        title: O.subsTitle,
        text: fmt(t.landing.pricingSubs, { off }),
        figure: off,
        cta: t.offerBar.cta,
        href: offerHref("subs", subsTarget, loggedIn),
        photo: "/photos/blue-eye.jpg",
        target: subsTarget,
      }
    : {
        // L'offre, c'est le compte gratuit : elle mène à l'inscription.
        id: "signup",
        look: "card",
        title: O.signupTitle,
        text: fmt(t.login.freeCredits, { n: SIGNUP_CREDITS }),
        cta: t.login.submitSignUp,
        href: "/login",
        photo: "/photos/blue-eye.jpg",
      };

  const offers: Offer[] = [first];

  const bonus = bonusCredits(BONUS_PACK);
  if (bonus > 0) {
    const target: OfferTarget = { kind: "pack", packId: BONUS_PACK.id };
    const id = `pack-${BONUS_PACK.id}`;
    offers.push({
      id,
      look: "poster",
      title: fmt(O.packTitle, { credits: BONUS_PACK.credits.toLocaleString(intl), bonus: bonus.toLocaleString(intl) }),
      text: `${formatPrice(BONUS_PACK.amount, intl)} · ${fmt(t.landing.perEuro, { n: creditsPerEuro(BONUS_PACK) })}`,
      figure: `+${bonus.toLocaleString(intl)}`,
      figureLabel: O.packFigure,
      cta: t.offerBar.cta,
      href: offerHref(id, target, loggedIn),
      photo: "/photos/red-glass.jpg",
      target,
    });
  }

  const saving = subscriptionYearlySaving(BEST_PLAN, "year");
  if (saving > 0) {
    const amount = formatPrice(saving, intl);
    const target: OfferTarget = { kind: "plan", planId: BEST_PLAN.id, interval: "year" };
    const id = `saving-${BEST_PLAN.id}`;
    offers.push({
      id,
      look: "spotlight",
      kicker: O.bestKicker,
      title: fmt(O.savingTitle, { amount }),
      text: fmt(O.savingText, {
        plan: `${t.creditsPage.subscriptions.plans[BEST_PLAN.tier]} ${BEST_PLAN.credits.toLocaleString(intl)}`,
        credits: BEST_PLAN.credits.toLocaleString(intl),
      }),
      figure: fmt(t.creditsPage.off, { pct: subscriptionOff(BEST_PLAN, "year") }),
      cta: O.savingCta,
      href: offerHref(id, target, loggedIn),
      photo: "/photos/tongue.jpg",
      target,
    });
  }

  return offers;
}

// Annonce désignée par ?promo= sur la page des crédits : celle du bandeau ou
// d'un pop-up, avec l'achat à proposer. Identifiant inconnu : rien.
export function promoFor(t: Dictionary, locale: Locale, id: unknown): Promo | null {
  if (typeof id !== "string") return null;
  // Offre de bienvenue (bandeau à compte à rebours) : la recharge découverte,
  // avec le bonus de la première recharge. La page ne l'ouvre que pour un
  // compte qui y a encore droit.
  if (id === WELCOME_PROMO_ID) {
    const W = t.welcomeOffer;
    return {
      id,
      kicker: W.chip,
      title: fmt(W.promoTitle, { pct: WELCOME_BONUS_PERCENT }),
      text: fmt(W.promoText, { hours: WELCOME_OFFER_HOURS }),
      figure: `+${WELCOME_BONUS_PERCENT} %`,
      figureLabel: W.figureLabel,
      photo: "/photos/red-glass.jpg",
      target: { kind: "pack", packId: STARTER_PACK.id },
    };
  }
  if (id === BAR_ID) {
    const off = fmt(t.creditsPage.off, { pct: MAX_SUBSCRIPTION_OFF });
    return {
      id,
      kicker: t.offerBar.chip,
      title: t.offers.subsTitle,
      text: fmt(t.offerBar.text, { off }),
      figure: off,
      photo: "/photos/mirror.jpg",
      target: TOP_OFF_TARGET,
    };
  }
  const offer = offersFor(t, locale, true).find((o) => o.id === id);
  if (!offer?.target) return null;
  return {
    id: offer.id,
    kicker: offer.kicker ?? t.offers.label,
    title: offer.title,
    text: offer.text,
    figure: offer.figure,
    figureLabel: offer.figureLabel,
    photo: offer.photo,
    target: offer.target,
  };
}
