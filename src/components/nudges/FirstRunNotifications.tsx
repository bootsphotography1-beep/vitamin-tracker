import { useRef, useState } from "react";
import type { FirstMealResult } from "../../lib/firstMeal";
import { isNativeNotificationsAvailable } from "../../lib/nativeNotifications";
import { nudgeCopy } from "../../lib/nutrientNudges";
import { useAppState } from "../../state/AppStateContext";
import { useNutrientNudges } from "../../state/NutrientNudgeContext";
import { MealNutrientRing } from "../firstmeal/MealNutrientRing";
import { mealCoverage } from "../firstmeal/mealCoverage";
import { OnboardingBackButton } from "../onboarding/OnboardingIdentity";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { NudgePreview } from "./NudgeParts";

interface Props {
  result: FirstMealResult;
  onBack: () => void;
  onDone: () => void;
}

/** A sample note illustrates the feature. Only the ring uses the saved meal. */
export function FirstRunNotifications({ result, onBack, onDone }: Props) {
  const nudges = useNutrientNudges();
  const { state } = useAppState();
  const { profile } = useNutritionProfile();
  const native = isNativeNotificationsAvailable();
  const sample = nudgeCopy("single", ["fiber"], state.preferences, nudges.settings.showNutrientNames);
  const coverage = mealCoverage(result.totals, profile);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);

  async function answer(enable: boolean) {
    if (pending.current) return;
    pending.current = true;
    if (enable) {
      setBusy(true);
      // Ask on the original tap, before any animation or asynchronous work.
      const access = await nudges.turnOn();
      if (access === "unsupported") {
        pending.current = false;
        setBusy(false);
        setFailed(true);
        return;
      }
      // Denying or dismissing the system prompt leaves nudges off and
      // continues without a second prompt or an excursion into Settings.
    }
    nudges.recordOnboardingOffer();
    onDone();
  }

  return (
    <div className="fm-inner fm-alerts" data-testid="fm-notifications">
      <div className="fm-top" data-onb-header>
        <OnboardingBackButton disabled={busy} onClick={onBack} />
        <OnboardingProgress chapter={4} fill={.25} />
      </div>
      <h1 className="fm-title" tabIndex={-1}>Get a heads-up</h1>
      <p className="fm-alerts-copy">If a nutrient runs low for a few days, Mike can let you know and suggest foods to help.</p>
      <div className="fm-alerts-example">
        <MealNutrientRing shared size={144} percents={coverage.percents} animate={false}
          label={`Your meal lit ${coverage.lit} of 28 nutrients`}>
          <svg className="fm-alerts-bell" viewBox="0 0 76 76" aria-hidden="true">
            <circle cx="38" cy="38" r="38" fill="var(--fam-sun-soft)" />
            <g fill="var(--fam-sun)">
              <circle cx="38" cy="54" r="5" />
              <path d="M34 20a4 4 0 0 1 8 0v1a15 15 0 0 1 11 15c0 8 6 10 6 14a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3c0-4 6-6 6-14a15 15 0 0 1 11-15Z" />
            </g>
          </svg>
        </MealNutrientRing>
        <div className="nn v7"><NudgePreview {...sample} time="Example" /></div>
      </div>
      <div className="fm-actions">
        {failed ? <p className="fm-error" role="alert">Mike couldn’t request access. Try again or continue without alerts.</p> : (
          <p className="fm-alerts-note">{native ? "Change timing and Lock Screen details in More › Notifications." : "Alerts work while Mike is open in your browser. Change them in More › Notifications."}</p>
        )}
        <button type="button" className="mike-button mike-button-full" data-onb-cta
          data-testid="fm-notifications-enable" disabled={busy} aria-busy={busy} onClick={() => void answer(true)}>
          {busy ? "Enabling…" : failed ? "Try again" : "Enable notifications"}
        </button>
        <button type="button" className="text-link" data-testid="fm-notifications-skip"
          disabled={busy} onClick={() => void answer(false)}>Not now</button>
      </div>
    </div>
  );
}
