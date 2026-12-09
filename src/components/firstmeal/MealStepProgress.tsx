/** The first run's meal progress: the original name step's short centred
 *  hairline, sitting in the step's own top row instead of a full-width bar
 *  with a "Meal step" label above the page. */
export function MealStepProgress({ step, total, label }: { step: number; total: number; label: string }) {
  return (
    <div
      className="fm2-progress fm-step-progress"
      role="progressbar"
      aria-label="First meal progress"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={step}
      aria-valuetext={`Step ${step} of ${total}: ${label}`}
    >
      <span style={{
        background: "var(--fm-meal-color, var(--fam-sun))",
        transform: `scaleX(${step / total})`,
      }} />
    </div>
  );
}
