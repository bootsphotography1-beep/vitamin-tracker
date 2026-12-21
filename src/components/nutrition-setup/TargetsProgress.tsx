import { useT } from "../../i18n";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";

export interface TargetsProgressProps {
  /** The step the person is on (1-based). */
  step: number;
  /** How many steps there are in this chapter. */
  total: number;
}

/**
 * The setup questions are chapter 3 ("Your day") of the one onboarding progress bar. The family colours stay inside the
 * targets content; they are no longer progress. Screen readers still hear "N of total".
 */
export function TargetsProgress({ step, total }: TargetsProgressProps) {
  const t = useT();
  return (
    <OnboardingProgress
      chapter={3}
      fill={total > 0 ? step / total : 0}
      className="tv3-progress"
      ariaNow={step}
      ariaMax={total}
      ariaText={t("{step} of {total}", { step, total })}
      testId="ns-progress"
      srText={t("{step} of {total}", { step, total })}
    />
  );
}
