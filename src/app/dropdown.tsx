"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import d from "./dropdown.module.css";

// Menu déroulant du site, à la place du <select> natif (liste blanche du
// navigateur). Le bouton garde l'apparence voulue par la page (className et
// contenu) ; la liste s'ouvre dans un panneau sombre en verre, sous le bouton
// ou au-dessus s'il manque de place, rendue hors de la page pour ne jamais
// être rognée par un parent qui défile. Avec `name`, un champ caché porte la
// valeur dans les formulaires.

export type DropdownOption = { value: string; label: string };

const GAP = 6;
const MAX_HEIGHT = 320;

export function Dropdown({
  options,
  value: controlled,
  defaultValue,
  onChange,
  name,
  label,
  className,
  children,
}: {
  options: DropdownOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  // Nom de la liste (et infobulle du bouton, qui se lit par son contenu).
  label?: string;
  className?: string;
  // Contenu du bouton, d'après l'option choisie.
  children: (selected: DropdownOption | undefined) => React.ReactNode;
}) {
  const [inner, setInner] = useState(defaultValue ?? options[0]?.value ?? "");
  const value = controlled ?? inner;
  const selected = options.find((o) => o.value === value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const id = useId();

  const place = useCallback(() => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const height = Math.min(MAX_HEIGHT, options.length * 38 + 12);
    const below = window.innerHeight - r.bottom - GAP;
    const up = below < height && r.top > below;
    const width = Math.max(r.width, 180);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    setPos({
      left,
      width,
      maxHeight: Math.min(MAX_HEIGHT, (up ? r.top : below) - GAP - 8),
      ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
    });
  }, [options.length]);

  const show = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    place();
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const pick = (v: string) => {
    if (controlled === undefined) setInner(v);
    if (v !== value) onChange?.(v);
    close();
  };

  // Fermé au clic ailleurs ; suit le bouton quand la page défile.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !list.current?.contains(t)) close(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  // À l'ouverture : focus sur la liste, option choisie en vue.
  useLayoutEffect(() => {
    if (!open || !list.current) return;
    list.current.focus({ preventScroll: true });
    list.current.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
    // Seulement à l'ouverture : la navigation au clavier fait défiler elle-même.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const move = (i: number) => {
    const next = Math.min(options.length - 1, Math.max(0, i));
    setActive(next);
    list.current?.querySelector<HTMLElement>(`[data-i="${next}"]`)?.scrollIntoView({ block: "nearest" });
  };

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") move(active + 1);
    else if (e.key === "ArrowUp") move(active - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(options.length - 1);
    else if (e.key === "Enter" || e.key === " ") {
      if (options[active]) pick(options[active].value);
    } else if (e.key === "Escape") {
      // Ne ferme que le menu, pas la fenêtre qui le contient.
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") return close(false);
    else if (e.key.length === 1) {
      // Saisie au vol : aller à l'option qui commence par les lettres tapées.
      const now = e.timeStamp;
      const text = (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase();
      typed.current = { text, at: now };
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(text));
      if (i >= 0) move(i);
    } else return;
    e.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        title={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show();
          }
        }}
      >
        {children(selected)}
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {open &&
        pos &&
        createPortal(
          <ul
            ref={list}
            id={id}
            role="listbox"
            tabIndex={-1}
            aria-label={label}
            aria-activedescendant={`${id}-${active}`}
            className={d.menu}
            style={pos}
            onKeyDown={onListKey}
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-${i}`}
                data-i={i}
                role="option"
                aria-selected={o.value === value}
                className={`${d.item} ${i === active ? d.active : ""}`}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => pick(o.value)}
              >
                <span>{o.label}</span>
                {o.value === value && <Check className={d.check} aria-hidden />}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
