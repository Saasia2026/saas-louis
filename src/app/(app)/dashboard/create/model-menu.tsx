"use client";

import { Check, Search, Sparkles } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { SubscriptionPlan } from "@/lib/credit-packs";
import { startingCredits, type ModelFamily } from "@/lib/model-rules";
import { planAllows, planLabel } from "@/lib/plan-access";
import { ModelLogo } from "./model-logo";
import { modelPhoto } from "./model-photos";
import s from "./model-menu.module.css";

// Menu des modèles, comme celui de la référence : recherche, modèles en
// vedette, puis tous les modèles groupés par éditeur. Chaque ligne montre
// les qualités et durées proposées et le prix d'appel.


function facts(f: ModelFamily) {
  const out: string[] = [];
  const res = new Set<string>();
  let min = Infinity;
  let max = 0;
  for (const v of f.variants) {
    for (const field of v.fields) {
      if (field.key === "resolution" && field.kind === "enum")
        field.options.forEach((o) => res.add(o));
      if (field.key === "duration") {
        const values =
          field.kind === "enum"
            ? field.options.map(Number)
            : field.kind === "int"
              ? [field.min, field.max]
              : [];
        for (const n of values) {
          if (!Number.isFinite(n)) continue;
          min = Math.min(min, n);
          max = Math.max(max, n);
        }
      }
    }
  }
  const list = [...res];
  if (list.length)
    out.push(
      list.length > 2
        ? `${list[0]}–${list[list.length - 1]}`
        : list.join(" · "),
    );
  if (max > 0) out.push(min === max ? `${max} s` : `${min}–${max} s`);
  return out;
}

export function ModelMenu({
  families,
  current,
  anchor,
  placement,
  onPick,
  onClose,
  plan = null,
}: {
  families: ModelFamily[];
  current: string;
  anchor: RefObject<HTMLElement | null>;
  placement: "side" | "up";
  onPick: (f: ModelFamily) => void;
  onClose: () => void;
  // Abonnement du compte : les familles trop chères pour lui sont marquées
  // (voir plan-access.ts) ; null sans abonnement.
  plan?: SubscriptionPlan | null;
}) {
  const { t } = useI18n();
  const c = t.create;
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });

  // Le menu est posé sur la page (et non dans le panneau, qui défile et
  // le rognerait), à côté de ce qui l'a ouvert : à droite s'il y a la
  // place, sinon dessous ; au-dessus pour la zone de saisie du bas.
  useLayoutEffect(() => {
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 16;
      const width = Math.min(416, vw - 2 * margin);
      const left = Math.min(Math.max(margin, r.left), vw - margin - width);
      if (placement === "side" && r.right + 20 + width <= vw - margin) {
        const top = Math.max(margin, Math.min(r.top, vh - margin - 360));
        setPos({
          left: r.right + 20,
          top,
          maxHeight: Math.min(544, vh - top - margin),
        });
      } else if (placement === "up") {
        setPos({
          left,
          bottom: vh - r.top + 8,
          maxHeight: Math.min(544, r.top - 8 - margin),
        });
      } else {
        const top = r.bottom + 8;
        setPos({
          left,
          top,
          maxHeight: Math.max(240, Math.min(544, vh - top - margin)),
        });
      }
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, placement]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      // Le bouton qui a ouvert le menu le referme lui-même.
      if (target.closest?.('[aria-expanded="true"]')) return;
      if (box.current && !box.current.contains(target)) onClose();
    };
    window.addEventListener("keydown", onKey);
    // Le clic qui ouvre le menu ne doit pas le refermer aussitôt.
    const timer = setTimeout(
      () => window.addEventListener("pointerdown", onDown),
      0,
    );
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const list = families.filter(
    (f) => !q || `${f.name} ${f.maker ?? ""}`.toLowerCase().includes(q),
  );
  const featured = q ? [] : list.filter((f) => f.featured);
  const makers = new Map<string, ModelFamily[]>();
  for (const f of list) {
    const key = f.maker ?? "—";
    makers.set(key, [...(makers.get(key) ?? []), f]);
  }

  const row = (f: ModelFamily) => {
    const photo = modelPhoto(f.family);
    return (
      <button
        key={f.family}
        type="button"
        className={`${f.family === current ? s.rowOn : s.row}${photo ? ` ${s.photo}` : ""}`}
        style={
          photo
            ? ({ "--photo": photo } as CSSProperties)
            : undefined
        }
        onClick={() => onPick(f)}
      >
        <span className={s.mark}>
          <ModelLogo family={f} size={22} />
        </span>
        <span className={s.text}>
          <span className={s.name}>
            {f.name}
            {f.recommended && <span className={s.badge}>{c.recommended}</span>}
            {plan && !planAllows(plan, Math.min(...f.variants.map((v) => startingCredits(v)))) && (
              <span className={s.badgeOff}>
                {fmt(c.planExcluded, { plan: planLabel(plan, t.creditsPage.subscriptions.plans) })}
              </span>
            )}
          </span>
          <span className={s.facts}>
            {facts(f).map((x) => (
              <span key={x} className={s.fact}>
                {x}
              </span>
            ))}
            <span className={s.price}>
              {fmt(c.from, {
                n: Math.min(...f.variants.map((v) => startingCredits(v))),
              })}
            </span>
          </span>
        </span>
        {f.family === current && <Check size={16} className={s.check} />}
      </button>
    );
  };

  return createPortal(
    <div
      ref={box}
      className={s.menu}
      style={pos}
      role="dialog"
      aria-label={c.pickModel}
    >
      <label className={s.search}>
        <Search size={15} />
        <input
          autoFocus
          value={query}
          placeholder={c.search}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className={s.list}>
        {featured.length > 0 && (
          <section>
            <h3 className={s.heading}>
              <Sparkles size={14} />
              {c.featured}
            </h3>
            {featured.map(row)}
          </section>
        )}
        <section>
          <h3 className={s.heading}>{c.allModels}</h3>
          {[...makers].map(([maker, fams]) => (
            <div key={maker} className={s.group}>
              <span className={s.maker}>{maker}</span>
              {fams.map(row)}
            </div>
          ))}
        </section>
      </div>
    </div>,
    document.body,
  );
}
