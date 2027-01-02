"use client";

import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import F from "@/app/welcome/funnel.module.css";
import { Option } from "@/app/welcome/option";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import {
  asksAudience,
  GOALS,
  PACE_VIDEOS,
  PACES,
  PLATFORMS,
  TARGETS,
  type Goal,
  type OnboardingAnswers,
  type Platform,
  type Target,
} from "@/lib/onboarding";

type Step = "goal" | "platforms" | "target" | "pace";

// Questions posées pendant que l'aperçu gratuit se fabrique, à la place du
// tunnel d'accueil : ses réponses relient ensuite l'offre à son projet. Le
// rendu n'attend pas ; il les remplace dès qu'il est prêt.
export function TrialQuestions({ onDone }: { onDone: (answers: OnboardingAnswers | null) => void }) {
  const { t } = useI18n();
  const W = t.welcome;
  const [index, setIndex] = useState(0);
  const [goal, setGoal] = useState<Goal>();
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [target, setTarget] = useState<Target>();

  // Un nombre d'abonnés à viser n'a de sens que pour qui cherche une audience.
  const steps: Step[] =
    !goal || asksAudience(goal) ? ["goal", "platforms", "target", "pace"] : ["goal", "platforms", "pace"];
  const step = steps[index];
  const next = () => setIndex((i) => i + 1);

  return (
    <div>
      <div className="flex items-center gap-3">
        {index > 0 && (
          <button type="button" onClick={() => setIndex((i) => i - 1)} className={F.round}>
            <ChevronLeft />
            <span className="sr-only">{W.back}</span>
          </button>
        )}
        <span className={F.count}>
          {index + 1} <i>/ {steps.length}</i>
        </span>
        <span className={F.track}>
          <span style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
        </span>
      </div>

      <div key={step} className="animate-fade-up">
        <h3 className="font-headline mt-4 text-2xl leading-tight">{W[step].question}</h3>
        {step === "platforms" && <p className="mt-1 text-sm text-white/70">{W.platforms.hint}</p>}
        <div className={F.options} style={{ marginTop: "1rem" }}>
          {step === "goal" &&
            GOALS.map((g) => (
              <Option
                key={g}
                label={W.goal.options[g].label}
                selected={goal === g}
                onClick={() => {
                  setGoal(g);
                  next();
                }}
              />
            ))}
          {step === "platforms" && (
            <>
              {PLATFORMS.map((p) => (
                <Option
                  key={p}
                  label={W.platforms.options[p]}
                  selected={platforms.includes(p)}
                  onClick={() =>
                    setPlatforms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))
                  }
                />
              ))}
              <button
                type="button"
                disabled={platforms.length === 0}
                onClick={next}
                className="btn btn-accent mt-2 w-full py-3"
              >
                {W.continue}
              </button>
            </>
          )}
          {step === "target" &&
            TARGETS.map((g) => (
              <Option
                key={g}
                label={W.target.options[g]}
                selected={target === g}
                onClick={() => {
                  setTarget(g);
                  next();
                }}
              />
            ))}
          {step === "pace" &&
            PACES.map((p) => (
              <Option
                key={p}
                label={W.pace.options[p]}
                hint={fmt(W.pace.perMonth, { n: PACE_VIDEOS[p] })}
                selected={false}
                onClick={() =>
                  goal &&
                  onDone({ goal, platforms, target: asksAudience(goal) ? target : undefined, pace: p })
                }
              />
            ))}
        </div>
      </div>

      <button type="button" onClick={() => onDone(null)} className={F.skip}>
        {t.trial.askSkip}
      </button>
    </div>
  );
}
