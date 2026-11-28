"use client";

import { Coins, Film, LogOut, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/app/login/actions";
import { fmt, INTL_LOCALES } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { AccountSummary } from "@/lib/account-summary";
import s from "./account-ring.module.css";

// Compte en haut à droite : la photo dans un cercle d'utilisation (la part
// des crédits qui reste, en rose). Au survol, le solde ; au clic, le panneau
// du compte (photo, nom, solde, recharge, vidéos, déconnexion).
export function AccountRing({ account }: { account: AccountSummary }) {
  const { t, locale } = useI18n();
  const A = t.account;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const nf = new Intl.NumberFormat(INTL_LOCALES[locale]);
  const share = Math.max(0, Math.min(1, account.credits / account.full));
  const R = 19;
  const C = 2 * Math.PI * R;
  const initial = (account.name || account.email || "?").charAt(0).toUpperCase();
  const remaining = fmt(A.remaining, { n: nf.format(account.credits) });

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const avatar = (size: "sm" | "lg") =>
    account.avatarUrl ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={account.avatarUrl} alt="" className={size === "lg" ? s.avatarLg : s.avatar} referrerPolicy="no-referrer" />
    ) : (
      <span className={size === "lg" ? s.avatarLg : s.avatar}>{initial}</span>
    );

  return (
    <div ref={wrap} className={s.wrap}>
      <button
        type="button"
        className={s.ring}
        aria-expanded={open}
        aria-label={`${account.name} · ${remaining}`}
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 44 44" aria-hidden>
          <circle cx="22" cy="22" r={R} className={s.track} />
          <circle
            cx="22"
            cy="22"
            r={R}
            className={s.used}
            strokeDasharray={C}
            strokeDashoffset={C * (1 - share)}
          />
        </svg>
        {avatar("sm")}
        {/* Au survol : le solde. */}
        {!open && <span className={s.tip}>{remaining}</span>}
      </button>

      {open && (
        <div className={s.panel} role="dialog" aria-label={A.title}>
          <div className={s.who}>
            {avatar("lg")}
            <div className={s.whoText}>
              <b>{account.name}</b>
              <small>{account.email}</small>
            </div>
          </div>

          <div className={s.balance}>
            <span className={s.balanceLabel}>{A.balance}</span>
            <div className={s.balanceRow}>
              <b>{nf.format(account.credits)}</b>
              <small>{t.common.credits}</small>
            </div>
            <div className={s.bar}>
              <i style={{ width: `${share * 100}%` }} />
            </div>
            <small className={s.balanceNote}>
              {fmt(A.ofTotal, { n: nf.format(account.full) })}
              {account.plan ? ` · ${account.plan}` : ""}
            </small>
          </div>

          <div className={s.links}>
            <Link href="/dashboard/credits" className={`btn btn-primary ${s.full}`} onClick={() => setOpen(false)}>
              <Plus />
              {t.shell.recharge}
            </Link>
            <Link href="/dashboard/videos" className={s.item} onClick={() => setOpen(false)}>
              <Film />
              {t.shell.nav.videos}
            </Link>
            <Link href="/dashboard/credits" className={s.item} onClick={() => setOpen(false)}>
              <Coins />
              {t.shell.nav.credits}
            </Link>
            <form action={signOut}>
              <button type="submit" className={s.item}>
                <LogOut />
                {t.common.signOut}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
