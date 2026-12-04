"use client";

import Link from "next/link";
import { MegaNav, type MegaLink } from "./mega-menu";
import s from "./site-header.module.css";

// En-tête du site, le même sur l'accueil et dans l'espace connecté : le logo
// dans un carré rose, les pages en liens serrés (la page ouverte en blanc,
// les autres en gris), puis à droite ce que la page y pose (langue, solde,
// compte, bouton d'entrée).

export type HeaderLink = MegaLink;

export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <span className={s.mark} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
        <path d="M7.5 8.5c0-2.2 2-4 4.5-4s4.5 1.8 4.5 4v7c0 2.2-2 4-4.5 4s-4.5-1.8-4.5-4" />
        <path d="M7.5 12.5h5" />
      </svg>
    </span>
  );
}

export function SiteHeader({
  home,
  links,
  children,
}: {
  home: string;
  links: HeaderLink[];
  children?: React.ReactNode;
}) {
  return (
    <header className={s.header}>
      <div className={s.inner}>
        <Link href={home} className={s.logo} aria-label="Owarde">
          <LogoMark />
          <span className={s.word}>Owarde</span>
        </Link>
        <MegaNav links={links} navClass={s.nav} linkClass={s.link} activeClass={s.active} badgeClass={s.badge} />
        <div className={s.right}>{children}</div>
      </div>
    </header>
  );
}

