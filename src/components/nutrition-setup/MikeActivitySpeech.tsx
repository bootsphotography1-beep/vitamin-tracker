import { t, useLocale } from "../../i18n";
import { ACTIVITY_OPTIONS, type ActivityLevel } from "../../lib/nutritionTargets";
import { OnboardingBuddyFace } from "../onboarding/OnboardingIdentity";
import type { MikePose } from "../motion/motionModel";

export const ACTIVITY_SPEECH: Record<ActivityLevel, { pose: MikePose; text: string }> = {
  sedentary: {
    pose: "chill",
    get text() { return t("Mostly sitting through the day — like a desk job with everyday errands and little structured exercise."); },
  },
  light: {
    pose: "walk",
    get text() { return t("On your feet part of the day, regular walks, or light workouts about 1–3 days a week."); },
  },
  moderate: {
    pose: "smile",
    get text() { return t("Steady movement most days or moderate workouts like jogging, cycling, or lifting 3–5 days a week."); },
  },
  "very-active": {
    pose: "thumbs-up",
    get text() { return t("A physically demanding job or hard training 6–7 days a week with high daily energy burn."); },
  },
};

/** Mike stays quiet until the user taps an activity level, then speaks in a
 *  compact speech bubble explaining what that level means in plain English. */
export function MikeActivitySpeech({
  activity,
  reactionKey,
}: {
  activity: ActivityLevel | null;
  reactionKey: number;
}) {
  useLocale();
  if (!activity) return null;
  const info = ACTIVITY_SPEECH[activity];
  const label = ACTIVITY_OPTIONS.find((o) => o.id === activity)?.label ?? "";
  return (
    <div
      key={`${activity}-${reactionKey}`}
      className="ns-mike-speech"
      data-testid="ns-activity-speech"
      data-activity={activity}
      role="status"
      aria-live="polite"
    >
      <div className="ns-mike-speech-avatar" aria-hidden="true">
        <OnboardingBuddyFace size={48} />
      </div>
      <div className="ns-mike-bubble">
        <p className="ns-mike-bubble-title">{t(label)}</p>
        <p className="ns-mike-bubble-text">{info.text}</p>
      </div>
    </div>
  );
}
