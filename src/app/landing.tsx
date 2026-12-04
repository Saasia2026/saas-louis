"use client";

import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  Layers,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, type CSSProperties } from "react";
import { LanguageSwitcher } from "@/app/language-switcher";
import { SiteHeader } from "@/app/site-header";
import hs from "./site-header.module.css";
import s from "./landing.module.css";

// Accueil en page longue : en-tête collé en haut, bannière d'accroche sur
// fond lumineux, rangée de cartes, tuiles de fonctionnalités, puis des
// sections à titre rose en capitales (galeries de rendus, avant / après,
// étapes, tarifs) et un pied de page rose.

export type LandingPack = {
  id: string;
  credits: string;
  price: string;
  perEuro: string;
  bonus: string | null;
  tagline: string;
  featured: boolean;
};

export type LandingCopy = {
  nav: { studio: string; influencer: string; planning: string; credits: string };
  examples: string;
  howItWorks: string;
  pricing: string;
  signIn: string;
  start: string;
  eyebrow: string;
  titleTop: string;
  titleBottom: string;
  heroText: string;
  ctaFirst: string;
  seeExamples: string;
  features: { title: string; text: string }[];
  models: string[];
  galleryTitle: string;
  gallerySub: string;
  seeAll: string;
  wipeEyebrow: string;
  wipeTitle: string;
  wipeText: string;
  compareBefore: string;
  compareAfter: string;
  stepsSub: string;
  steps: { title: string; text: string }[];
  examplesTitle: string;
  examplesText: string;
  pricingTitle: string;
  popular: string;
  subsBefore: string;
  subsOff: string;
  subsAfter: string;
  allPrices: string;
  finalTop: string;
  finalBottom: string;
  exploreMore: string;
  footerProduct: string;
  footerResources: string;
  footerLegal: string;
  terms: string;
  privacy: string;
};

type Hrefs = { studio: string; start: string; credits: string; influencer: string; planning: string };

type Props = { copy: LandingCopy; packs: LandingPack[]; hrefs: Hrefs; loggedIn: boolean };

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

// Rangée de cartes sous la bannière : une fonctionnalité par carte.
const SPOTLIGHT = ["/examples/mma-apres", "/examples/ours", "/demos/demo-17", "/examples/shinka-card", "/demos/demo-20"];

// Galerie verticale : rendus au format téléphone.
const GALLERY = [1, 3, 4, 5, 8, 9, 10, 11, 12, 15, 16, 17, 19, 20, 24].map((n) => `/examples/gallery/g-${String(n).padStart(2, "0")}`);

// Mur d'exemples horizontaux, en colonnes de hauteurs différentes.
const WALL = [
  ["/demos/demo-01", "/examples/genjutsu-camion", "/demos/demo-09"],
  ["/examples/genjutsu-bras-de-fer", "/demos/demo-02", "/examples/chien"],
  ["/demos/demo-11", "/examples/genjutsu-salle", "/demos/demo-14", "/demos/demo-04"],
  ["/demos/demo-19", "/demos/demo-21", "/examples/gallery/g-22"],
];

const TILE_ICONS: LucideIcon[] = [Sparkles, Film, Volume2, Clapperboard, Layers, ShieldCheck];

// Une vidéo muette qui ne joue que visible (ou au survol si hover) : sinon
// seule son image fixe est chargée.
function Clip({ src, hover = false, className }: { src: string; hover?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || hover) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          v.muted = true;
          v.play().catch(() => {});
        } else v.pause();
      },
      { threshold: 0.25 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [hover]);
  const on = hover
    ? {
        onMouseEnter: () => {
          const v = ref.current;
          if (!v) return;
          v.muted = true;
          v.play().catch(() => {});
        },
        onMouseLeave: () => ref.current?.pause(),
      }
    : {};
  return (
    <video
      ref={ref}
      className={className}
      src={`${src}.mp4`}
      poster={`${src}.jpg`}
      muted
      loop
      playsInline
      preload="none"
      disablePictureInPicture
      disableRemotePlayback
      {...on}
    />
  );
}

