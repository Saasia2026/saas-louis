"use client";

import { Ban, Check, ChevronDown, Palette } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { StudioStyle } from "./style-picker";
import b from "./studio-bar.module.css";

// Pastilles de réglage de la barre du studio : un libellé court, et au clic
// un menu qui s'ouvre au-dessus (fermé au clic ailleurs ou sur Échap).

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

export function BarMenu({
  icon,
  label,
  title,
  disabled = false,
  children,
}: {
  icon?: React.ReactNode;
  label: React.ReactNode;
  // Titre du menu (et infobulle de la pastille).
  title: string;
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode;
}) {
  const { open, setOpen, ref } = usePopover();
  return (
    <div ref={ref} className={b.menuWrap}>
      <button
        type="button"
        className={b.pill}
        title={title}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {icon}
        {label}
        <ChevronDown className={b.chev} />
      </button>
      {open && (
        <div className={b.menu}>
          <p className={b.menuLabel}>{title}</p>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function BarOption({
  title,
  detail,
  aside,
  selected,
  disabled = false,
  onSelect,
}: {
  title: string;
  detail?: string;
  aside?: string;
  selected: boolean;
  // Réglage hors de l'abonnement du compte : visible, grisé, pas choisissable.
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button type="button" className={b.item} onClick={onSelect} aria-pressed={selected} disabled={disabled}>
      <span>
        <b>{title}</b>
        {detail && <small>{detail}</small>}
      </span>
      {aside && <em className={b.aside}>{aside}</em>}
      {selected && <Check className={b.check} />}
    </button>
  );
}

// Style : une petite palette ; le menu montre les aperçus du catalogue, avec
// « Aucun » en tête. Un style choisi refait toute la vidéo dans ce look.
export function StyleMenu({
  styles,
  value,
  onChange,
  label,
  title,
  noneLabel,
  disabled = false,
}: {
  styles: StudioStyle[];
  value: StudioStyle | null;
  onChange: (style: StudioStyle | null) => void;
  label: string;
  title: string;
  noneLabel: string;
  // Restyle hors de l'abonnement du compte : la pastille reste visible, grisée.
  disabled?: boolean;
}) {
  const { open, setOpen, ref } = usePopover();
  const pick = (style: StudioStyle | null) => {
    onChange(style);
    setOpen(false);
  };
  return (
    <div ref={ref} className={b.menuWrap}>
      <button type="button" className={b.pill} title={title} aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value.previewUrl} alt="" className={b.styleDot} />
        ) : (
          <Palette className={b.accentIcon} />
        )}
        {value ? value.name : label}
        <ChevronDown className={b.chev} />
      </button>
      {open && (
        <div className={`${b.menu} ${b.styleMenu}`}>
          <p className={b.menuLabel}>{title}</p>
          <div className={b.styleGrid}>
            <button type="button" className={b.styleCard} aria-pressed={!value} onClick={() => pick(null)}>
              <span className={b.styleNone}>
                <Ban />
              </span>
              <span className={b.styleName}>{noneLabel}</span>
            </button>
            {styles.map((s) => (
              <button key={s.id} type="button" className={b.styleCard} aria-pressed={value?.id === s.id} onClick={() => pick(s)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.previewUrl} alt="" loading="lazy" />
                <span className={b.styleName}>{s.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
