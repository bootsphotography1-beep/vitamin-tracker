import { useT } from "../../i18n";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";

export function MealStepProgress({ step, total, label }: { step: number; total: number; label: string }) {
  const t = useT();
  return (
    <OnboardingProgress chapter={2} fill={step / total} ariaLabel={t("First meal progress")}
      ariaMax={total} ariaNow={step} ariaText={t("Step {step} of {total}: {label}", { step, total, label })} />
  );
}
