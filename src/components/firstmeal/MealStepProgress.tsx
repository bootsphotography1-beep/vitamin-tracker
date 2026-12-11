import { OnboardingProgress } from "../onboarding/OnboardingProgress";

export function MealStepProgress({ step, total, label }: { step: number; total: number; label: string }) {
  return (
    <OnboardingProgress chapter={2} fill={step / total} ariaLabel="First meal progress"
      ariaMax={total} ariaNow={step} ariaText={`Step ${step} of ${total}: ${label}`} />
  );
}
