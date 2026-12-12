"use client";

import { ImageIcon, Video } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/provider";
import s from "./kind-switch.module.css";

// Bascule Image / Vidéo dans la zone de saisie, pour passer d'une création à
// l'autre sans repasser par le menu. « stack » : deux cases l'une sur l'autre,
// à gauche de la barre de la page Image ; « row » : côte à côte, en tête du
// panneau de la page Vidéo.
// videoHref : la case Vidéo garde la page vidéo où l'on est (Cinema Studio).
export function KindSwitch({
  current,
  layout,
  videoHref = "/dashboard/video",
}: {
  current: "image" | "video";
  layout: "stack" | "row";
  videoHref?: string;
}) {
  const { t } = useI18n();
  const items = [
    { kind: "image" as const, href: "/dashboard/image", label: t.shell.nav.image, Icon: ImageIcon },
    { kind: "video" as const, href: videoHref, label: t.shell.nav.video, Icon: Video },
  ];
  return (
    <nav className={layout === "stack" ? s.stack : s.row} aria-label={`${t.shell.nav.image} / ${t.shell.nav.video}`}>
      {items.map(({ kind, href, label, Icon }) => (
        <Link
          key={kind}
          href={href}
          className={kind === current ? s.on : s.item}
          aria-current={kind === current ? "page" : undefined}
        >
          <Icon size={layout === "stack" ? 20 : 16} strokeWidth={1.75} />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
