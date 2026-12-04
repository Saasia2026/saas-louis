"use client";

import { Check, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { startingCredits, type ModelFamily } from "@/lib/model-rules";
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
      if (field.key === "resolution" && field.kind === "enum") field.options.forEach((o) => res.add(o));
      if (field.key === "duration") {
        const values =
          field.kind === "enum" ? field.options.map(Number) : field.kind === "int" ? [field.min, field.max] : [];
        for (const n of values) {
          if (!Number.isFinite(n)) continue;
          min = Math.min(min, n);
          max = Math.max(max, n);
        }
      }
    }
  }
  const list = [...res];
  if (list.length) out.push(list.length > 2 ? `${list[0]}–${list[list.length - 1]}` : list.join(" · "));
  if (max > 0) out.push(min === max ? `${max} s` : `${min}–${max} s`);
  return out;
}

export function ModelMenu({
  families,
  current,
  className,
  onPick,
  onClose,
}: {
  families: ModelFamily[];
  current: string;
  className?: string;
  onPick: (f: ModelFamily) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const c = t.create;
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);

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
    const timer = setTimeout(() => window.addEventListener("pointerdown", onDown), 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const list = families.filter((f) => !q || `${f.name} ${f.maker ?? ""}`.toLowerCase().includes(q));
  const featured = q ? [] : list.filter((f) => f.featured);
  const makers = new Map<string, ModelFamily[]>();
  for (const f of list) {
    const key = f.maker ?? "—";
    makers.set(key, [...(makers.get(key) ?? []), f]);
  }

  const row = (f: ModelFamily) => (
    <button
      key={f.family}
      type="button"
      className={f.family === current ? s.rowOn : s.row}
      onClick={() => onPick(f)}
    >
      <span className={s.mark}>{(f.maker ?? f.name)[0]}</span>
      <span className={s.text}>
        <span className={s.name}>{f.name}</span>
        <span className={s.facts}>
          {facts(f).map((x) => (
            <span key={x} className={s.fact}>
              {x}
            </span>
          ))}
          <span className={s.price}>{fmt(c.from, { n: Math.min(...f.variants.map((v) => startingCredits(v))) })}</span>
        </span>
      </span>
      {f.family === current && <Check size={16} className={s.check} />}
    </button>
  );

  return (
    <div ref={box} className={`${s.menu} ${className ?? ""}`} role="dialog" aria-label={c.pickModel}>
      <label className={s.search}>
        <Search size={15} />
        <input autoFocus value={query} placeholder={c.search} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className={s.list}>
        {featured.length > 0 && (
          <section>
            <h3 className={s.heading}>{c.featured}</h3>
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
    </div>
  );
}
