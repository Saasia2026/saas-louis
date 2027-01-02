"use client";

import { ArrowRight, Loader2 } from "lucide-react";
import { useFormStatus } from "react-dom";
import { fmt, INTL_LOCALES } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { formatPrice, planCredits, subscriptionMonthly, type SubscriptionPlan } from "@/lib/credit-packs";
import { planVideos } from "@/lib/onboarding";
import { subscribe } from "../credits/actions";

// Offre sous un aperçu gratuit terminé, pour qui n'a pas de quoi lancer la
// vidéo complète : l'abonnement au mois le moins cher qui la couvre.
export function TrialOffer({
  plan,
  cost,
  keepDraft,
  onAllOffers,
}: {
  plan: SubscriptionPlan;
  // Prix de la vidéo complète, si le projet est à l'écran.
  cost?: string;
  // Le projet est gardé avant de partir payer : il attend au retour.
  keepDraft: () => Promise<unknown>;
  onAllOffers: () => void;
}) {
  const { t, locale } = useI18n();
  const W = t.welcome.plan;
  const S = t.creditsPage.subscriptions;
  const name = S.plans[plan.tier];

  return (
    <form
      action={async (data) => {
        await keepDraft();
        await subscribe(data);
      }}
      className="grid gap-3 rounded-2xl border border-white/15 bg-black/30 p-4"
    >
      <input type="hidden" name="plan" value={plan.id} />
      <input type="hidden" name="interval" value="month" />
      <input type="hidden" name="next" value="/dashboard/generate" />
      {cost && <p className="text-sm">{fmt(t.trial.fullCost, { cost })}</p>}
      <p className="flex flex-wrap items-baseline gap-x-2">
        <b className="font-headline text-3xl leading-none">{name}</b>
        <span className="font-semibold tabular-nums">
          {formatPrice(subscriptionMonthly(plan, "month"), INTL_LOCALES[locale])} / {S.perMonth}
        </span>
      </p>
      <p className="text-sm text-white/75">
        {fmt(S.creditsPerMonth, { credits: planCredits(plan, "month").toLocaleString(INTL_LOCALES[locale]) })}
        {" · "}
        {fmt(t.trial.covers, { n: planVideos(plan) })}
      </p>
      <Submit label={fmt(W.subscribe, { plan: name })} />
      <p className="text-center text-xs text-white/60">{W.cancelAnytime}</p>
      <button type="button" onClick={onAllOffers} className="text-sm underline underline-offset-4">
        {W.allOffers}
      </button>
    </form>
  );
}

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn btn-accent">
      {label}
      {pending ? <Loader2 className="animate-spin" /> : <ArrowRight />}
    </button>
  );
}
