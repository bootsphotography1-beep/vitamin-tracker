import { useLayoutEffect, useRef, useState } from "react";
import { todayKey } from "../../lib/dates";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile, type NutritionProfileDraft } from "../reference/useNutritionProfile";
import { MikeWordmark } from "../motion/MikeWordmark";
import { MikeMascot } from "../motion/MikeMascot";
import { FieldIcon } from "../ui/FieldIcon";
import { AppleHealthPanel } from "./AppleHealthPanel";
import { NutritionProfileForm } from "./NutritionProfileForm";
import { transitionOnboarding } from "../firstmeal/transitionOnboarding";
import "../../styles/mike-nutrition-setup.css";

export type NutritionSetupStep = "profile" | "exclusions" | "health";

export interface NutritionSetupProps {
  /** The setup is done: proceed to the next onboarding step (or back to welcome). */
  onFinish: (profileSaved: boolean) => void;
  /** Back from the very first setup step (returns to Welcome without advancing). */
  onBack?: () => void;
  /** Open straight on a step (the wearable step can be opened on its own). */
  initialStep?: NutritionSetupStep;
}

const DIET_OPTIONS: { id: DietPattern; label: string }[] = [
  { id: "none", label: "No preference" },
  { id: "vegetarian", label: "Vegetarian" },
  { id: "vegan", label: "Vegan" },
];

const EXCLUSION_OPTIONS: { id: ExclusionTag; label: string }[] = [
  { id: "dairy", label: "Dairy" },
  { id: "eggs", label: "Eggs" },
  { id: "fish", label: "Fish" },
  { id: "peanuts", label: "Peanuts" },
  { id: "treeNuts", label: "Tree nuts" },
  { id: "gluten", label: "Gluten" },
];

/**
 * The onboarding setup: Make it yours → Foods to leave out → Apple Health
 * (only when the device can offer it) → back to the walkthrough.
 *
 * Every step writes immediately: the profile through `useNutritionProfile`,
 * the eating pattern and exclusions through `setPreferences`, both into the
 * same `bloom:v1` payload. Nothing here blocks logging food.
 */
