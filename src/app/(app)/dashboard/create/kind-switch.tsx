"use client";

import { ImageIcon, Video } from "lucide-react";
import { useI18n } from "@/i18n/provider";
import s from "./kind-switch.module.css";
import type { CreationKind } from "./use-creation";

// Bascule Image / Vidéo dans la zone de saisie : la même barre passe sur les
// modèles image ou vidéo, sans changer de page. « stack » : deux cases l'une
// sur l'autre à gauche de la barre ; « row » : côte à côte, en tête du
// panneau de la page Vidéo.
export function KindSwitch({
  current,
  layout,
  onPick,
}: {
  current: CreationKind;
  layout: "stack" | "row";
  onPick: (kind: CreationKind) => void;
}) {
  const { t } = useI18n();
  const items = [
    { kind: "image" as const, label: t.shell.nav.image, Icon: ImageIcon },
    { kind: "video" as const, label: t.shell.nav.video, Icon: Video },
  ];
  return (
    <div className={layout === "stack" ? s.stack : s.row} data-kind-switch role="group" aria-label={`${t.shell.nav.image} / ${t.shell.nav.video}`}>
      {items.map(({ kind, label, Icon }) => (
        <button
          key={kind}
          type="button"
          className={kind === current ? s.on : s.item}
          aria-pressed={kind === current}
          onClick={() => onPick(kind)}
        >
          <Icon size={layout === "stack" ? 20 : 16} strokeWidth={1.75} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
