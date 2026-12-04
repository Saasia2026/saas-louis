"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import s from "./mega-menu.module.css";

// Menus déroulants de l'en-tête, relevés sur la référence : quatre grandes
// cartes illustrées (vidéo au survol), puis deux colonnes « Fonctionnalités »
// et « Modèles ». Le panneau change de taille d'un menu à l'autre et les
// contenus glissent de 12 px dans le sens du déplacement.

export type MegaCard = { href: string; label: string; image: string; video?: string };
export type MegaItem = { href: string; label: string; icon?: ReactNode; badge?: { text: string; tone: "top" | "new" } };
export type MegaColumn = { title: string; items: MegaItem[]; more?: { href: string; label: string } };
export type MegaMenuData = { cards: MegaCard[]; columns: MegaColumn[] };

export type MegaLink = {
  href: string;
  label: string;
  title?: string;
  active?: boolean;
  badge?: string;
  menu?: MegaMenuData;
};

export function MegaNav({ links, linkClass, activeClass, badgeClass, navClass }: {
  links: MegaLink[];
  navClass: string;
  linkClass: string;
  activeClass: string;
  badgeClass: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [dir, setDir] = useState(1);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layers = useRef<(HTMLDivElement | null)[]>([]);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  function show(i: number | null) {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (i === null || !links[i]?.menu) {
      closeTimer.current = setTimeout(() => setOpen(null), i === null ? 140 : 0);
      return;
    }
    if (open !== null && open !== i) setDir(i > open ? 1 : -1);
    setOpen(i);
  }

  // Taille du panneau : celle du menu affiché, pour la transition entre
  // deux menus.
  useLayoutEffect(() => {
    if (open === null) return;
    const el = layers.current[open];
    if (!el) return;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const isOpen = open !== null;

  return (
    <div className={s.root} onMouseLeave={() => show(null)}>
      <nav className={`${navClass} ${isOpen ? s.navOpen : ""}`}>
        {links.map((l, i) => (
          <Link
            key={l.href + l.label}
            href={l.href}
            title={l.title}
            aria-current={l.active ? "page" : undefined}
            aria-expanded={l.menu ? open === i : undefined}
            className={`${linkClass} ${l.active || open === i ? activeClass : ""}`}
            onMouseEnter={() => show(l.menu ? i : null)}
            onFocus={() => show(l.menu ? i : null)}
            onClick={() => setOpen(null)}
          >
            {l.label}
            {l.badge && <span className={badgeClass}>{l.badge}</span>}
          </Link>
        ))}
      </nav>

      <div
        className={`${s.panel} ${isOpen ? s.open : ""}`}
        data-dir={dir}
        style={size ? { width: size.w, height: size.h } : undefined}
        onMouseEnter={() => closeTimer.current && clearTimeout(closeTimer.current)}
        aria-hidden={!isOpen}
      >
        {links.map((l, i) =>
          l.menu ? (
            <div
              key={l.href}
              ref={(node) => {
                layers.current[i] = node;
              }}
              className={`${s.layer} ${open === i ? s.shown : ""}`}
            >
              <MenuBody menu={l.menu} onNavigate={() => setOpen(null)} active={open === i} />
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

function MenuBody({ menu, onNavigate, active }: { menu: MegaMenuData; onNavigate: () => void; active: boolean }) {
  return (
    <div className={s.body}>
      <div className={s.cards} style={{ gridTemplateColumns: `repeat(${menu.cards.length}, minmax(0, 1fr))` }}>
        {menu.cards.map((c) => (
          <Card key={c.href + c.label} card={c} onNavigate={onNavigate} tabbable={active} />
        ))}
      </div>
      <div className={s.rule} />
      <div className={s.columns} style={{ gridTemplateColumns: `repeat(${menu.columns.length}, minmax(0, 1fr))` }}>
        {menu.columns.map((col) => (
          <div key={col.title} className={s.column}>
            <div className={s.colTitle}>{col.title}</div>
            {col.items.map((it) => (
              <Link
                key={it.href + it.label}
                href={it.href}
                className={s.row}
                onClick={onNavigate}
                tabIndex={active ? undefined : -1}
              >
                {it.icon && <span className={s.rowIcon}>{it.icon}</span>}
                <span className={s.rowLabel}>{it.label}</span>
                {it.badge && <span className={it.badge.tone === "top" ? s.badgeTop : s.badgeNew}>{it.badge.text}</span>}
              </Link>
            ))}
            {col.more && (
              <Link href={col.more.href} className={s.more} onClick={onNavigate} tabIndex={active ? undefined : -1}>
                {col.more.label}
                <ChevronDown size={14} />
              </Link>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Card({ card, onNavigate, tabbable }: { card: MegaCard; onNavigate: () => void; tabbable: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  return (
    <Link
      href={card.href}
      className={s.card}
      onClick={onNavigate}
      tabIndex={tabbable ? undefined : -1}
      onMouseEnter={() => void video.current?.play().catch(() => {})}
      onMouseLeave={() => video.current?.pause()}
      onMouseMove={(e) => {
        const r = box.current?.getBoundingClientRect();
        if (!r || !box.current) return;
        box.current.style.setProperty("--mx", `${e.clientX - r.left}px`);
        box.current.style.setProperty("--my", `${e.clientY - r.top}px`);
      }}
    >
      <span ref={box} className={s.cardBox}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={card.image} alt="" className={s.cardMedia} loading="lazy" />
        {card.video && (
          <video ref={video} src={card.video} muted loop playsInline preload="none" className={s.cardMedia} />
        )}
        <span className={s.shine} aria-hidden />
        <span className={s.edge} aria-hidden />
      </span>
      <span className={s.cardLabel}>{card.label}</span>
    </Link>
  );
}
