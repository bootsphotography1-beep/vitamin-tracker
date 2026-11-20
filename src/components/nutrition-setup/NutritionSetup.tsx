import { useLayoutEffect, useRef, useState } from "react";
import { todayKey } from "../../lib/dates";
import { NUTRITION_ESTIMATE_NOTICE } from "../../lib/nutritionTargets";
import { useNutritionProfile, type NutritionProfileDraft } from "../reference/useNutritionProfile";
import { AppleHealthPanel } from "./AppleHealthPanel";
import { NutritionProfileForm } from "./NutritionProfileForm";
import { transitionOnboarding } from "../firstmeal/transitionOnboarding";
import "../../styles/mike-nutrition-setup.css";

export type NutritionSetupStep = "profile" | "health";

export interface NutritionSetupProps {
  /** The setup is done: return to the welcome screen. */
  onFinish: () => void;
  /** Open straight on a step (the wearable step can be opened on its own). */
  initialStep?: NutritionSetupStep;
}

/**
 * The nutrition setup (design: Nutrition setup · activity and measures, and
 * Apple Health · optional).
 *
 * The flow is: the profile → the optional wearable → back to the welcome
 * screen. Nothing is required:
 *
 *   - Continue saves the valid fields that were entered and opens the
 *     wearable step;
 *   - Skip for now skips the profile and STILL offers the wearable;
 *   - Back is always available, and "Not now" is always available on the
 *     wearable step.
 *
 * The profile is stored through the shared, local profile hook
 * (`useNutritionProfile`), so the onboarding and the settings screen in You
 * read and write ONE profile.
 */
export function NutritionSetup({ onFinish, initialStep = "profile" }: NutritionSetupProps) {
  const { profile, update } = useNutritionProfile();
  const [step, setStep] = useState<NutritionSetupStep>(initialStep);
  const [error, setError] = useState<string | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const button = backButton.current;
    const overlay = button?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    button?.focus({ preventScroll: true });
  }, [step]);

  const saveProfile = (draft: NutritionProfileDraft) => {
    const message = update(draft);
    if (message) {
      setError(message);
      return;
    }
    transitionOnboarding("forward", () => {
      setError(null);
      setStep("health");
    }, "setup");
  };

  return (
    <div className="ns-flow" data-testid="nutrition-setup" data-step={step}>
      <div className="ns-top">
        <button
          ref={backButton}
          type="button"
          className="fm-back"
          data-testid="ns-back"
          onClick={() => {
            if (step === "profile") {
              onFinish();
              return;
            }
            transitionOnboarding("back", () => {
              setError(null);
              setStep("profile");
            }, "setup");
          }}
        >
          Back
        </button>
        <p className="ns-wordmark">mike</p>
        <p className="ns-header-label">Nutrition setup</p>
      </div>

      <div className="ns-step-content" data-direction={step === "health" ? "forward" : "back"} data-enter key={step}>
        {step === "profile" ? (
          <>
            <h1 className="ns-title">Make it yours</h1>
            <p className="ns-body">
              Use your details to see suggested calories and macros, plus adult vitamin and mineral references.
            </p>

            <NutritionProfileForm
              profile={profile}
              onSubmit={saveProfile}
              submitLabel="Continue"
              error={error}
              note={
                <>
                  <p className="ns-note">Optional · Your profile stays on this device.</p>
                  <p className="ns-disclaimer">{NUTRITION_ESTIMATE_NOTICE}</p>
                </>
              }
              secondary={
                <button
                  type="button"
                  className="mike-button mike-button-full mike-button-quiet"
                  data-testid="ns-skip-for-now"
                  onClick={() => {
                      transitionOnboarding("forward", () => {
                        setError(null);
                        setStep("health");
                      }, "setup");
                  }}
                >
                  Skip for now
                </button>
              }
            />
          </>
        ) : (
          <AppleHealthPanel date={todayKey()} onContinue={onFinish} />
        )}
      </div>
    </div>
  );
}
