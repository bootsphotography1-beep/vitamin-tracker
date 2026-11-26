import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
  type NutritionFieldError,
} from "../../lib/nutritionTargets";
import { formatNumber, groupThousands } from "../../lib/format";
import { round } from "../../lib/nutrition";
import type { NutritionProfileDraft } from "../reference/useNutritionProfile";
import { FieldIcon } from "../ui/FieldIcon";
import { MikeSelect } from "../ui/MikeSelect";
import { MikeActivitySpeech } from "./MikeActivitySpeech";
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
import "../../styles/mike-nutrition-setup.css";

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
const AGE_OPTIONS = Array.from({ length: AGE_MAX - AGE_MIN + 1 }, (_, idx) => {
  const years = AGE_MIN + idx;
  return { value: String(years), label: `${years} years` };
});

const AGE_QUICK_JUMPS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "18", value: "18" },
  { label: "25", value: "25" },
  { label: "35", value: "35" },
  { label: "45", value: "45" },
  { label: "55", value: "55" },
  { label: "65", value: "65" },
  { label: "75+", value: "75" },
];

/** The person's own words for one field, kept as text until it is valid. */
interface Draft {
  age: string;
  heightCm: string;
  weightKg: string;
  sex: string;
  activity: string;
}

function draftFrom(profile: NutritionProfile): Draft {
  return {
    age: profile.age == null ? "" : String(profile.age),
    heightCm: profile.heightCm == null ? "" : String(round(profile.heightCm, 2)),
    weightKg: profile.weightKg == null ? "" : String(round(profile.weightKg, 2)),
    sex: profile.sex ?? "",
    activity: profile.activity ?? "",
  };
}

function numberOrUndefined(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function profileFromDraft(draft: Draft, profile: NutritionProfile): NutritionProfile {
  return {
    ...profile,
    sex: draft.sex === "female" || draft.sex === "male" ? draft.sex : undefined,
    age: numberOrUndefined(draft.age),
    heightCm: numberOrUndefined(draft.heightCm),
    weightKg: numberOrUndefined(draft.weightKg),
    activity: ACTIVITY_OPTIONS.find((option) => option.id === draft.activity)?.id,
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
  submitLabel = "Continue",
  secondary,
  note,
  error,
  idPrefix,
}: NutritionProfileFormProps) {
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
  const [showMethod, setShowMethod] = useState(false);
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
  const preview = estimateNutritionTargets({ ...nextProfile, activity: syncedActivity ?? nextProfile.activity });

  const update = (key: keyof Draft, value: string) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
    setIssues((prev) => prev.filter((i) => i.field !== key));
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
        extraErrors.push({ field: "heightCm", message: "Enter inches between 0 and 11.9." });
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
    if (combined.length > 0) {
      focusFirstIssue(combined);
      return;
    }

    onSubmit(nextProfile);
  };

  return (
    <form className="ns-form" onSubmit={submit} noValidate>
      <div className="ns-grid">
        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-age`}>
            Age (years)
          </label>
          <MikeSelect
            id={`${prefix}-age`}
            ariaLabel="Age (years)"
            placeholder="Select age"
            value={draft.age}
            options={AGE_OPTIONS}
            quickJumps={AGE_QUICK_JUMPS}
            clearLabel="Clear"
            onChange={(next) => update("age", next)}
          />
          {issueFor("age") ? (
            <p className="ns-error" id={`${prefix}-age-error`} role="alert">
              {issueFor("age")}
            </p>
          ) : null}
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-sex`}>
            Gender (for references)
          </label>
          <MikeSelect
            id={`${prefix}-sex`}
            ariaLabel="Gender (for references)"
            value={draft.sex}
            options={[
              { value: "", label: "Not specified" },
              { value: "female", label: "Female" },
              { value: "male", label: "Male" },
            ]}
            onChange={(next) => update("sex", next)}
          />
        </div>

        <div className="ns-field-wide ns-unit-segmented" role="group" aria-label="Measurement units">
          <button
            type="button"
            className={`ns-unit-tab${isImperial ? " is-selected" : ""}`}
            aria-pressed={isImperial}
            onClick={() => switchUnits("imperial")}
          >
            Imperial
          </button>
          <button
            type="button"
            className={`ns-unit-tab${!isImperial ? " is-selected" : ""}`}
            aria-pressed={!isImperial}
            onClick={() => switchUnits("metric")}
          >
            Metric
          </button>
        </div>

        {isImperial ? (
          <div className="ns-field ns-field-wide">
            <span className="ns-label">Height (ft &amp; in)</span>
            <div className="ns-ftin-row">
              <div className="ns-input-unit-wrap">
                <input
                  id={`${prefix}-height-ft`}
                  ref={heightRef}
                  aria-label="Height feet"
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
                  aria-label="Height inches"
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
                {issueFor("heightCm")?.includes("inches")
                  ? issueFor("heightCm")
                  : "Enter a height between 4 ft 0 in and 7 ft 10 in."}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="ns-field">
            <label className="ns-label" htmlFor={`${prefix}-height`}>
              Height (cm)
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
            {isImperial ? "Weight (lb)" : "Weight (kg)"}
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
                ? `Enter a weight between about ${WEIGHT_LB_RANGE.map((bound) => round(bound, 0)).join(" and ")} lb.`
                : issueFor("weightKg")}
            </p>
          ) : null}
        </div>

        <div className="ns-field ns-field-wide">
          <span className="ns-label" id={`${prefix}-activity-label`}>
            Activity level
          </span>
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
                      activity_level: o.id,
                      selected: Boolean(next),
                      surface: "profile",
                    });
                  }}
                >
                  <span>{o.label}</span>
                  <span className="ns-choice-check" aria-hidden="true">
                    <FieldIcon name="check" size={14} />
                  </span>
                </button>
              );
            })}
          </div>
          <MikeActivitySpeech activity={spokenActivity} reactionKey={speechKey} />
        </div>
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
      {note}

      {error ? (
        <p className="fm-error ns-error-block" role="alert">
          {error}
        </p>
      ) : null}

      <div className="ns-actions">
        <button type="submit" className="mike-button mike-button-full">
          {submitLabel}
        </button>
        {secondary}
      </div>

      <div className="ns-estimate-method">
        <button
          type="button"
          className="text-link"
          aria-expanded={showMethod}
          aria-controls={`${prefix}-estimate-method`}
          onClick={() => setShowMethod((visible) => !visible)}
        >
          How targets work
        </button>
        <p id={`${prefix}-estimate-method`} hidden={!showMethod}>
          Mifflin–St Jeor × activity, for maintenance. Calories split 20% protein, 50% carbs, 30% fat.
        </p>
      </div>
    </form>
  );
}
