"use client";

import { CalendarClock, Clapperboard, Coins, Film, Image as ImageIcon, ScanFace, Video, Wand2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/provider";
import b from "./bottom-nav.module.css";
import sn from "./side-nav.module.css";

type NavLink = {
  href: string;
  key: "studio" | "image" | "video" | "edit" | "cinema" | "influencer" | "planning" | "credits";
  icon: LucideIcon;
  phone?: boolean;
};

// Le studio B-Effect, puis les pages des modèles (image, vidéo, modification,
// cinéma), puis le reste. `phone` : les cinq qui tiennent dans la barre du bas
// du téléphone.
const NAV_LINKS: NavLink[] = [
  { href: "/dashboard/generate", key: "studio", icon: Clapperboard, phone: true },
  { href: "/dashboard/image", key: "image", icon: ImageIcon, phone: true },
  { href: "/dashboard/video", key: "video", icon: Video, phone: true },
  { href: "/dashboard/video/edit", key: "edit", icon: Wand2 },
  { href: "/dashboard/cinema", key: "cinema", icon: Film, phone: true },
  { href: "/dashboard/influencer", key: "influencer", icon: ScanFace },
  { href: "/dashboard/planning", key: "planning", icon: CalendarClock },
  { href: "/dashboard/credits", key: "credits", icon: Coins, phone: true },
];
const PHONE_LINKS = NAV_LINKS.filter((l) => l.phone);

// L'entrée de la page ouverte : l'adresse la plus longue qui correspond
// (« /dashboard/video/edit » l'emporte sur « /dashboard/video »).
function useActiveIndex(links: NavLink[]) {
  const pathname = usePathname();
  let best = -1;
  links.forEach((l, i) => {
    if ((pathname === l.href || pathname.startsWith(`${l.href}/`)) && (best < 0 || l.href.length > links[best].href.length)) best = i;
  });
  return best;
}

// Navigation de la barre du haut (écrans larges) : une icône et le nom par
// entrée (le nom à partir de 1280 px : en dessous, les six noms débordent
// sous le solde ; l'explication en infobulle).
// La pastille de l'entrée active glisse de l'une à l'autre ; les entrées
// n'ayant pas la même largeur, elle est mesurée sur la page.
export function MainNav() {
  const { t } = useI18n();
  const activeIndex = useActiveIndex(NAV_LINKS);
  const links = useRef<(HTMLAnchorElement | null)[]>([]);
  const pill = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) return;
    const place = () => {
      const link = links.current[activeIndex];
      el.style.opacity = link ? "1" : "0";
      if (!link) return;
      el.style.width = `${link.offsetWidth}px`;
      el.style.transform = `translateX(${link.offsetLeft}px)`;
    };
    // Première pose sans glissement ; ensuite, il glisse.
    if (!placed.current) {
      el.style.transition = "none";
      place();
      void el.offsetWidth;
      el.style.transition = "";
      placed.current = true;
    } else {
      place();
    }
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [activeIndex, t]);

  return (
    <nav className="relative flex items-center gap-0.5">
      <span
        ref={pill}
        aria-hidden
        className="absolute inset-y-0 left-0 rounded-full bg-white opacity-0 transition-[transform,width,opacity] duration-300 [transition-timing-function:var(--ease-out)]"
      />
      {NAV_LINKS.map(({ href, key }, i) => {
        const active = i === activeIndex;
        return (
          <Link
            key={href}
            ref={(node) => {
              links.current[i] = node;
            }}
            href={href}
            title={t.shell.navHint[key]}
            aria-current={active ? "page" : undefined}
            className={`relative flex items-center rounded-full px-3 py-2 transition-colors duration-300 ${
              active ? "text-black" : "text-muted hover:text-text"
            }`}
          >
            {/* Comme la barre du bas : les noms seuls, sans icône. */}
            <span className="text-sm font-semibold whitespace-nowrap">{t.shell.nav[key]}</span>
          </Link>
        );
      })}
    </nav>
  );
}

// Pages de création (image, vidéo, cinéma) : la toile prend toute la place,
// le menu latéral s'y replie en barre d'icônes.
const COMPACT = ["/dashboard/image", "/dashboard/video", "/dashboard/cinema"];

// Menu latéral (grands écrans), au style de la landing : le nom en toutes
// lettres, les pages en grands noms numérotés, la page ouverte dans une
// pastille blanche qui glisse jusqu'à l'entrée cliquée. Replié (pages de
// création), il ne montre que les icônes et s'ouvre au survol par-dessus la
// page, sans la décaler.
export function SideNav() {
  const { t } = useI18n();
  const pathname = usePathname();
  const compact = COMPACT.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const activeIndex = useActiveIndex(NAV_LINKS);
  const [clicked, setClicked] = useState<number | null>(null);
  const current = clicked !== null && clicked !== activeIndex ? clicked : activeIndex;
  return (
    <aside className={`${sn.aside} ${compact ? sn.compact : ""}`}>
      <Link href="/dashboard" className={sn.brand} aria-label="Owarde">
        <span className={sn.brandFull}>Owarde</span>
        <span className={sn.brandShort} aria-hidden>
          O
        </span>
      </Link>
      <nav className={sn.nav}>
        <span
          aria-hidden
          className={sn.thumb}
          style={{ transform: `translateY(${Math.max(0, current) * 100}%)`, opacity: current < 0 ? 0 : 1 }}
        />
        {NAV_LINKS.map(({ href, key, icon: Icon }, i) => (
          <Link
            key={href}
            href={href}
            onClick={() => setClicked(i)}
            aria-current={i === activeIndex ? "page" : undefined}
            title={t.shell.navHint[key]}
            className={`${sn.item} ${i === current ? sn.active : ""}`}
          >
            <Icon className={sn.icon} aria-hidden />
            <span className={sn.num}>{String(i + 1).padStart(2, "0")}</span>
            <span className={sn.label}>{t.shell.nav[key]}</span>
          </Link>
        ))}
      </nav>
    </aside>
  );
}

// Barre d'onglets du bas (téléphone) : une pilule de verre flottante, les
// cinq pages à portée de pouce, en toutes lettres (sans icônes). La pastille blanche de la page ouverte
// glisse jusqu'à l'onglet touché dès le toucher, avec la courbe de la
// landing, puis la page suit.
export function BottomNav() {
  const { t } = useI18n();
  const activeIndex = useActiveIndex(PHONE_LINKS);
  const [tapped, setTapped] = useState<number | null>(null);
  // Une fois la page arrivée, c'est elle qui fait foi.
  const current = tapped !== null && tapped !== activeIndex ? tapped : activeIndex;
  const n = PHONE_LINKS.length;

  return (
    <div className={`${b.wrap} md:hidden`}>
      <nav className={b.bar} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        <span
          aria-hidden
          className={b.thumb}
          style={{
            width: `calc((100% - 10px) / ${n})`,
            transform: `translateX(${Math.max(0, current) * 100}%)`,
            opacity: current < 0 ? 0 : 1,
          }}
        />
        {PHONE_LINKS.map(({ href, key }, i) => (
          <Link
            key={href}
            href={href}
            onClick={() => setTapped(i)}
            aria-current={i === activeIndex ? "page" : undefined}
            className={`${b.item} ${i === current ? b.active : ""}`}
          >
            <span>{t.shell.nav[key]}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
