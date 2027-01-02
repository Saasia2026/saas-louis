import { Check } from "lucide-react";
import F from "./funnel.module.css";

// Une réponse à choisir, dans le tunnel d'accueil et pendant l'aperçu gratuit.
export function Option({
  label,
  hint,
  selected,
  onClick,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`${F.option} ${selected ? F.selected : ""}`}
    >
      <span className="min-w-0">
        <span className={F.optionLabel}>{label}</span>
        {hint && <span className={F.optionHint}>{hint}</span>}
      </span>
      <span className={F.tick}>{selected && <Check />}</span>
    </button>
  );
}
