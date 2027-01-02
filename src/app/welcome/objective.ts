import { fmt, type Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries/fr";
import { asksAudience, type OnboardingAnswers } from "@/lib/onboarding";

// L'objectif du créateur en une ligne, tiré de ses réponses.
export function objectiveLine(
  W: Dictionary["welcome"],
  locale: Locale,
  { goal, platforms, target }: Pick<OnboardingAnswers, "goal" | "platforms" | "target">,
) {
  if (!asksAudience(goal) || !target) return W.plan.goals[goal];
  const named = platforms.filter((p) => p !== "other").map((p) => W.platforms.options[p]);
  return fmt(named.length ? W.plan.targetOn : W.plan.target, {
    target: W.target.options[target],
    platforms: new Intl.ListFormat(locale, { type: "conjunction" }).format(named),
  });
}
