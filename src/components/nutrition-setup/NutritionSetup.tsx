import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { todayKey } from "../../lib/dates";
import { trackEvent, trackOnboardingStep, type OnboardingStepName } from "../../lib/analytics";
import type { DietPattern, ExclusionTag } from "../../data/foodTypes";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  estimateNutritionTargets,
  validateNutritionProfile,
  type ActivityLevel,
} from "../../lib/nutritionTargets";
import { formatNumber, groupThousands } from "../../lib/format";
import { round } from "../../lib/nutrition";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { MikeWordmark } from "../motion/MikeWordmark";
import { MikeMascot } from "../motion/MikeMascot";
import { FieldIcon } from "../ui/FieldIcon";
import { AppleHealthPanel } from "./AppleHealthPanel";
import { MikeActivitySpeech } from "./MikeActivitySpeech";
import {
  KG_PER_LB,
  cmToFeetInches,
  feetInchesToCm,
  kgToLb,
  lbToKg,
  loadUnitSystem,
  saveUnitSystem,
  type UnitSystem,
} from "./units";
import { transitionOnboarding } from "../firstmeal/transitionOnboarding";
import "../../styles/mike-nutrition-setup.css";

export type NutritionSetupStep = "profile" | "height" | "weight" | "exclusions" | "health";

export interface NutritionSetupProps {
  /** The setup is done: proceed to the next onboarding step (or back to welcome). */
  onFinish: (profileSaved: boolean) => void;
  /** Back from the very first setup step (returns to Welcome without advancing). */
  onBack?: () => void;
  /** Open straight on a step (the wearable step can be opened on its own). */
  initialStep?: NutritionSetupStep;
}

const GENDER_OPTIONS: { id: "" | "female" | "male"; label: string }[] = [
  { id: "female", label: "Female" },
  { id: "male", label: "Male" },
  { id: "", label: "Prefer not to say" },
];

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

const STEP_INDEX: Record<NutritionSetupStep, number> = {
  profile: 1,
  height: 2,
  weight: 3,
  exclusions: 4,
  health: 4,
};

const WEIGHT_LB_BOUNDS = [round(WEIGHT_MIN_KG / KG_PER_LB, 0), round(WEIGHT_MAX_KG / KG_PER_LB, 0)];

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Calm, single-category onboarding setup:
 *   1. About you (Age & Gender)
 *   2. Height (with Imperial ft/in or Metric cm switcher)
 *   3. Weight & Activity (synced to chosen Imperial lb or Metric kg)
 *   4. Foods to leave out
 *
 * Every field and step is optional and skippable. Values persist smoothly into
 * `bloom:v1` through `useNutritionProfile` and `setPreferences`.
 */
