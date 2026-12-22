import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useT } from "../../i18n";
import { useDisclosureState } from "../../lib/disclosureState";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  GOAL_DELTA_DEFAULT_KG,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  manualCaloriesMessage,
  WEIGHT_GOALS,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  clampGoalDeltaKg,
  estimateNutritionTargets,
  goalDeltaKg,
  parseManualCalories,
  validateNutritionProfile,
  type ActivityLevel,
  type CalorieMode,
  type NutritionFieldError,
  type WeightGoal,
} from "../../lib/nutritionTargets";
import { formatNumber, groupThousands } from "../../lib/format";
import { round } from "../../lib/nutrition";
import { useTrainingOptional } from "../train/TrainingContext";
import type { NutritionProfileDraft } from "../reference/useNutritionProfile";
import { Icon } from "../ui/Icon";
import { MikeSelect } from "../ui/MikeSelect";
import { MikeActivitySpeech } from "./MikeActivitySpeech";
import { WeightGoalWheel } from "./WeightGoalWheel";
import { CalorieGoalField } from "./CalorieGoalField";
import { trackEvent } from "../../lib/analytics";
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

export interface NutritionProfileFormProps {
  /** The stored profile the fields start from. */
  profile: NutritionProfile;
  syncedActivity?: ActivityLevel;
  /** Called with the validated profile when the person continues. */
  onSubmit: (draft: NutritionProfileDraft) => void;
  /** The label on the primary action. */
  submitLabel?: string;
  /** Extra actions under the primary action, such as skipping onboarding setup. */
  secondary?: ReactNode;
  /** A note shown between the fields and the actions. */
  note?: ReactNode;
  /** A storage or other failure, shown above the actions. */
  error?: string | null;
  /** A stable id prefix for the fields (defaults to a generated one). */
  idPrefix?: string;
}

type FieldName = "age" | "heightCm" | "weightKg";

const WEIGHT_LB_RANGE = [WEIGHT_MIN_KG, WEIGHT_MAX_KG].map((kg) => kg / KG_PER_LB);

/** The person's own words for one field, kept as text until it is valid. */
interface Draft {
  age: string;
  heightCm: string;
  weightKg: string;
  sex: string;
  activity: string;
  goal: WeightGoal;
  goalDeltaKg: number;
  calorieMode: CalorieMode;
  manualCalories: string;
}

function draftFrom(profile: NutritionProfile): Draft {
  const goal: WeightGoal = profile.goal ?? "maintain";
  const storedDelta = profile.goalDeltaKg;
  const delta =
    goal === "maintain" || goal === "track-only"
      ? 0
      : storedDelta != null && storedDelta !== 0
        ? clampGoalDeltaKg(storedDelta)
        : goalDeltaKg(goal, GOAL_DELTA_DEFAULT_KG);
  return {
    age: profile.age == null ? "" : String(profile.age),
    heightCm: profile.heightCm == null ? "" : String(round(profile.heightCm, 2)),
    weightKg: profile.weightKg == null ? "" : String(round(profile.weightKg, 2)),
    sex: profile.sex ?? "",
    activity: profile.activity ?? "",
    goal,
    goalDeltaKg: delta,
    calorieMode: profile.calorieMode === "manual" && profile.manualCalories != null ? "manual" : "auto",
    manualCalories: profile.calorieMode === "manual" && profile.manualCalories != null ? String(profile.manualCalories) : "",
  };
}

