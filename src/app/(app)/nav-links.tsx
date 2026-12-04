"use client";

import {
  CalendarClock,
  Clapperboard,
  Coins,
  Columns2,
  FastForward,
  Film,
  ImageIcon,
  Layers,
  Megaphone,
  Move,
  PenTool,
  RefreshCcw,
  ScanFace,
  Type,
  Video,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import type { MegaItem, MegaMenuData } from "@/app/mega-menu";
import { SiteHeader } from "@/app/site-header";
import type { Dictionary } from "@/i18n/dictionaries/fr";
import { useI18n } from "@/i18n/provider";
import b from "./bottom-nav.module.css";
import sn from "./side-nav.module.css";

const NAV_LINKS: {
  href: string;
  key: "image" | "video" | "studio" | "cinema" | "influencer" | "planning" | "credits";
  icon: LucideIcon;
  // Sur téléphone, la barre du bas n’en garde que cinq.
  mobile?: boolean;
}[] = [
  { href: "/dashboard/image", key: "image", icon: ImageIcon, mobile: true },
  { href: "/dashboard/video", key: "video", icon: Video, mobile: true },
  { href: "/dashboard/generate", key: "studio", icon: Clapperboard, mobile: true },
  { href: "/dashboard/cinema", key: "cinema", icon: Film },
  { href: "/dashboard/influencer", key: "influencer", icon: ScanFace, mobile: true },
  { href: "/dashboard/planning", key: "planning", icon: CalendarClock },
  { href: "/dashboard/credits", key: "credits", icon: Coins, mobile: true },
];
const MOBILE_LINKS = NAV_LINKS.filter((l) => l.mobile);

// Pastille de marque devant un modèle (la référence y met le logo de
// l'éditeur).
function Monogram({ letter }: { letter: string }) {
  return (
    <span className="grid size-5 place-items-center rounded-[6px] bg-white/10 text-[11px] font-bold text-white/70">
      {letter}
    </span>
  );
}

// Menus déroulants Image et Vidéo, comme ceux de la référence, avec ce que
// nos modèles permettent.
function megaMenus(t: Dictionary): Partial<Record<(typeof NAV_LINKS)[number]["key"], MegaMenuData>> {
  const m = t.megaMenu;
  const top = { text: m.top, tone: "top" as const };
  const fresh = { text: m.new, tone: "new" as const };
  const model = (href: string, label: string, letter: string, badge?: MegaItem["badge"]) => ({
    href,
    label,
    icon: <Monogram letter={letter} />,
    badge,
  });
  return {
    image: {
      cards: [
        { href: "/dashboard/image", label: m.image.create, image: "/photos/red-glass.jpg" },
        { href: "/dashboard/image/edit", label: m.image.edit, image: "/photos/mirror.jpg" },
        { href: "/dashboard/influencer", label: m.image.influencer, image: "/influencers/hero.jpg", video: "/influencers/hero.mp4" },
        { href: "/dashboard/image?model=marketing-studio/image", label: m.image.ads, image: "/photos/shelves.jpg" },
      ],
      columns: [
        {
          title: m.features,
          items: [
            { href: "/dashboard/image/edit", label: m.image.edit, icon: <Wand2 /> },
            { href: "/dashboard/image?model=kling-image/v4.0/series", label: m.image.series, icon: <Layers /> },
            { href: "/dashboard/image?model=marketing-studio/image", label: m.image.ads, icon: <Megaphone /> },
            { href: "/dashboard/image?model=ideogram", label: m.image.text, icon: <Type /> },
            { href: "/dashboard/image?model=recraft/v4.1", label: m.image.design, icon: <PenTool /> },
          ],
        },
        {
          title: m.models,
          items: [
            model("/dashboard/image?model=bytedance/seedream/v5.0/pro", "Seedream 5.0 Pro", "B", fresh),
            model("/dashboard/image?model=higgsfield-ai/soul/v2", "Soul 2", "O", top),
            model("/dashboard/image?model=kling-image/v4.0", "Kling Image 4.0", "K"),
            model("/dashboard/image?model=xai/grok-imagine-image-2.0", "Grok Imagine 2.0", "X"),
            model("/dashboard/image?model=alibaba/qwen-image-3", "Qwen Image 3", "A"),
          ],
          more: { href: "/dashboard/image?models=1", label: m.more },
        },
      ],
    },
    video: {
      cards: [
        { href: "/dashboard/video", label: m.video.create, image: "/showcase/courtyard.jpg", video: "/showcase/courtyard.mp4" },
        { href: "/dashboard/video/edit", label: m.video.edit, image: "/demos/demo-05.jpg", video: "/demos/demo-05.mp4" },
        { href: "/dashboard/cinema", label: m.video.cinema, image: "/demos/hero-drift.jpg", video: "/demos/hero-drift.mp4" },
        { href: "/dashboard/generate", label: m.video.studio, image: "/demos/drift-rose-v.jpg", video: "/demos/drift-rose-v.mp4" },
      ],
      columns: [
        {
          title: m.features,
          items: [
            { href: "/dashboard/video/edit?tool=edit", label: m.video.edit, icon: <Wand2 /> },
            { href: "/dashboard/video/edit?tool=extend", label: m.video.extend, icon: <FastForward /> },
            { href: "/dashboard/video/edit?tool=motion", label: m.video.motion, icon: <Move /> },
            { href: "/dashboard/video/edit?tool=remake", label: m.video.remake, icon: <RefreshCcw /> },
            { href: "/dashboard/video?model=kling-video/o3/first-last-frame", label: m.video.frames, icon: <Columns2 /> },
          ],
        },
        {
          title: m.models,
          items: [
            model("/dashboard/video?model=bytedance/seedance-2.5", "Seedance 2.5", "B", top),
            model("/dashboard/video?model=kling-video/v4.0", "Kling 4.0", "K", fresh),
            model("/dashboard/video?model=kling-video/v4.0-flash", "Kling 4.0 Flash", "K"),
            model("/dashboard/video?model=alibaba/wan-3.0-prime", "Wan 3.0 Prime", "A"),
            model("/dashboard/video?model=minimax/h3-highspeed", "MiniMax H3", "M"),
          ],
          more: { href: "/dashboard/video?models=1", label: m.more },
        },
      ],
    },
  };
}

// En-tête de l'espace connecté : les pages en liens, la page ouverte en blanc.
export function AppHeader({ children }: { children?: React.ReactNode }) {
  const isActive = useActive();
  const { t } = useI18n();
  const menus = megaMenus(t);
  return (
    <SiteHeader
      home="/dashboard"
      links={NAV_LINKS.map(({ href, key }) => ({
        href,
        label: t.shell.nav[key],
        title: menus[key] ? undefined : t.shell.navHint[key],
        active: isActive(href),
        menu: menus[key],
      }))}
    >
      {children}
    </SiteHeader>
  );
}

function useActive() {
  const pathname = usePathname();
  return (href: string) => pathname.startsWith(href);
}

// Navigation de la barre du haut (écrans larges) : une icône et le nom par
// entrée (le nom à partir de 1280 px : en dessous, les six noms débordent
// sous le solde ; l'explication en infobulle).
// La pastille de l'entrée active glisse de l'une à l'autre ; les entrées
// n'ayant pas la même largeur, elle est mesurée sur la page.
export function MainNav() {
  const isActive = useActive();
  const { t } = useI18n();
  const activeIndex = NAV_LINKS.findIndex((l) => isActive(l.href));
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

// Menu latéral (grands écrans), au style de la landing : le nom en toutes
// lettres, les pages en grands noms numérotés, la page ouverte dans une
// pastille blanche qui glisse jusqu'à l'entrée cliquée.
export function SideNav() {
  const isActive = useActive();
  const { t } = useI18n();
  const activeIndex = NAV_LINKS.findIndex((l) => isActive(l.href));
  const [clicked, setClicked] = useState<number | null>(null);
  const current = clicked !== null && clicked !== activeIndex ? clicked : activeIndex;
  return (
    <aside className={sn.aside}>
      <Link href="/dashboard" className={sn.brand}>
        Owarde
      </Link>
      <nav className={sn.nav}>
        <span
          aria-hidden
          className={sn.thumb}
          style={{ transform: `translateY(${Math.max(0, current) * 100}%)`, opacity: current < 0 ? 0 : 1 }}
        />
        {NAV_LINKS.map(({ href, key }, i) => (
          <Link
            key={href}
            href={href}
            onClick={() => setClicked(i)}
            aria-current={i === activeIndex ? "page" : undefined}
            title={t.shell.navHint[key]}
            className={`${sn.item} ${i === current ? sn.active : ""}`}
          >
            <span className={sn.num}>{String(i + 1).padStart(2, "0")}</span>
            {t.shell.nav[key]}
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
  const isActive = useActive();
  const { t } = useI18n();
  const activeIndex = MOBILE_LINKS.findIndex((l) => isActive(l.href));
  const [tapped, setTapped] = useState<number | null>(null);
  // Une fois la page arrivée, c'est elle qui fait foi.
  const current = tapped !== null && tapped !== activeIndex ? tapped : activeIndex;
  const n = MOBILE_LINKS.length;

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
        {MOBILE_LINKS.map(({ href, key }, i) => (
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
