"use client";

import { Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { fmt, INTL_LOCALES } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import {
  SUBSCRIPTION_PLANS,
  formatPrice,
  packMonthlyEquivalent,
  planCredits,
  subscriptionMonthly,
  subscriptionOff,
  subscriptionYearlySaving,
  type BillingInterval,
  type SubscriptionPlan,
} from "@/lib/credit-packs";
import { subscribe } from "./actions";
import s from "./credits.module.css";

// Vidéo de fond de chaque abonnement (sans extension).
const PLAN_PHOTO = { pro: "/photos/chess.jpg", creator: "/photos/shelves.jpg" } as const;

const PRO = SUBSCRIPTION_PLANS.filter((p) => p.tier === "pro");
const CREATOR = SUBSCRIPTION_PLANS.filter((p) => p.tier === "creator");
const MAX_YEARLY_OFF = Math.max(...SUBSCRIPTION_PLANS.map((p) => subscriptionOff(p, "year")));

// Les deux abonnements, au style de la landing : une carte sur une vidéo
// (nom, accroche en italique, prix barré face aux recharges, bouton blanc
// avec la réduction réelle), puis les crédits et ce qui est compris.
export function PricingPlans({ enabled, initialBilling }: { enabled: boolean; initialBilling: BillingInterval }) {
  const { t, locale } = useI18n();
  const P = t.creditsPage;
  const S = P.subscriptions;
  const [billing, setBilling] = useState<BillingInterval>(initialBilling);
  const [creatorSize, setCreatorSize] = useState(0);

  return (
    <div>
      <div className="flex justify-center">
        <div className="rail flex gap-0.5 border border-line text-xs">
          {(["month", "year"] as const).map((interval) => (
            <button
              key={interval}
              type="button"
              onClick={() => setBilling(interval)}
              aria-pressed={billing === interval}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition-colors ${
                billing === interval ? "bg-text text-bg" : "text-muted hover:text-text"
              }`}
            >
              {interval === "year" ? S.yearly : S.monthly}
              {interval === "year" && (
                <span className="rounded-full bg-accent px-1.5 py-px text-[0.625rem] font-bold text-black tabular-nums">
                  {fmt(P.off, { pct: MAX_YEARLY_OFF })}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <ul className="mt-8 grid gap-6 md:grid-cols-2">
        <PlanCard plan={PRO[0]} billing={billing} enabled={enabled} popular locale={locale} />
        <PlanCard
          plan={CREATOR[creatorSize]}
          billing={billing}
          enabled={enabled}
          locale={locale}
          sizes={
            <div role="radiogroup" aria-label={P.sizeLabel} className={s.sizes}>
              {CREATOR.map((plan, i) => (
                <button key={plan.id} type="button" role="radio" aria-checked={creatorSize === i} onClick={() => setCreatorSize(i)}>
                  {plan.credits / 1000}K
                </button>
              ))}
            </div>
          }
        />
      </ul>

      {/* Ce qui est compris est le même dans les deux abonnements : dit une
          seule fois, sous les deux cartes. */}
      <div className="mt-8 flex flex-col gap-x-8 gap-y-3 border-t border-line pt-6 lg:flex-row lg:items-baseline">
        <p className="shrink-0 text-sm text-muted">{P.included}</p>
        <ul className="flex flex-col gap-x-7 gap-y-2 text-[0.9375rem] sm:flex-row sm:flex-wrap">
          {P.features.map((line) => (
            <li key={line} className="flex items-center gap-2">
              <Check className="size-4 shrink-0 text-muted" strokeWidth={2.5} />
              {line}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PlanCard({
  plan,
  billing,
  enabled,
  popular,
  sizes,
  locale,
}: {
  plan: SubscriptionPlan;
  billing: BillingInterval;
  enabled: boolean;
  popular?: boolean;
  sizes?: React.ReactNode;
  locale: keyof typeof INTL_LOCALES;
}) {
  const { t } = useI18n();
  const P = t.creditsPage;
  const S = P.subscriptions;
  const intl = INTL_LOCALES[locale];
  const price = (amount: number) => formatPrice(amount, intl);
  const monthly = subscriptionMonthly(plan, billing);
  const reference = packMonthlyEquivalent(plan);
  const pct = subscriptionOff(plan, billing);
  const saving = subscriptionYearlySaving(plan, billing);
  const credits = planCredits(plan, billing);
  const n = (x: number) => x.toLocaleString(intl);

  return (
    <li className="flex flex-col">
      <div className={s.plan}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={PLAN_PHOTO[plan.tier]} alt="" aria-hidden style={{ objectPosition: plan.tier === "pro" ? "50% 30%" : "50% 20%" }} />
        <div className={s.planTop}>
          <h3 className={s.planName}>{S.plans[plan.tier]}</h3>
          {popular && (
            <span className={s.pill}>
              <Sparkles />
              {P.mostPopular}
            </span>
          )}
          {sizes}
        </div>
        <p className={s.tagline}>{P.taglines[plan.tier]}</p>

        <div className={s.priceRow}>
          {pct > 0 && <span className={s.ref}>{price(reference)}</span>}
          <span className={s.price}>{price(monthly)}</span>
          <span className={s.per}>
            {P.perMonthShort}, {billing === "year" ? fmt(P.billedYearly, { price: price(plan.year) }) : P.billedMonthly}
          </span>
        </div>

        <form action={subscribe}>
          <input type="hidden" name="plan" value={plan.id} />
          <input type="hidden" name="interval" value={billing} />
          {/* Un seul bouton rose à l'écran : celui de l'offre mise en avant.
              L'autre est blanc. Dans le bouton, un seul chiffre : l'économie
              en euros si elle existe, sinon le pourcentage. */}
          <button type="submit" disabled={!enabled} className={popular ? `${s.subscribe} sheen` : `${s.subscribe} ${s.subscribeQuiet}`}>
            {S.subscribe}
            {pct > 0 && (
              <span className={s.deal}>{saving > 0 ? fmt(P.save, { amount: price(saving) }) : fmt(P.off, { pct })}</span>
            )}
          </button>
        </form>
      </div>

      {/* Ce qui distingue les deux offres : les crédits. */}
      <p className="px-2 pt-5 text-lg font-bold tabular-nums">
        {fmt(billing === "year" ? S.creditsPerYear : S.creditsPerMonth, { credits: n(credits) })}
      </p>
    </li>
  );
}
