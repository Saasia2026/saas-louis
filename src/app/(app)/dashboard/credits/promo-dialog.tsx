"use client";

import { X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { fmt, INTL_LOCALES } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { Promo } from "@/app/offers";
import {
  SUBSCRIPTION_PLANS,
  findCreditPack,
  formatPrice,
  packMonthlyEquivalent,
  packOff,
  packReference,
  per100,
  planCredits,
  subscriptionMonthly,
  subscriptionOff,
  subscriptionYearlySaving,
  welcomeBonus,
} from "@/lib/credit-packs";
import { subscribe } from "./actions";
import c from "./credits.module.css";
import s from "./promo-dialog.module.css";
import { BuyButton } from "./topup-packs";

type Card = { brand: string; last4: string } | null;

// « Moins cher, en abonnement. » -> « Moins cher, » + « en abonnement. »
function split(title: string): [string, string] {
  const m = /^(.+?[,.:!?])\s+(.+)$/.exec(title);
  return m ? [m[1], m[2]] : [title, ""];
}

// Fenêtre d'offre de la page des crédits : ouverte par ?promo= (bandeau du
// haut ou pop-up cliqué), elle reprend l'annonce et propose l'abonnement ou
// la recharge qu'elle vantait, avec son bouton d'achat. La fermer retire
// ?promo= de l'adresse : la page des crédits reste dessous, telle quelle.
export function PromoDialog({
  promo,
  card,
  nonce,
  enabled,
  welcome = false,
}: {
  promo: Promo;
  card: Card;
  nonce: string;
  enabled: boolean;
  // Offre de bienvenue en cours : la recharge livre son bonus.
  welcome?: boolean;
}) {
  const { t, locale } = useI18n();
  const P = t.creditsPage;
  const S = P.subscriptions;
  const intl = INTL_LOCALES[locale];
  const price = (amount: number) => formatPrice(amount, intl);
  const n = (x: number) => x.toLocaleString(intl);
  const open = useSearchParams().get("promo") === promo.id;
  const [leaving, setLeaving] = useState(false);

  const { target } = promo;
  const plan = target.kind === "plan" ? SUBSCRIPTION_PLANS.find((p) => p.id === target.planId) : undefined;
  const pack = target.kind === "pack" ? findCreditPack(target.packId) : undefined;
  const shown = open && Boolean(plan || pack);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    // La page dessous ne défile pas pendant que la fenêtre est ouverte.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [shown]);

  if (!shown) return null;

  function close() {
    setLeaving(true);
    window.setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("promo");
      window.history.replaceState(null, "", url);
      setLeaving(false);
    }, 300);
  }

  const [top, bottom] = split(promo.title);

  return (
    <div
      className={[s.backdrop, leaving && s.leaving].filter(Boolean).join(" ")}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <aside role="dialog" aria-modal="true" aria-label={promo.kicker} className={s.dialog}>
        <div className={s.media}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={promo.photo} alt="" aria-hidden />
          <span className={s.tag}>{promo.kicker}</span>
        </div>
        <button type="button" className={s.close} onClick={close} aria-label={t.offers.close} title={t.offers.close}>
          <X />
        </button>

        <div className={s.body}>
          {promo.figure && (
            <p className={s.figure}>
              {promo.figure} {promo.figureLabel && <span>{promo.figureLabel}</span>}
            </p>
          )}
          <p className={s.title}>
            {top} {bottom && <em>{bottom}</em>}
          </p>
          <p className={s.text}>{promo.text}</p>

          {plan && target.kind === "plan" && (
            <>
              <div className={s.deal}>
                <div className={s.dealRow}>
                  <p className={s.name}>{S.plans[plan.tier]}</p>
                  <p className={s.prices}>
                    {subscriptionOff(plan, target.interval) > 0 && (
                      <span className={s.ref}>{price(packMonthlyEquivalent(plan))}</span>
                    )}
                    <span className={s.price}>{price(subscriptionMonthly(plan, target.interval))}</span>
                    <span className={s.per}>{P.perMonthShort}</span>
                  </p>
                </div>
                <div className={s.dealRow}>
                  <p className={s.sub}>
                    {fmt(target.interval === "year" ? S.creditsPerYear : S.creditsPerMonth, {
                      credits: n(planCredits(plan, target.interval)),
                    })}
                  </p>
                  <p className={s.sub}>
                    {target.interval === "year" ? fmt(P.billedYearly, { price: price(plan.year) }) : P.billedMonthly}
                  </p>
                </div>
              </div>
              <form action={subscribe}>
                <input type="hidden" name="plan" value={plan.id} />
                <input type="hidden" name="interval" value={target.interval} />
                <button type="submit" disabled={!enabled} className={`${c.subscribe} sheen`}>
                  {S.subscribe}
                  {subscriptionOff(plan, target.interval) > 0 && (
                    <span className={c.deal}>
                      {fmt(P.off, { pct: subscriptionOff(plan, target.interval) })}
                      {subscriptionYearlySaving(plan, target.interval) > 0 && (
                        <>
                          <span aria-hidden className="opacity-50">·</span>
                          {fmt(P.save, { amount: price(subscriptionYearlySaving(plan, target.interval)) })}
                        </>
                      )}
                    </span>
                  )}
                </button>
              </form>
            </>
          )}

          {pack && (
            <>
              <div className={s.deal}>
                <div className={s.dealRow}>
                  <p className={s.name}>
                    {n(pack.credits)} <em>{t.common.credits}</em>
                  </p>
                  <p className={s.prices}>
                    {packOff(pack) > 0 && <span className={s.ref}>{price(packReference(pack))}</span>}
                    <span className={s.price}>{price(pack.amount)}</span>
                  </p>
                </div>
                <div className={s.dealRow}>
                  <p className={s.sub}>{P.topupsNoExpiry}</p>
                  <p className={s.sub}>
                    {welcome
                      ? fmt(t.welcomeOffer.bonus, { n: n(welcomeBonus(pack)) })
                      : fmt(P.per100, { price: price(per100(pack)) })}
                  </p>
                </div>
              </div>
              <BuyButton pack={pack} card={card} nonce={nonce} enabled={enabled} block />
            </>
          )}

          <button type="button" className={s.later} onClick={close}>
            {t.offers.later}
          </button>
        </div>
      </aside>
    </div>
  );
}