function numberOrUndefined(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function profileFromDraft(draft: Draft, profile: NutritionProfile): NutritionProfile {
  const keepGoal = draft.goal !== "maintain";
  const hasDeltaGoal = draft.goal === "cut" || draft.goal === "gain";
  return {
    ...profile,
    sex: draft.sex === "female" || draft.sex === "male" ? draft.sex : undefined,
    age: numberOrUndefined(draft.age),
    heightCm: numberOrUndefined(draft.heightCm),
    weightKg: numberOrUndefined(draft.weightKg),
    activity: ACTIVITY_OPTIONS.find((option) => option.id === draft.activity)?.id,
    goal: keepGoal ? draft.goal : undefined,
    goalDeltaKg: hasDeltaGoal ? clampGoalDeltaKg(draft.goalDeltaKg) : undefined,
    goalPaceKgPerWeek: hasDeltaGoal ? profile.goalPaceKgPerWeek : undefined,
    // Automatic is stored as no calorie fields at all, exactly like an older
    // profile; manual carries the person's own whole number.
    // Track-only has no calorie goal, so nothing manual is carried along.
    calorieMode: draft.calorieMode === "manual" && draft.goal !== "track-only" ? "manual" : undefined,
    manualCalories:
      draft.calorieMode === "manual" && draft.goal !== "track-only" ? numberOrUndefined(draft.manualCalories) : undefined,
  };
}

/**
 * Editable nutrition profile (used in You -> Nutrition profile) with clean
 * Imperial (feet + inches, lb) and Metric (cm, kg) switching.
 */
export function NutritionProfileForm({
  profile,
  syncedActivity,
  onSubmit,
  submitLabel,
  secondary,
  note,
  error,
  idPrefix,
}: NutritionProfileFormProps) {
  const t = useT();
  const coachEnabled = useTrainingOptional()?.coaching ?? false;
  const uid = useId();
  const prefix = idPrefix ?? uid;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(profile));
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState<NutritionFieldError[]>([]);
  const [units, setUnits] = useState<UnitSystem>(() => loadUnitSystem());
  const initialFtIn = profile.heightCm != null ? cmToFeetInches(profile.heightCm) : null;
  const [feetText, setFeetText] = useState<string>(() => (initialFtIn ? String(initialFtIn.feet) : ""));
  const [inchesText, setInchesText] = useState<string>(() => (initialFtIn ? String(initialFtIn.inches) : ""));
  const [lbText, setLbText] = useState<string>(() => (profile.weightKg == null ? "" : String(kgToLb(profile.weightKg))));
  const [spokenActivity, setSpokenActivity] = useState<ActivityLevel | null>(null);
  const [speechKey, setSpeechKey] = useState(0);
  const [showMethod, setShowMethod] = useDisclosureState<boolean>("nutrition-profile-method", false);
  const heightRef = useRef<HTMLInputElement>(null);
  const weightRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dirty) {
      setDraft(draftFrom(profile));
      const fi = profile.heightCm != null ? cmToFeetInches(profile.heightCm) : null;
      setFeetText(fi ? String(fi.feet) : "");
      setInchesText(fi ? String(fi.inches) : "");
      setLbText(profile.weightKg == null ? "" : String(kgToLb(profile.weightKg)));
    }
  }, [profile, dirty]);

  const issueFor = (field: FieldName): string | undefined =>
    issues.find((i) => i.field === field)?.message;
  const isImperial = units === "imperial";
  const nextProfile = profileFromDraft(draft, profile);
  const autoPreview = estimateNutritionTargets({
    ...nextProfile,
    calorieMode: undefined,
    manualCalories: undefined,
    activity: syncedActivity ?? nextProfile.activity,
  }, { coachEnabled });
  const manualOn = draft.calorieMode === "manual" && draft.goal !== "track-only";
  // While a manual number is being typed (or is not yet valid) no figure is
  // shown: the automatic estimate would otherwise pose as the goal.
  const preview = manualOn
    ? parseManualCalories(draft.manualCalories) != null
      ? estimateNutritionTargets(nextProfile, { coachEnabled })
      : null
    : autoPreview;
  const [calorieError, setCalorieError] = useState<string | null>(null);

  const update = (key: "age" | "heightCm" | "weightKg" | "sex" | "activity", value: string) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
    setIssues((prev) => prev.filter((i) => i.field !== key));
  };

  const chooseGoal = (next: WeightGoal) => {
    setDirty(true);
    setDraft((prev) => {
      if (next === "maintain" || next === "track-only") return { ...prev, goal: next, goalDeltaKg: 0 };
      const magnitude = Math.abs(prev.goalDeltaKg) || GOAL_DELTA_DEFAULT_KG;
      return { ...prev, goal: next, goalDeltaKg: goalDeltaKg(next, magnitude) };
    });
  };

  const chooseCalorieMode = (next: CalorieMode) => {
    setDirty(true);
    setCalorieError(null);
    setDraft((prev) => ({
      ...prev,
      calorieMode: next,
      // Start from the current automatic number so the person edits it
      // rather than typing from nothing; it is theirs once saved.
      manualCalories:
        next === "manual" && prev.manualCalories.trim() === "" && autoPreview ? String(autoPreview.energy) : prev.manualCalories,
    }));
  };

  const setManualCalories = (value: string) => {
    setDirty(true);
    setCalorieError(null);
    setDraft((prev) => ({ ...prev, manualCalories: value }));
  };

  const setGoalMagnitude = (magnitudeKg: number) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, goalDeltaKg: goalDeltaKg(prev.goal, magnitudeKg) }));
  };

  const switchUnits = (next: UnitSystem) => {
    if (next === units) return;
    if (next === "imperial") {
      const cm = numberOrUndefined(draft.heightCm);
      if (cm != null) {
        const fi = cmToFeetInches(cm);
        setFeetText(String(fi.feet));
        setInchesText(String(fi.inches));
      } else {
        setFeetText("");
        setInchesText("");
      }
      const kg = numberOrUndefined(draft.weightKg);
      setLbText(kg != null ? String(kgToLb(kg)) : "");
    } else {
      const cm = feetInchesToCm(feetText, inchesText);
      if (cm != null && Number.isFinite(cm)) {
        setDraft((prev) => ({ ...prev, heightCm: String(round(cm, 1)) }));
      }
      const kg = lbToKg(lbText);
      if (kg != null && Number.isFinite(kg)) {
        setDraft((prev) => ({ ...prev, weightKg: String(round(kg, 1)) }));
      }
    }
    setUnits(next);
    saveUnitSystem(next);
    setIssues((prev) => prev.filter((i) => i.field !== "heightCm" && i.field !== "weightKg"));
  };

  const updateFeetInches = (nextFeet: string, nextInches: string) => {
    setFeetText(nextFeet);
    setInchesText(nextInches);
    const cm = feetInchesToCm(nextFeet, nextInches);
    update("heightCm", cm == null ? "" : String(cm));
  };

  const updateLb = (nextLb: string) => {
    setLbText(nextLb);
    const kg = lbToKg(nextLb);
    update("weightKg", kg == null ? "" : String(kg));
  };

  const focusFirstIssue = (found: NutritionFieldError[]) => {
    const first = found[0];
    if (!first) return;
    const target =
      first.field === "age"
        ? document.getElementById(`${prefix}-age`)
        : first.field === "heightCm"
          ? heightRef.current
          : weightRef.current;
    target?.focus();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const extraErrors: NutritionFieldError[] = [];
    if (isImperial && (feetText.trim() !== "" || inchesText.trim() !== "")) {
      const inc = inchesText.trim() === "" ? 0 : Number(inchesText.trim());
      if (!Number.isFinite(inc) || inc < 0 || inc >= 12) {
        extraErrors.push({ field: "heightCm", message: t("Enter inches between 0 and 11.9.") });
      }
    }
    const validation = validateNutritionProfile({
      age: draft.age,
      heightCm: draft.heightCm,
      weightKg: draft.weightKg,
    });
    const combined = extraErrors.length > 0
      ? [...extraErrors, ...validation.errors.filter((e) => e.field !== "heightCm")]
      : validation.errors;
    setIssues(combined);
    const calorieIssue = manualOn && parseManualCalories(draft.manualCalories) == null ? manualCaloriesMessage() : null;
    setCalorieError(calorieIssue);
    if (combined.length > 0) {
      focusFirstIssue(combined);
      return;
    }
    if (calorieIssue) {
      document.getElementById(`${prefix}-calorie-manual`)?.focus();
      return;
    }

    onSubmit(nextProfile);
  };

  return (
    <form className="ns-form" onSubmit={submit} noValidate>
      <div className="ns-grid">
        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-age`}>
            {t("Age (years)")}
          </label>
          <div className="ns-input-unit-wrap">
            <input
              id={`${prefix}-age`}
              data-testid="ns-profile-age-input"
              className={`ns-input ns-input-with-unit${issueFor("age") ? " ns-input-invalid" : ""}`}
              type="number"
              inputMode="numeric"
              placeholder="28"
              min={AGE_MIN}
              max={AGE_MAX}
              step={1}
              value={draft.age}
              aria-invalid={issueFor("age") ? true : undefined}
              aria-describedby={issueFor("age") ? `${prefix}-age-error` : undefined}
              onChange={(e) => update("age", e.target.value)}
            />
            <span className="ns-input-unit" aria-hidden="true">yr</span>
          </div>
          {issueFor("age") ? (
            <p className="ns-error" id={`${prefix}-age-error`} role="alert">
              {issueFor("age")}
            </p>
          ) : null}
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-sex`}>
            {t("Gender (for references)")}
          </label>
          <MikeSelect
            id={`${prefix}-sex`}
            ariaLabel={t("Gender (for references)")}
            value={draft.sex}
            options={[
              { value: "", label: t("Not specified") },
              { value: "female", label: t("Female") },
              { value: "male", label: t("Male") },
            ]}
            onChange={(next) => update("sex", next)}
          />
        </div>

        <div className="ns-field-wide ns-unit-segmented" role="group" aria-label={t("Measurement units")}>
          <button
            type="button"
            className={`ns-unit-tab${isImperial ? " is-selected" : ""}`}
            aria-pressed={isImperial}
            onClick={() => switchUnits("imperial")}
          >
            {t("Imperial")}
          </button>
          <button
            type="button"
            className={`ns-unit-tab${!isImperial ? " is-selected" : ""}`}
            aria-pressed={!isImperial}
            onClick={() => switchUnits("metric")}
          >
            {t("Metric")}
          </button>
        </div>

        {isImperial ? (
          <div className="ns-field ns-field-wide">
            <span className="ns-label">{t("Height (ft & in)")}</span>
            <div className="ns-ftin-row">
              <div className="ns-input-unit-wrap">
                <input
                  id={`${prefix}-height-ft`}
                  ref={heightRef}
                  aria-label={t("Height feet")}
                  className={`ns-input ns-input-with-unit${issueFor("heightCm") ? " ns-input-invalid" : ""}`}
                  type="number"
                  inputMode="numeric"
                  placeholder="5"
                  min={3}
                  max={8}
                  step={1}
                  value={feetText}
                  aria-invalid={issueFor("heightCm") ? true : undefined}
                  aria-describedby={issueFor("heightCm") ? `${prefix}-height-error` : undefined}
                  onChange={(e) => updateFeetInches(e.target.value, inchesText)}
                />
                <span className="ns-input-unit" aria-hidden="true">ft</span>
              </div>
              <div className="ns-input-unit-wrap">
                <input
                  id={`${prefix}-height-in`}
                  aria-label={t("Height inches")}
                  className={`ns-input ns-input-with-unit${issueFor("heightCm") ? " ns-input-invalid" : ""}`}
                  type="number"
                  inputMode="decimal"
                  placeholder="8"
                  min={0}
                  max={11.5}
                  step={0.5}
                  value={inchesText}
                  aria-invalid={issueFor("heightCm") ? true : undefined}
                  aria-describedby={issueFor("heightCm") ? `${prefix}-height-error` : undefined}
                  onChange={(e) => updateFeetInches(feetText, e.target.value)}
                />
                <span className="ns-input-unit" aria-hidden="true">in</span>
              </div>
            </div>
            {issueFor("heightCm") ? (
              <p className="ns-error" id={`${prefix}-height-error`} role="alert">
                {issueFor("heightCm") === t("Enter inches between 0 and 11.9.")
                  ? issueFor("heightCm")
                  : t("Enter a height between 4 ft 0 in and 7 ft 10 in.")}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="ns-field">
            <label className="ns-label" htmlFor={`${prefix}-height`}>
              {t("Height (cm)")}
            </label>
            <div className="ns-input-unit-wrap">
              <input
                id={`${prefix}-height`}
                ref={heightRef}
                className={`ns-input ns-input-with-unit${issueFor("heightCm") ? " ns-input-invalid" : ""}`}
                type="number"
                inputMode="decimal"
                placeholder="172"
                step={0.5}
                min={HEIGHT_MIN_CM}
                max={HEIGHT_MAX_CM}
                value={draft.heightCm}
                aria-invalid={issueFor("heightCm") ? true : undefined}
                aria-describedby={issueFor("heightCm") ? `${prefix}-height-error` : undefined}
                onChange={(e) => update("heightCm", e.target.value)}
              />
              <span className="ns-input-unit" aria-hidden="true">cm</span>
            </div>
            {issueFor("heightCm") ? (
              <p className="ns-error" id={`${prefix}-height-error`} role="alert">
                {issueFor("heightCm")}
              </p>
            ) : null}
          </div>
        )}

        <div className={`ns-field${isImperial ? " ns-field-wide" : ""}`}>
          <label className="ns-label" htmlFor={`${prefix}-weight`}>
            {isImperial ? t("Weight (lb)") : t("Weight (kg)")}
          </label>
          <div className="ns-input-unit-wrap">
            <input
              id={`${prefix}-weight`}
              ref={weightRef}
              className={`ns-input ns-input-with-unit${issueFor("weightKg") ? " ns-input-invalid" : ""}`}
              type="number"
              inputMode="decimal"
              placeholder={isImperial ? "155" : "70"}
              step={0.1}
              min={isImperial ? WEIGHT_LB_RANGE[0] : WEIGHT_MIN_KG}
              max={isImperial ? WEIGHT_LB_RANGE[1] : WEIGHT_MAX_KG}
              value={isImperial ? lbText : draft.weightKg}
              aria-invalid={issueFor("weightKg") ? true : undefined}
              aria-describedby={issueFor("weightKg") ? `${prefix}-weight-error` : undefined}
              onChange={(e) => (isImperial ? updateLb(e.target.value) : update("weightKg", e.target.value))}
            />
            <span className="ns-input-unit" aria-hidden="true">{isImperial ? "lb" : "kg"}</span>
          </div>
          {issueFor("weightKg") ? (
            <p className="ns-error" id={`${prefix}-weight-error`} role="alert">
              {isImperial
                ? t("Enter a weight between about {min} and {max} lb.", { min: round(WEIGHT_LB_RANGE[0], 0), max: round(WEIGHT_LB_RANGE[1], 0) })
                : issueFor("weightKg")}
            </p>
          ) : null}
        </div>

        <div className="ns-field ns-field-wide">
          <span className="ns-label" id={`${prefix}-goal-label`}>
            {t("Weight goal")}
          </span>
          <div className="ns-choice-stack" role="radiogroup" aria-labelledby={`${prefix}-goal-label`}>
            {WEIGHT_GOALS.map((option) => {
              const selected = draft.goal === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`ns-profile-goal-${option.id}`}
                  className={`ns-choice-card ns-choice-card--stacked${selected ? " is-selected" : ""}`}
                  onClick={() => chooseGoal(option.id)}
                >
                  <span className="ns-choice-copy">
                    <span className="ns-choice-title">{option.label}</span>
                    <span className="ns-choice-hint">{option.hint}</span>
                  </span>
                  <span className="ns-choice-check" aria-hidden="true">
                    <Icon name="check" size={16} />
                  </span>
                </button>
              );
            })}
          </div>
          {draft.goal === "cut" || draft.goal === "gain" ? (
            <div className="ns-wheel-reveal" key={draft.goal}>
              <WeightGoalWheel
                goal={draft.goal}
                units={units}
                magnitudeKg={Math.abs(draft.goalDeltaKg) || GOAL_DELTA_DEFAULT_KG}
                currentWeightKg={nextProfile.weightKg ?? null}
                onChange={setGoalMagnitude}
                calories={manualOn ? null : preview?.energy ?? null}
                caloriesLabel={draft.goal === "cut" ? t("Cut target") : t("Gain target")}
              />
            </div>
          ) : draft.goal === "track-only" ? (
            <div className="ns-track-only-note" data-testid="ns-profile-track-only-note">
              <p>
                {t("Mike will show what you’ve eaten and your vitamin and mineral coverage, without a calorie target.")}
              </p>
            </div>
          ) : null}
        </div>

        {draft.goal !== "track-only" ? (
          <CalorieGoalField
            idPrefix={prefix}
            mode={draft.calorieMode}
            value={draft.manualCalories}
            onModeChange={chooseCalorieMode}
            onValueChange={setManualCalories}
            error={calorieError}
            autoEnergy={autoPreview?.energy ?? null}
            testIdPrefix="ns-profile-calorie"
          />
        ) : null}

        <div className="ns-field ns-field-wide">
          <span className="ns-label" id={`${prefix}-activity-label`}>
            {t("Activity level")}
          </span>
          {syncedActivity ? (
            // Apple Health sets the level, so the form does not ask for it.
            // The person's own choice is kept, untouched, for when they turn
            // the Apple Health activity off below.
            <div className="ns-health-card" data-testid="ns-profile-activity-health" data-state="set">
              <span className="ns-health-card-icon" aria-hidden="true">
                <Icon name="heart" size={20} />
              </span>
              <div className="ns-health-card-copy">
                <p className="ns-health-card-label">{t("Set by Apple Health")}</p>
                <p className="ns-health-card-value">
                  {ACTIVITY_OPTIONS.find((o) => o.id === syncedActivity)?.label}
                </p>
                <p className="ns-health-card-note">
                  {t("To choose it yourself, use your manual activity under Apple Health activity.")}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="ns-choice-grid" role="radiogroup" aria-labelledby={`${prefix}-activity-label`}>
                {ACTIVITY_OPTIONS.map((o) => {
                  const selected = draft.activity === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`ns-choice-card ns-choice-card--compact${selected ? " is-selected" : ""}`}
                      onClick={() => {
                        const next = draft.activity === o.id ? "" : o.id;
                        update("activity", next);
                        setSpokenActivity(next ? o.id : null);
                        if (next) setSpeechKey((k) => k + 1);
                        trackEvent("onboarding_activity_inspected", {
                          selected: Boolean(next),
                          surface: "profile",
                        });
                      }}
                    >
                      <span>{o.label}</span>
                      <span className="ns-choice-check" aria-hidden="true">
                        <Icon name="check" size={16} />
                      </span>
                    </button>
                  );
                })}
              </div>
              <MikeActivitySpeech activity={spokenActivity} reactionKey={speechKey} />
            </>
          )}
        </div>
      </div>

      {preview ? (
        <section
          className="ns-suggestion"
          aria-label={manualOn ? t("Your daily calorie goal") : draft.goal !== "maintain" ? t("Suggested daily target") : t("Estimated maintenance")}
          data-testid="nutrition-profile-preview"
        >
          <p className="ns-suggestion-label">
            {manualOn ? t("Your daily calorie goal") : draft.goal !== "maintain" ? t("Suggested daily target") : t("Estimated maintenance")}
          </p>
          <p className="ns-energy-value">{t("{kcal} kcal per day", { kcal: groupThousands(preview.energy) })}</p>
          <p className="ns-suggestion-macros">
            {t("Protein {protein} g · Carbs {carbs} g · Fat {fat} g", {
              protein: formatNumber(preview.protein, "g"),
              carbs: formatNumber(preview.carbohydrates, "g"),
              fat: formatNumber(preview.totalFat, "g"),
            })}
          </p>
        </section>
      ) : null}
      {note}

      {error ? (
        <p className="fm-error ns-error-block" role="alert">
          {error}
        </p>
      ) : null}

      <div className="ns-actions">
        <button type="submit" className="mike-button mike-button-full">
          {submitLabel ?? t("Continue")}
        </button>
        {secondary}
      </div>

      <div className="ns-estimate-method">
        <button
          type="button"
          className="text-link"
          aria-expanded={showMethod}
          aria-controls={`${prefix}-estimate-method`}
          onClick={() => setShowMethod(!showMethod)}
        >
          {t("How targets work")}
        </button>
        <p id={`${prefix}-estimate-method`} hidden={!showMethod}>
          {manualOn
            ? t("You set your own daily calories, so Mike uses that number as it is and does not recalculate it. Protein, carbs and fat follow your goal: 20/50/30 to maintain, 25/45/30 to cut, 25/50/25 to gain.")
            : t("Mifflin–St Jeor × activity for maintenance (20/50/30 protein/carbs/fat). Cut applies a 300–500 kcal deficit (25/45/30); Gain adds a 250–400 kcal surplus (25/50/25).")}
        </p>
      </div>
    </form>
  );
}