function SectionHead({ id, title, sub, action }: { id?: string; title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div id={id} className={s.head}>
      <div>
        <h2 className={s.h2}>{title}</h2>
        {sub && <p className={s.sub}>{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Landing({ copy: c, packs, hrefs, loggedIn }: Props) {
  const row = useRef<HTMLUListElement>(null);
  const scrollRow = (dir: 1 | -1) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.66, behavior: "smooth" });
  };

  const spotlight = [c.features[1], c.features[2], c.features[3], c.features[0], c.features[4]];
  const tiles = [...c.models, c.features[4].title].slice(0, 6);

  return (
    <div className={s.root}>
      <SiteHeader
        home="/"
        links={[
          { href: hrefs.studio, label: c.nav.studio },
          { href: hrefs.influencer, label: c.nav.influencer },
          { href: "#exemples", label: c.examples },
          { href: "#etapes", label: c.howItWorks },
          { href: hrefs.planning, label: c.nav.planning },
        ]}
      >
        <span className={s.lang}>
          <LanguageSwitcher />
        </span>
        <Link href="#tarifs" className={hs.quiet}>
          {c.pricing}
        </Link>
        {!loggedIn && (
          <Link href="/login" className={cx(hs.quiet, s.hideSm)}>
            {c.signIn}
          </Link>
        )}
        <Link href={hrefs.studio} className={hs.cta}>
          {c.start}
        </Link>
      </SiteHeader>

      <main className={s.main}>
        {/* Bannière d'accroche : fond lumineux rose, quadrillage en fuite,
            titre en plaque rose puis en grandes capitales. */}
        <section className={s.hero}>
          <Clip src="/demos/hero-drift" className={s.heroVideo} />
          <span aria-hidden className={s.heroGlow} />
          <span aria-hidden className={s.heroGrid} />
          <div className={s.heroInner}>
            <p className={s.heroKicker}>{c.eyebrow}</p>
            <h1 className={s.heroTitle}>
              <span className={s.plate}>{c.titleTop}</span>
              <span className={s.heroLine}>{c.titleBottom}</span>
            </h1>
            <p className={s.heroText}>{c.heroText}</p>
            <div className={s.heroActions}>
              <Link href={hrefs.studio} className={s.mkPrimary}>
                {c.ctaFirst}
              </Link>
              <Link href="#exemples" className={s.mkDark}>
                {c.seeExamples}
              </Link>
            </div>
          </div>
        </section>

        {/* Rangée de cartes : une fonctionnalité par carte, défilement
            horizontal avec flèches au survol. */}
        <section className={s.spot}>
          <ul ref={row} className={s.spotRow}>
            {spotlight.map((f, i) => (
              <li key={f.title} className={s.spotItem}>
                <Link href={hrefs.studio} className={s.spotLink}>
                  <span className={s.spotMedia}>
                    <Clip src={SPOTLIGHT[i]} />
                  </span>
                  <b className={s.spotTitle}>{f.title}</b>
                  <span className={s.spotText}>{f.text}</span>
                </Link>
              </li>
            ))}
          </ul>
          <button type="button" className={cx(s.arrow, s.arrowL)} onClick={() => scrollRow(-1)} aria-label="←">
            <ChevronLeft />
          </button>
          <button type="button" className={cx(s.arrow, s.arrowR)} onClick={() => scrollRow(1)} aria-label="→">
            <ChevronRight />
          </button>
        </section>

        {/* Offre à gauche, tuiles de fonctionnalités à droite. */}
        <section className={s.duo}>
          <Link href={hrefs.credits} className={s.offer}>
            <span aria-hidden className={s.offerGlow} />
            <span aria-hidden className={s.offerGrid} />
            <span className={s.offerTag}>{c.pricing}</span>
            <span className={s.offerTitle}>
              {c.pricingTitle}
              <em>
                {c.subsBefore}
                {c.subsOff}
                {c.subsAfter}
              </em>
            </span>
            <span className={s.offerActions}>
              <span className={s.mkPrimary}>{c.allPrices}</span>
              <span className={s.mkDark}>{c.start}</span>
            </span>
          </Link>
          <ul className={s.tiles}>
            {tiles.map((label, i) => {
              const Icon = TILE_ICONS[i] ?? Sparkles;
              return (
                <li key={label}>
                  <Link href={hrefs.studio} className={s.tile}>
                    <span className={s.tileInner}>
                      <span className={s.tileTop}>
                        <Icon aria-hidden />
                      </span>
                      <b>{label}</b>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Galerie de rendus verticaux, coupée en bas par un fondu. */}
        <section className={s.section}>
          <SectionHead id="exemples" title={c.galleryTitle} sub={c.gallerySub} />
          <div className={s.galleryWrap}>
            <ul className={s.gallery}>
              {GALLERY.map((src) => (
                <li key={src} className={s.card9x16}>
                  <Clip src={src} hover className={s.cover} />
                </li>
              ))}
            </ul>
            <div className={s.fade}>
              <Link href={hrefs.studio} className={s.pillBtn}>
                {c.seeAll}
                <ArrowUpRight />
              </Link>
            </div>
          </div>
        </section>

        {/* Avant / après. */}
        <section className={s.section}>
          <SectionHead title={c.wipeTitle} sub={c.wipeText} />
          <Compare before={c.compareBefore} after={c.compareAfter} />
        </section>

        {/* Trois étapes : média, titre en capitales, texte gris. */}
        <section className={cx(s.section, s.stepsBlock)}>
          <SectionHead id="etapes" title={c.howItWorks} sub={c.stepsSub} />
          <ol className={s.steps}>
            {c.steps.map((step, i) => (
              <li key={step.title} className={s.step}>
                <span className={s.stepMedia}>
                  {i === 1 ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src="/examples/micro-perso.jpg" alt="" />
                  ) : (
                    <Clip src={`/examples/${i === 0 ? "micro-avant" : "micro-apres"}`} />
                  )}
                  <span className={s.stepNum}>{String(i + 1).padStart(2, "0")}</span>
                </span>
                <b className={s.stepTitle}>{step.title}</b>
                <span className={s.stepText}>{step.text}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* Mur d'exemples horizontaux. */}
        <section className={s.section}>
          <SectionHead title={c.examplesTitle} sub={c.examplesText} />
          <div className={s.wall}>
            {WALL.map((col, i) => (
              <ul key={i} className={s.wallCol}>
                {col.map((src) => (
                  <li key={src} className={s.wallItem}>
                    <Clip src={src} hover className={s.cover} />
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </section>

        {/* Tarifs : trois cartes, la populaire en rose. */}
        <section className={s.section}>
          <SectionHead
            id="tarifs"
            title={c.pricing}
            sub={`${c.subsBefore}${c.subsOff}${c.subsAfter}`}
            action={
              <Link href={hrefs.credits} className={s.headLink}>
                {c.allPrices}
                <ArrowRight />
              </Link>
            }
          />
          <ul className={s.plans}>
            {packs.map((pack) => (
              <li key={pack.id}>
                <Link href={hrefs.start} className={cx(s.plan, pack.featured && s.planHot)}>
                  <span className={s.planHead}>
                    <span className={s.planName}>{pack.credits}</span>
                    {pack.featured && <span className={s.planBadge}>{c.popular}</span>}
                  </span>
                  <span className={s.planTag}>{pack.tagline}</span>
                  <span className={s.planPrice}>{pack.price}</span>
                  <span className={s.planMeta}>{pack.bonus ?? pack.perEuro}</span>
                  <span className={cx(pack.featured ? s.mkPrimary : s.mkWhite, s.planBtn)}>{c.start}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {/* Dernière bannière : dégradé gris, étiquette rose, gros titre. */}
        <section className={s.final}>
          <Clip src="/demos/demo-20" className={s.finalVideo} />
          <span aria-hidden className={s.finalShade} />
          <div className={s.finalInner}>
            <span className={s.finalTag}>{c.nav.studio}</span>
            <h2 className={s.finalTitle}>
              {c.finalTop}
              <br />
              {c.finalBottom}
            </h2>
            <Link href={hrefs.studio} className={s.mkWhite}>
              {c.ctaFirst}
            </Link>
          </div>
        </section>

        {/* Nuage de liens. */}
        <section className={s.explore}>
          <h2 className={s.exploreTitle}>{c.exploreMore}</h2>
          <div className={s.chips}>
            {[
              [c.nav.studio, hrefs.studio],
              [c.nav.influencer, hrefs.influencer],
              [c.nav.planning, hrefs.planning],
              [c.nav.credits, hrefs.credits],
              ...c.features.map((f) => [f.title, hrefs.studio]),
              ...c.models.map((m) => [m, hrefs.studio]),
            ].map(([label, href]) => (
              <Link key={label} href={href} className={s.chip}>
                {label}
              </Link>
            ))}
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={s.footTop}>
          <p className={s.footBrand}>
            {c.titleTop}
            <br />
            {c.titleBottom}
          </p>
          <nav className={s.footCols}>
            <div>
              <h3>{c.footerProduct}</h3>
              <Link href={hrefs.studio}>{c.nav.studio}</Link>
              <Link href={hrefs.influencer}>{c.nav.influencer}</Link>
              <Link href={hrefs.planning}>{c.nav.planning}</Link>
              <Link href={hrefs.credits}>{c.nav.credits}</Link>
            </div>
            <div>
              <h3>{c.footerResources}</h3>
              <Link href="#exemples">{c.examples}</Link>
              <Link href="#etapes">{c.howItWorks}</Link>
              <Link href="#tarifs">{c.pricing}</Link>
            </div>
            <div>
              <h3>{c.footerLegal}</h3>
              <Link href="/conditions">{c.terms}</Link>
              <Link href="/confidentialite">{c.privacy}</Link>
            </div>
          </nav>
        </div>
        <div className={s.footBar}>
          <span>© {new Date().getFullYear()} Owarde</span>
          <span className={s.footLinks}>
            <Link href="/conditions">{c.terms}</Link>
            <Link href="/confidentialite">{c.privacy}</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}

// Avant / après : la séparation suit la souris sur la carte, et balaie toute
// seule le reste du temps.
function Compare({ before, after }: { before: string; after: string }) {
  const box = useRef<HTMLDivElement>(null);
  const va = useRef<HTMLVideoElement>(null);
  const vb = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let target = 50;
    let p = 50;
    let manual = false;
    let t0 = performance.now();
    let raf = 0;
    const move = (e: PointerEvent) => {
      manual = true;
      const b = el.getBoundingClientRect();
      target = Math.min(100, Math.max(0, ((e.clientX - b.left) / b.width) * 100));
    };
    const leave = () => {
      manual = false;
      t0 = performance.now();
    };
    const loop = (now: number) => {
      if (!manual) target = 50 + Math.sin((now - t0) / 1300) * 34;
      p += (target - p) * 0.12;
      el.style.setProperty("--p", `${p}%`);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    const io = new IntersectionObserver(([e]) => {
      for (const v of [va.current, vb.current]) {
        if (!v) continue;
        if (e.isIntersecting) {
          v.muted = true;
          v.play().catch(() => {});
        } else v.pause();
      }
    });
    io.observe(el);
    const sync = window.setInterval(() => {
      const a = va.current;
      const b = vb.current;
      if (a && b && !a.paused && Math.abs(a.currentTime - b.currentTime) > 0.08) b.currentTime = a.currentTime;
    }, 500);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.clearInterval(sync);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, []);

  return (
    <div ref={box} className={s.compare} style={{ "--p": "50%" } as CSSProperties}>
      <video ref={va} src="/examples/mma-avant.mp4" poster="/examples/mma-avant.jpg" muted loop playsInline preload="none" />
      <video ref={vb} className={s.after} src="/examples/mma-apres.mp4" poster="/examples/mma-apres.jpg" muted loop playsInline preload="none" />
      <span className={s.split} />
      <span className={s.knob}>
        <ScanFace aria-hidden />
      </span>
      <span className={cx(s.tag, s.tagA)}>{before}</span>
      <span className={cx(s.tag, s.tagB)}>{after}</span>
    </div>
  );
}
