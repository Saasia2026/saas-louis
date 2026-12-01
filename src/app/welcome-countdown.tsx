"use client";

import { ArrowUpRight, Clock, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { WELCOME_BONUS_PERCENT } from "@/lib/credit-packs";
import b from "./offer-bar.module.css";

const WELCOME_CLOSED = "twinpost-welcome-closed";

function remaining(deadline: number) {
  const diff = deadline - Date.now();
  if (diff <= 0) return null;
  const h = Math.floor(diff / 3_600_000);
  const m = String(Math.floor((diff % 3_600_000) / 60_000)).padStart(2, "0");
  const s = String(Math.floor((diff % 60_000) / 1_000)).padStart(2, "0");
  return `${h} h ${m} min ${s} s`;
}

// Temps restant avant la fin de l'offre de bienvenue, seconde par seconde.
// L'échéance est réelle (48 h après l'inscription, voir welcomeDeadline) :
// passée, l'offre n'existe plus pour ce compte. null avant le montage (pas
// d'heure dans le rendu serveur) et une fois l'offre finie.
export function useRemaining(deadline: number) {
  const [time, setTime] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => setTime(remaining(deadline));
    tick();
    const id = window.setInterval(tick, 1_000);
    return () => window.clearInterval(id);
  }, [deadline]);
  return time;
}

// Ligne de la page des crédits : l'offre et le temps qui lui reste.
export function WelcomeLine({ deadline }: { deadline: number }) {
  const { t } = useI18n();
  const W = t.welcomeOffer;
  const time = useRemaining(deadline);
  if (!time) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm">
      <span className="font-semibold">{fmt(W.line, { pct: WELCOME_BONUS_PERCENT })}</span>
      <span className="inline-flex items-center gap-1.5 text-muted">
        <Clock className="size-3.5" />
        {W.endsIn} <span className="tabular-nums text-text">{time}</span>
      </span>
    </p>
  );
}

// Bandeau du haut pour un compte qui a encore droit à l'offre de bienvenue.
// La croix le masque pour la visite ; l'offre, elle, reste valable.
export function WelcomeCountdown({ deadline, href }: { deadline: number; href: string }) {
  const { t } = useI18n();
  const W = t.welcomeOffer;
  const time = useRemaining(deadline);
  const [closed, setClosed] = useState(false);
  // Déjà masqué pendant cette visite (lu hors du rendu serveur).
  const stored = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return window.sessionStorage.getItem(WELCOME_CLOSED) === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );

  if (closed || stored || !time) return null;

  return (
    <div className={b.bar} data-offer-bar role="region" aria-label={W.chip}>
      <Link href={href} className={b.link}>
        <span className={b.chip}>{W.chip}</span>
        <span className={b.text}>
          {fmt(W.text, { pct: WELCOME_BONUS_PERCENT })}
          <Clock className="mx-1.5 inline size-3.5 align-[-2px]" />
          <span className="tabular-nums">{time}</span>
        </span>
        <span className={b.short}>
          {fmt(W.short, { pct: WELCOME_BONUS_PERCENT })} <span className="tabular-nums">{time}</span>
        </span>
        <span className={b.cta}>
          {W.cta}
          <ArrowUpRight />
        </span>
      </Link>
      <button
        type="button"
        className={b.close}
        aria-label={W.close}
        title={W.close}
        onClick={() => {
          try {
            window.sessionStorage.setItem(WELCOME_CLOSED, "1");
          } catch {
            // Stockage bloqué : masqué pour cette page seulement.
          }
          setClosed(true);
        }}
      >
        <X />
      </button>
    </div>
  );
}
