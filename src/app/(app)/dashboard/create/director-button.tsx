"use client";

import { Loader2, Wand2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { DIRECTOR_CREDITS, DIRECTOR_IDEA_MAX, directorsFor, type DirectorId } from "@/lib/director-rules";
import type { CatalogModel, ModelParams } from "@/lib/model-rules";
import { directPrompt } from "./director-actions";
import s from "./director.module.css";
import type { Upload } from "./use-creation";

const NAMES: Record<DirectorId, string> = {
  happydirector: "Happydirector",
  shotcaller: "Shotcaller",
  magicut: "Magicut",
  castkit: "Castkit",
  scenecraft: "Scenecraft",
};

// « Écrire le prompt pour moi » : quelques phrases, et le directeur du
// modèle (méthode de Joey) écrit la consigne complète dans le champ.
// Caché pour les modèles qui n'ont pas de directeur.
export function DirectorButton({
  model,
  params,
  media,
  onPrompt,
  placement = "below",
}: {
  model: CatalogModel;
  params: ModelParams;
  media: Record<string, Upload[]>;
  onPrompt: (prompt: string) => void;
  placement?: "below" | "above";
}) {
  const { t } = useI18n();
  const d = t.create.director;
  const router = useRouter();
  const directors = directorsFor(model);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<DirectorId | null>(null);
  const [idea, setIdea] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!directors.length) return null;
  const director = choice && directors.includes(choice) ? choice : directors[0];

  function toggle() {
    setError(null);
    // Ce qui est déjà écrit sert de point de départ, s'il est court.
    if (!open && !idea && params.prompt && params.prompt.length <= 600) setIdea(params.prompt);
    setOpen((o) => !o);
  }

  function write() {
    setError(null);
    start(async () => {
      const res = await directPrompt({
        model: model.id,
        director,
        idea,
        params,
        media: Object.fromEntries(Object.entries(media).map(([k, files]) => [k, files.map((f) => f.path)])),
      }).catch(() => ({ ok: false as const, error: "failed" as const, need: undefined }));
      if (!res.ok) {
        setError(res.error === "credits" ? fmt(d.errors.credits, { n: res.need ?? DIRECTOR_CREDITS }) : d.errors[res.error]);
        return;
      }
      onPrompt(res.prompt);
      setOpen(false);
      router.refresh(); // crédits à jour dans l'en-tête
    });
  }

  const panel = open && (
    <div className={s.panel}>
      <div className={s.head}>
        <span className={s.title}>{d.title}</span>
        <button type="button" className={s.close} aria-label={d.close} onClick={() => setOpen(false)}>
          <X size={14} />
        </button>
      </div>
      {directors.length > 1 && (
        <div className={s.kinds} role="radiogroup">
          {directors.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={id === director}
              className={id === director ? s.kindOn : s.kind}
              onClick={() => setChoice(id)}
            >
              {d.kinds[id as "castkit" | "scenecraft"] ?? NAMES[id]}
            </button>
          ))}
        </div>
      )}
      <textarea
        className={s.idea}
        value={idea}
        maxLength={DIRECTOR_IDEA_MAX}
        placeholder={d.placeholders[director]}
        onChange={(e) => setIdea(e.target.value)}
      />
      <p className={s.note}>{fmt(d.note, { name: NAMES[director] })}</p>
      {error && <p className={s.error}>{error}</p>}
      <button
        type="button"
        className={`btn btn-secondary ${s.go}`}
        disabled={pending || idea.trim().length < 3}
        onClick={write}
      >
        {pending ? <Loader2 size={15} className={s.spin} /> : <Wand2 size={15} />}
        {pending ? d.writing : fmt(d.write, { n: DIRECTOR_CREDITS })}
      </button>
    </div>
  );

  return (
    <div className={placement === "above" ? s.wrapAbove : s.wrap}>
      <button type="button" className={s.open} aria-expanded={open} onClick={toggle}>
        <Wand2 size={14} />
        {d.open}
      </button>
      {panel}
    </div>
  );
}
