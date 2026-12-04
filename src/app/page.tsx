import { Landing, type LandingPack } from "@/app/landing";
import { TIERS } from "@/app/tier-style";
import { fmt, INTL_LOCALES } from "@/i18n/config";
import { getDictionary, getLocale } from "@/i18n/server";
import { CREDIT_PACKS, SUBSCRIPTION_PLANS, bonusCredits, creditsPerEuro, formatPrice, subscriptionOff } from "@/lib/credit-packs";
import { createClient } from "@/lib/supabase/server";

// Meilleure réduction réelle d'un abonnement (annuel) sur le pack aux mêmes
// crédits — le même calcul que la page Crédits.
const MAX_SUBSCRIPTION_OFF = Math.max(...SUBSCRIPTION_PLANS.map((plan) => subscriptionOff(plan, "year")));

// Trois recharges en vitrine ; toute la grille est sur la page Crédits.
const LANDING_PACKS = ["c1000", "c4000", "c5000"].map((id) => CREDIT_PACKS.find((p) => p.id === id)!);

const firstSentence = (text: string) => text.split(/(?<=[.!?])\s/)[0];

export default async function Home() {
  const [t, locale, supabase] = await Promise.all([getDictionary(), getLocale(), createClient()]);
  const { data } = await supabase.auth.getClaims();
  const loggedIn = Boolean(data?.claims);
  // Le studio s'ouvre sans compte : la connexion vient au lancement.
  const studioHref = loggedIn ? "/dashboard/generate" : "/studio";
  const startHref = loggedIn ? "/dashboard/credits" : "/login";
  const L = t.landing;
  const intl = INTL_LOCALES[locale];
  const [subsBefore, subsAfter = ""] = L.pricingSubs.split("{off}");

  const packs: LandingPack[] = LANDING_PACKS.map((pack) => {
    const bonus = bonusCredits(pack);
    return {
      id: pack.id,
      credits: `${pack.credits.toLocaleString(intl)} ${t.common.credits}`,
      price: formatPrice(pack.amount, intl),
      perEuro: fmt(L.perEuro, { n: creditsPerEuro(pack) }),
      bonus: bonus > 0 ? fmt(L.bonusFree, { n: bonus }) : null,
      tagline: t.creditsPage.taglines[pack.tier],
      featured: TIERS[pack.tier].badge === "popular",
    };
  });

  return (
    <Landing
      loggedIn={loggedIn}
      hrefs={{
        studio: studioHref,
        start: startHref,
        credits: loggedIn ? "/dashboard/credits" : "/login",
        influencer: loggedIn ? "/dashboard/influencer" : "/login",
        planning: loggedIn ? "/dashboard/planning" : "/login",
      }}
      packs={packs}
      copy={{
        nav: t.shell.nav,
        examples: L.examples,
        howItWorks: L.howItWorks,
        pricing: L.pricing,
        signIn: t.login.signIn,
        start: loggedIn ? L.studioShort : L.start,
        eyebrow: L.eyebrow,
        titleTop: L.titleTop,
        titleBottom: L.titleBottom,
        heroText: L.heroText.replace("\n", " · "),
        ctaFirst: loggedIn ? L.openStudio : L.ctaFirst,
        seeExamples: L.seeExamples,
        features: L.featureList,
        models: L.models,
        galleryTitle: L.genjutsuTitle,
        gallerySub: L.gallerySub,
        seeAll: L.seeAll,
        wipeEyebrow: L.wipeEyebrow,
        wipeTitle: `${L.wipeTitleTop} ${L.wipeTitleBottom}`,
        wipeText: L.wipeText,
        compareBefore: L.compareBefore,
        compareAfter: L.compareAfter,
        stepsSub: L.stepsSub,
        steps: L.steps.map((step) => ({ title: step.title, text: firstSentence(step.text) })),
        examplesTitle: L.examplesTitle,
        examplesText: L.featureList[1].text,
        pricingTitle: L.pricingTitle,
        popular: L.popular,
        subsBefore,
        subsOff: fmt(t.creditsPage.off, { pct: MAX_SUBSCRIPTION_OFF }),
        subsAfter,
        allPrices: L.allPrices,
        finalTop: L.finalTitleTop,
        finalBottom: L.finalTitleBottom,
        exploreMore: L.exploreMore,
        footerProduct: L.footerProduct,
        footerResources: L.footerResources,
        footerLegal: L.footerLegal,
        terms: t.terms.link,
        privacy: t.privacy.link,
      }}
    />
  );
}