export function NutritionSetup({ onFinish, onBack, initialStep = "profile" }: NutritionSetupProps) {
  const { state, dispatch } = useAppState();
  const { profile, update } = useNutritionProfile();
  const [step, setStep] = useState<NutritionSetupStep>(initialStep);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [units, setUnits] = useState<UnitSystem>(() => loadUnitSystem());

  // Local draft across the 3 calm profile micro-steps
  const [age, setAge] = useState<string>(() => (profile.age == null ? "" : String(profile.age)));
  const [sex, setSex] = useState<"" | "female" | "male">(() => profile.sex ?? "");
  const initialFtIn = profile.heightCm != null ? cmToFeetInches(profile.heightCm) : null;
  const [heightFeet, setHeightFeet] = useState<string>(() => (initialFtIn ? String(initialFtIn.feet) : ""));
  const [heightInches, setHeightInches] = useState<string>(() => (initialFtIn ? String(initialFtIn.inches) : ""));
  const [heightCmText, setHeightCmText] = useState<string>(() => (profile.heightCm == null ? "" : String(round(profile.heightCm, 1))));
  const [weightLbText, setWeightLbText] = useState<string>(() => (profile.weightKg == null ? "" : String(kgToLb(profile.weightKg))));
  const [weightKgText, setWeightKgText] = useState<string>(() => (profile.weightKg == null ? "" : String(round(profile.weightKg, 1))));
  const [activity, setActivity] = useState<string>(() => profile.activity ?? "");
  const [spokenActivity, setSpokenActivity] = useState<ActivityLevel | null>(null);
  const [speechKey, setSpeechKey] = useState(0);
  const [showMethod, setShowMethod] = useState(false);

  const [fieldError, setFieldError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [advancing, setAdvancing] = useState(false);

  const backButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const dietButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const finish = () => onFinish(profileSaved);

  useLayoutEffect(() => {
    const button = backButton.current;
    const overlay = button?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    (stepHeading.current ?? button)?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    const mapped: OnboardingStepName = step === "profile" ? "about" : step;
    trackOnboardingStep(mapped, { step_index: STEP_INDEX[step], unit_system: units });
    // Track once per step entry, not on unit toggle inside the step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const goTo = (next: NutritionSetupStep, dir: "forward" | "back") => {
    setFieldError(null);
    setStorageError(null);
    setDirection(dir);
    transitionOnboarding(dir, () => setStep(next), "setup");
  };

  const chooseUnits = (next: UnitSystem) => {
    if (next === units) return;
    trackEvent("onboarding_unit_system_selected", {
      unit_system: next,
      step: step === "profile" ? "about" : step,
    });
    if (next === "metric") {
      const cm = feetInchesToCm(heightFeet, heightInches);
      if (cm != null && Number.isFinite(cm)) setHeightCmText(String(round(cm, 1)));
      const kg = lbToKg(weightLbText);
      if (kg != null && Number.isFinite(kg)) setWeightKgText(String(round(kg, 1)));
    } else {
      const cm = parseOptionalNumber(heightCmText);
      if (cm != null) {
        const fi = cmToFeetInches(cm);
        setHeightFeet(String(fi.feet));
        setHeightInches(String(fi.inches));
      }
      const kg = parseOptionalNumber(weightKgText);
      if (kg != null) setWeightLbText(String(kgToLb(kg)));
    }
    setUnits(next);
    saveUnitSystem(next);
    setFieldError(null);
  };

  const resolvedHeightCm = (): number | undefined => {
    if (units === "imperial") return feetInchesToCm(heightFeet, heightInches);
    return parseOptionalNumber(heightCmText);
  };

  const resolvedWeightKg = (): number | undefined => {
    if (units === "imperial") return lbToKg(weightLbText);
    return parseOptionalNumber(weightKgText);
  };

  const buildDraftProfile = (includeWeight = true): NutritionProfile => {
    const h = resolvedHeightCm();
    const w = includeWeight ? resolvedWeightKg() : undefined;
    const validHeight = h != null && Number.isFinite(h) ? h : undefined;
    const validWeight = w != null && Number.isFinite(w) ? w : undefined;
    return {
      ...profile,
      age: parseOptionalNumber(age),
      sex: sex === "female" || sex === "male" ? sex : undefined,
      heightCm: validHeight,
      weightKg: validWeight,
      activity: includeWeight ? ACTIVITY_OPTIONS.find((o) => o.id === activity)?.id : profile.activity,
    };
  };

  const persistAndGoExclusions = (includeWeight = true) => {
    const nextDraft = buildDraftProfile(includeWeight);
    const hasAnyValue =
      nextDraft.age != null ||
      nextDraft.sex != null ||
      nextDraft.heightCm != null ||
      nextDraft.weightKg != null ||
      nextDraft.activity != null;
    if (hasAnyValue) {
      const message = update(nextDraft);
      if (message) {
        setStorageError(message);
        return;
      }
      setProfileSaved(true);
    }
    trackEvent("onboarding_step_completed", {
      step: "weight",
      skipped: !includeWeight,
      unit_system: units,
      has_weight: nextDraft.weightKg != null,
      activity_level: nextDraft.activity ?? null,
      did_save_profile: hasAnyValue,
    });
    goTo("exclusions", "forward");
  };

  const submitAbout = (event: React.FormEvent) => {
    event.preventDefault();
    if (age.trim() !== "") {
      const check = validateNutritionProfile({ age, heightCm: "", weightKg: "" });
      const err = check.errors.find((e) => e.field === "age");
      if (err) {
        setFieldError(err.message);
        return;
      }
    }
    trackEvent("onboarding_step_completed", {
      step: "about",
      skipped: false,
      has_age: age.trim() !== "",
      has_gender: sex !== "",
    });
    goTo("height", "forward");
  };

  const submitHeight = (event: React.FormEvent) => {
    event.preventDefault();
    if (units === "imperial") {
      const ftTrim = heightFeet.trim();
      const inTrim = heightInches.trim();
      if (ftTrim !== "" || inTrim !== "") {
        const inc = inTrim === "" ? 0 : Number(inTrim);
        if (!Number.isFinite(inc) || inc < 0 || inc >= 12) {
          setFieldError("Enter inches between 0 and 11.9.");
          return;
        }
        const cm = feetInchesToCm(heightFeet, heightInches);
        const check = validateNutritionProfile({ age: "", heightCm: cm == null ? "" : String(cm), weightKg: "" });
        if (!check.valid) {
          setFieldError("Enter a height between 4 ft 0 in and 7 ft 10 in.");
          return;
        }
      }
    } else if (heightCmText.trim() !== "") {
      const check = validateNutritionProfile({ age: "", heightCm: heightCmText, weightKg: "" });
      const err = check.errors.find((e) => e.field === "heightCm");
      if (err) {
        setFieldError(err.message);
        return;
      }
    }
    trackEvent("onboarding_step_completed", {
      step: "height",
      skipped: false,
      unit_system: units,
      has_height: resolvedHeightCm() != null,
    });
    goTo("weight", "forward");
  };

  const submitWeight = (event: React.FormEvent) => {
    event.preventDefault();
    if (units === "imperial") {
      if (weightLbText.trim() !== "") {
        const kg = lbToKg(weightLbText);
        const check = validateNutritionProfile({ age: "", heightCm: "", weightKg: kg == null ? "" : String(kg) });
        if (!check.valid) {
          setFieldError(`Enter a weight between ${WEIGHT_LB_BOUNDS[0]} and ${WEIGHT_LB_BOUNDS[1]} lb.`);
          return;
        }
      }
    } else if (weightKgText.trim() !== "") {
      const check = validateNutritionProfile({ age: "", heightCm: "", weightKg: weightKgText });
      const err = check.errors.find((e) => e.field === "weightKg");
      if (err) {
        setFieldError(err.message);
        return;
      }
    }
    persistAndGoExclusions(true);
  };

  const advanceFromExclusions = (clearExclusions = false) => {
    if (advancing) return;
    setAdvancing(true);
    const nextExclusions = clearExclusions ? [] : state.preferences.exclusions;
    dispatch({
      type: "setPreferences",
      preferences: clearExclusions
        ? { ...state.preferences, exclusions: [] }
        : { ...state.preferences },
    });
    trackEvent("onboarding_step_completed", {
      step: "exclusions",
      skipped: clearExclusions,
      diet: state.preferences.diet,
      exclusion_count: nextExclusions.length,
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

  const handleBack = () => {
    if (step === "profile") {
      if (onBack) onBack();
      else finish();
      return;
    }
    if (step === "height") goTo("profile", "back");
    else if (step === "weight") goTo("height", "back");
    else if (step === "exclusions") goTo("weight", "back");
    else goTo("exclusions", "back");
  };

  const previewProfile: NutritionProfile = buildDraftProfile(true);
  const preview = step === "weight" ? estimateNutritionTargets(previewProfile) : null;
  const imperialCmHint =
    units === "imperial" && (heightFeet.trim() !== "" || heightInches.trim() !== "")
      ? (() => {
          const cm = feetInchesToCm(heightFeet, heightInches);
          return cm != null && Number.isFinite(cm) && cm >= HEIGHT_MIN_CM && cm <= HEIGHT_MAX_CM
            ? `${Math.round(cm)} cm`
            : null;
        })()
      : null;
  const metricFtInHint =
    units === "metric" && heightCmText.trim() !== ""
      ? (() => {
          const cm = parseOptionalNumber(heightCmText);
          if (cm == null || cm < HEIGHT_MIN_CM || cm > HEIGHT_MAX_CM) return null;
          const fi = cmToFeetInches(cm);
          return `${fi.feet} ft ${fi.inches} in`;
        })()
      : null;
  const stepNum = STEP_INDEX[step];

  return (
    <div className="ns-flow" data-testid="nutrition-setup" data-step={step}>
      <div className="ns-top">
        <button
          ref={backButton}
          type="button"
          className="fm-back"
          data-testid="ns-back"
          onClick={handleBack}
        >
          Back
        </button>
        <MikeWordmark className="ns-wordmark" size={26} />
        <p className="ns-header-label">{step === "health" ? "Setup" : `${stepNum} of 4`}</p>
      </div>

      {step !== "health" ? (
        <div
          className="ns-progress"
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={1}
          aria-valuemax={4}
          aria-valuenow={stepNum}
        >
          <span className="ns-progress-fill" style={{ transform: `scaleX(${stepNum / 4})` }} />
        </div>
      ) : null}

      <div className="ns-step-content" data-direction={direction} data-enter key={step}>
        {step === "profile" ? (
          <form className="ns-form" onSubmit={submitAbout} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Make it yours</h1>
                <p className="ns-body">Start with your age and gender for daily vitamin targets.</p>
              </div>
              <div className="fm-step-mascot" aria-hidden="true">
                <MikeMascot size={62} variant="stage" pose="smile" attentive />
              </div>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-age">
                Age (years)
              </label>
              <input
                id="ns-age"
                className={`ns-input${fieldError ? " ns-input-invalid" : ""}`}
                type="number"
                inputMode="numeric"
                placeholder="e.g. 32"
                step={1}
                min={AGE_MIN}
                max={AGE_MAX}
                value={age}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? "ns-step-error" : undefined}
                onChange={(e) => {
                  setAge(e.target.value);
                  setFieldError(null);
                }}
              />
              {fieldError ? (
                <p className="ns-error" id="ns-step-error" role="alert">
                  {fieldError}
                </p>
              ) : null}
            </div>

            <div className="ns-field">
              <span className="ns-label" id="ns-gender-label">
                Gender (for nutrition references)
              </span>
              <div className="ns-choice-stack" role="radiogroup" aria-labelledby="ns-gender-label">
                {GENDER_OPTIONS.map((option) => {
                  const selected = sex === option.id;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`ns-choice-card${selected ? " is-selected" : ""}`}
                      onClick={() => setSex(option.id)}
                    >
                      <span>{option.label}</span>
                      <span className="ns-choice-check" aria-hidden="true">
                        <FieldIcon name="check" size={16} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ns-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-about-continue">
                Continue
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-skip-for-now"
                onClick={() => {
                  trackEvent("onboarding_step_completed", {
                    step: "about",
                    skipped: true,
                    has_age: false,
                    has_gender: false,
                  });
                  goTo("exclusions", "forward");
                }}
              >
                Skip for now
              </button>
            </div>
          </form>
        ) : step === "height" ? (
          <form className="ns-form" onSubmit={submitHeight} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>How tall are you?</h1>
                <p className="ns-body">Choose Imperial or Metric — switch anytime.</p>
              </div>
            </div>

            <div className="ns-unit-segmented" role="group" aria-label="Measurement system">
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                data-testid="ns-unit-imperial"
                onClick={() => chooseUnits("imperial")}
              >
                Imperial (ft/in, lb)
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                data-testid="ns-unit-metric"
                onClick={() => chooseUnits("metric")}
              >
                Metric (cm, kg)
              </button>
            </div>

            {units === "imperial" ? (
              <div className="ns-ftin-row">
                <div className="ns-field">
                  <label className="ns-label" htmlFor="ns-height-ft">
                    Feet
                  </label>
                  <div className="ns-input-unit-wrap">
                    <input
                      id="ns-height-ft"
                      className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                      type="number"
                      inputMode="numeric"
                      placeholder="5"
                      min={3}
                      max={8}
                      step={1}
                      value={heightFeet}
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={fieldError ? "ns-step-error" : undefined}
                      onChange={(e) => {
                        setHeightFeet(e.target.value);
                        setFieldError(null);
                      }}
                    />
                    <span className="ns-input-unit" aria-hidden="true">ft</span>
                  </div>
                </div>
                <div className="ns-field">
                  <label className="ns-label" htmlFor="ns-height-in">
                    Inches
                  </label>
                  <div className="ns-input-unit-wrap">
                    <input
                      id="ns-height-in"
                      className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                      type="number"
                      inputMode="decimal"
                      placeholder="8"
                      min={0}
                      max={11.5}
                      step={0.5}
                      value={heightInches}
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={fieldError ? "ns-step-error" : undefined}
                      onChange={(e) => {
                        setHeightInches(e.target.value);
                        setFieldError(null);
                      }}
                    />
                    <span className="ns-input-unit" aria-hidden="true">in</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="ns-field">
                <label className="ns-label" htmlFor="ns-height-cm">
                  Height (cm)
                </label>
                <div className="ns-input-unit-wrap">
                  <input
                    id="ns-height-cm"
                    className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                    type="number"
                    inputMode="decimal"
                    placeholder="172"
                    min={HEIGHT_MIN_CM}
                    max={HEIGHT_MAX_CM}
                    step={0.5}
                    value={heightCmText}
                    aria-invalid={fieldError ? true : undefined}
                    aria-describedby={fieldError ? "ns-step-error" : undefined}
                    onChange={(e) => {
                      setHeightCmText(e.target.value);
                      setFieldError(null);
                    }}
                  />
                  <span className="ns-input-unit" aria-hidden="true">cm</span>
                </div>
              </div>
            )}

            {imperialCmHint || metricFtInHint ? (
              <p className="ns-note">{imperialCmHint ? `About ${imperialCmHint}` : `About ${metricFtInHint}`}</p>
            ) : null}

            {fieldError ? (
              <p className="ns-error" id="ns-step-error" role="alert">
                {fieldError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-height-continue">
                Continue
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-height-skip"
                onClick={() => {
                  trackEvent("onboarding_step_completed", {
                    step: "height",
                    skipped: true,
                    unit_system: units,
                    has_height: false,
                  });
                  goTo("weight", "forward");
                }}
              >
                Skip
              </button>
            </div>
          </form>
        ) : step === "weight" ? (
          <form className="ns-form" onSubmit={submitWeight} noValidate>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>What’s your weight?</h1>
                <p className="ns-body">Optional — helps estimate daily calories and protein.</p>
              </div>
            </div>

            <div className="ns-unit-segmented" role="group" aria-label="Weight unit">
              <button
                type="button"
                className={`ns-unit-tab${units === "imperial" ? " is-selected" : ""}`}
                aria-pressed={units === "imperial"}
                onClick={() => chooseUnits("imperial")}
              >
                Pounds (lb)
              </button>
              <button
                type="button"
                className={`ns-unit-tab${units === "metric" ? " is-selected" : ""}`}
                aria-pressed={units === "metric"}
                onClick={() => chooseUnits("metric")}
              >
                Kilograms (kg)
              </button>
            </div>

            <div className="ns-field">
              <label className="ns-label" htmlFor="ns-weight">
                {units === "imperial" ? "Weight (lb)" : "Weight (kg)"}
              </label>
              <div className="ns-input-unit-wrap">
                <input
                  id="ns-weight"
                  className={`ns-input ns-input-with-unit${fieldError ? " ns-input-invalid" : ""}`}
                  type="number"
                  inputMode="decimal"
                  placeholder={units === "imperial" ? "155" : "70"}
                  step={0.5}
                  min={units === "imperial" ? WEIGHT_LB_BOUNDS[0] : WEIGHT_MIN_KG}
                  max={units === "imperial" ? WEIGHT_LB_BOUNDS[1] : WEIGHT_MAX_KG}
                  value={units === "imperial" ? weightLbText : weightKgText}
                  aria-invalid={fieldError ? true : undefined}
                  aria-describedby={fieldError ? "ns-step-error" : undefined}
                  onChange={(e) => {
                    if (units === "imperial") setWeightLbText(e.target.value);
                    else setWeightKgText(e.target.value);
                    setFieldError(null);
                  }}
                />
                <span className="ns-input-unit" aria-hidden="true">
                  {units === "imperial" ? "lb" : "kg"}
                </span>
              </div>
              {fieldError ? (
                <p className="ns-error" id="ns-step-error" role="alert">
                  {fieldError}
                </p>
              ) : null}
            </div>

            <div className="ns-field">
              <span className="ns-label" id="ns-activity-label">
                Typical activity (optional)
              </span>
              <div className="ns-choice-grid" role="radiogroup" aria-labelledby="ns-activity-label">
                {ACTIVITY_OPTIONS.map((option) => {
                  const selected = activity === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`ns-choice-card ns-choice-card--compact${selected ? " is-selected" : ""}`}
                      onClick={() => {
                        const next = activity === option.id ? "" : option.id;
                        setActivity(next);
                        setSpokenActivity(next ? option.id : null);
                        if (next) setSpeechKey((k) => k + 1);
                        trackEvent("onboarding_activity_inspected", {
                          activity_level: option.id,
                          selected: Boolean(next),
                          surface: "onboarding",
                        });
                      }}
                    >
                      <span>{option.label}</span>
                      <span className="ns-choice-check" aria-hidden="true">
                        <FieldIcon name="check" size={14} />
                      </span>
                    </button>
                  );
                })}
              </div>
              <MikeActivitySpeech activity={spokenActivity} reactionKey={speechKey} />
            </div>

            {preview ? (
              <section className="ns-suggestion" aria-label="Estimated maintenance" data-testid="nutrition-profile-preview">
                <p className="ns-suggestion-label">Estimated maintenance</p>
                <p className="ns-energy-value">{groupThousands(preview.energy)} kcal per day</p>
                <p className="ns-suggestion-macros">
                  Protein {formatNumber(preview.protein, "g")} g · Carbs {formatNumber(preview.carbohydrates, "g")} g · Fat {formatNumber(preview.totalFat, "g")} g
                </p>
              </section>
            ) : null}

            {storageError ? (
              <p className="fm-error ns-error-block" role="alert">
                {storageError}
              </p>
            ) : null}

            <div className="ns-actions">
              <button type="submit" className="mike-button mike-button-full" data-testid="ns-weight-continue">
                Continue
              </button>
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="ns-weight-skip"
                onClick={() => persistAndGoExclusions(false)}
              >
                Skip
              </button>
            </div>

            <div className="ns-estimate-method">
              <button
                type="button"
                className="text-link"
                aria-expanded={showMethod}
                aria-controls="ns-onboarding-method"
                onClick={() => setShowMethod((visible) => !visible)}
              >
                How targets work
              </button>
              <p id="ns-onboarding-method" hidden={!showMethod}>
                Mifflin–St Jeor × activity, for maintenance. Calories split 20% protein, 50% carbs, 30% fat.
              </p>
            </div>
          </form>
        ) : step === "exclusions" ? (
          <>
            <div className="fm-step-intro">
              <div>
                <h1 ref={stepHeading} className="ns-title" tabIndex={-1}>Foods to leave out</h1>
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
