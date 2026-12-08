import { MikeMascot } from "../motion/MikeMascot";
import { MikeWordmark } from "../motion/MikeWordmark";
import { Icon, type IconName } from "../ui/Icon";
import { offersAppleHealthStep, type NutritionSetupStep } from "../nutrition-setup/NutritionSetup";

export interface FirstMealMakeItYoursProps {
  /** Open the setup at this step ("profile" for the full run). */
  onStart: (step: NutritionSetupStep) => void;
  /** Keep the general references and move on. */
  onSkip: () => void;
  /** Apple Health is offered only where it can connect (native iOS, not yet
   *  connected or answered). Defaults to the setup's own check. */
  showHealth?: boolean;
}

interface Row {
  step: NutritionSetupStep;
  icon: IconName;
  title: string;
  detail: string;
}

/** "Make the targets yours" (onboarding v2, Figma 38:483).
 *
 *  After the first meal and the account, the profile questions turn the
 *  general references into the person's own targets. Every question stays
 *  skippable, and skipping all of them keeps the general references. */
export function FirstMealMakeItYours({ onStart, onSkip, showHealth = offersAppleHealthStep() }: FirstMealMakeItYoursProps) {
  const rows: Row[] = [
    { step: "profile", icon: "account", title: "About you", detail: "Age and sex" },
    { step: "height", icon: "weight", title: "Height and weight", detail: "Sets your calorie needs" },
    { step: "goal", icon: "trendUp", title: "Goal", detail: "Lose, maintain or gain" },
    { step: "activity", icon: "rhythm", title: "Activity", detail: "How active a usual day is" },
    ...(showHealth ? [{ step: "health" as NutritionSetupStep, icon: "energy" as IconName, title: "Apple Health", detail: "Optional: workouts and weight" }] : []),
  ];

  return (
    <div className="fm-inner fm-make-it-yours" data-testid="fm-make-it-yours">
      <div className="fm-top">
        <MikeWordmark className="fm-wordmark" size={28} />
        <button type="button" className="fm-top-skip" data-testid="fm-make-it-yours-skip-top" onClick={onSkip}>
          Skip
        </button>
      </div>

      <div className="fm-step-intro">
        <div>
          <p className="fm-preset-note">Saved. Now let’s make the numbers yours.</p>
          <h1 className="fm-title" tabIndex={-1}>Make the targets yours</h1>
        </div>
        <div className="fm-step-mascot" aria-hidden="true">
          <MikeMascot size={62} pose="smile" variant="stage" attentive />
        </div>
      </div>
      <p className="fm-body">
        A few quick answers turn the general references into your own calorie and nutrient targets. About a minute,
        and you can skip any of them.
      </p>

      <div className="fm-card fm-question-list fm-reveal">
        {rows.map((row) => (
          <button
            key={row.step}
            type="button"
            className="fm-question-row"
            data-testid={`fm-make-it-yours-${row.step}`}
            onClick={() => onStart(row.step)}
          >
            <span className="fm-question-icon" aria-hidden="true"><Icon name={row.icon} size={16} /></span>
            <span className="fm-question-text">
              <span className="fm-question-title">{row.title}</span>
              <span className="fm-question-detail">{row.detail}</span>
            </span>
            <Icon name="chevronRight" size={16} />
          </button>
        ))}
      </div>

      <div className="fm-actions">
        <button type="button" className="mike-button mike-button-full" data-testid="fm-make-it-yours-start" onClick={() => onStart("profile")}>
          Make them mine
        </button>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="fm-make-it-yours-skip"
          onClick={onSkip}
        >
          Skip — keep the general references
        </button>
      </div>
    </div>
  );
}