export function NutritionSetup({ onFinish, onBack, initialStep = "profile" }: NutritionSetupProps) {
  const { state, dispatch } = useAppState();
  const { profile, update } = useNutritionProfile();
  const [step, setStep] = useState<NutritionSetupStep>(initialStep);
  const [error, setError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const backButton = useRef<HTMLButtonElement>(null);
  const profileHeading = useRef<HTMLHeadingElement>(null);
  const exclusionsHeading = useRef<HTMLHeadingElement>(null);
  const dietButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const finish = () => onFinish(profileSaved);

  useLayoutEffect(() => {
    const button = backButton.current;
    const overlay = button?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    const heading = step === "profile" ? profileHeading.current : step === "exclusions" ? exclusionsHeading.current : null;
    (heading ?? button)?.focus({ preventScroll: true });
  }, [step]);

  const saveProfile = (draft: NutritionProfileDraft) => {
    const message = update(draft);
    if (message) {
      setError(message);
      return;
    }
    transitionOnboarding("forward", () => {
      setError(null);
      setProfileSaved(true);
      setStep("exclusions");
    }, "setup");
  };

  /** Keep first-run onboarding streamlined: save eating pattern & exclusions
   *  directly into bloom:v1 and continue straight to logging the first meal.
   *  Apple Health remains available anytime in You -> Apple Health. */
  const advanceFromExclusions = (clearExclusions = false) => {
    if (advancing) return;
    setAdvancing(true);
    dispatch({
      type: "setPreferences",
      preferences: clearExclusions
        ? { ...state.preferences, exclusions: [] }
        : { ...state.preferences },
    });
    setAdvancing(false);
    transitionOnboarding("forward", () => finish(), "setup");
  };

  const chooseDiet = (diet: DietPattern) => {
    dispatch({ type: "setPreferences", preferences: { ...state.preferences, diet } });
  };

  const toggleExclusion = (id: ExclusionTag) => {
    const current = state.preferences.exclusions;
    const exclusions = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    dispatch({ type: "setPreferences", preferences: { ...state.preferences, exclusions } });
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
              if (onBack) onBack();
              else finish();
              return;
            }
            transitionOnboarding("back", () => {
              setError(null);
              setStep(step === "health" ? "exclusions" : "profile");
            }, "setup");
          }}
        >
          Back
        </button>
        <MikeWordmark className="ns-wordmark" size={26} />
        <p className="ns-header-label">Setup</p>
      </div>

      <div className="ns-step-content" data-direction={step === "profile" ? "back" : "forward"} data-enter key={step}>
        {step === "profile" ? (
          <>
            <div className="fm-step-intro">
              <div>
                <h1 ref={profileHeading} className="ns-title" tabIndex={-1}>Make it yours</h1>
                <p className="ns-body">Get daily targets based on your profile.</p>
              </div>
              <div className="fm-step-mascot" aria-hidden="true">
                <MikeMascot size={66} variant="stage" pose="smile" attentive />
              </div>
            </div>

            <NutritionProfileForm
              profile={profile}
              onSubmit={saveProfile}
              submitLabel="Continue"
              error={error}
              secondary={
                <button
                  type="button"
                  className="mike-button mike-button-full mike-button-quiet"
                  data-testid="ns-skip-for-now"
                  onClick={() => {
                    setError(null);
                    transitionOnboarding("forward", () => setStep("exclusions"), "setup");
                  }}
                >
                  Skip for now
                </button>
              }
            />
          </>
        ) : step === "exclusions" ? (
          <>
            <div className="fm-step-intro">
              <div>
                <h1 ref={exclusionsHeading} className="ns-title" tabIndex={-1}>Foods to leave out</h1>
                <p className="ns-body">Tailor food suggestions to what you eat.</p>
              </div>
            </div>

            <section className="ns-pref-group fm-reveal" aria-labelledby="ns-diet-label">
              <h2 id="ns-diet-label" className="ns-group-title">Eating pattern</h2>
              <div role="radiogroup" aria-labelledby="ns-diet-label" className="ns-diet-row">
                {DIET_OPTIONS.map((option, index) => {
                  const selected = state.preferences.diet === option.id;
                  return (
                    <button
                      key={option.id}
                      ref={(element) => { dietButtons.current[index] = element; }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      className={`ns-diet-option${selected ? " is-selected" : ""}`}
                      onClick={() => chooseDiet(option.id)}
                      onKeyDown={(event) => {
                        const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
                        const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
                        if (!forward && !back) return;
                        event.preventDefault();
                        const next = (index + (forward ? 1 : -1) + DIET_OPTIONS.length) % DIET_OPTIONS.length;
                        chooseDiet(DIET_OPTIONS[next].id);
                        dietButtons.current[next]?.focus();
                      }}
                    >
                      {selected ? <span className="ns-choice-check" aria-hidden="true"><FieldIcon name="check" size={14} /></span> : null}
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="ns-pref-group fm-reveal fm-reveal-next" aria-labelledby="ns-exclusions-label">
              <h2 id="ns-exclusions-label" className="ns-group-title">Allergens &amp; exclusions</h2>
              <div className="chip-row chip-row-wrap ns-exclusions" aria-labelledby="ns-exclusions-label">
                {EXCLUSION_OPTIONS.map((option) => {
                  const selected = state.preferences.exclusions.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={`chip${selected ? " chip-selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => toggleExclusion(option.id)}
                    >
                      {selected ? <span className="ns-choice-check" aria-hidden="true"><FieldIcon name="check" size={14} /></span> : null}
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <div className="ns-actions">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="ns-exclusions-continue"
                disabled={advancing}
                onClick={() => void advanceFromExclusions()}
              >
                {advancing ? "Checking…" : "Continue"}
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-exclusions-none"
                disabled={advancing}
                onClick={() => void advanceFromExclusions(true)}
              >
                No exclusions
              </button>
            </div>
          </>
        ) : (
          <AppleHealthPanel date={todayKey()} onContinue={finish} />
        )}
      </div>
    </div>
  );
}
