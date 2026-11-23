import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  ACTIVITY_MULTIPLIERS,
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  estimateNutritionTargets,
  validateNutritionProfile,
  type NutritionFieldError,
} from "../../lib/nutritionTargets";
import { formatNumber, groupThousands } from "../../lib/format";
import { round } from "../../lib/nutrition";
import type { NutritionProfileDraft } from "../reference/useNutritionProfile";
import "../../styles/mike-nutrition-setup.css";

export interface NutritionProfileFormProps {
  /** The stored profile the fields start from. */
  profile: NutritionProfile;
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
type Measurement = Exclude<FieldName, "age">;
type Units = "metric" | "us";

const METRIC_PER_US_UNIT: Record<Measurement, number> = { heightCm: 2.54, weightKg: 0.45359237 };
const HEIGHT_IN_RANGE = [HEIGHT_MIN_CM, HEIGHT_MAX_CM].map((cm) => cm / METRIC_PER_US_UNIT.heightCm);
const WEIGHT_LB_RANGE = [WEIGHT_MIN_KG, WEIGHT_MAX_KG].map((kg) => kg / METRIC_PER_US_UNIT.weightKg);
const ACTIVITY_GUIDE = {
  sedentary: "Mostly seated, with little structured exercise",
  light: "Regular walking or light exercise",
  moderate: "More movement through the day or several exercise sessions a week",
  "very-active": "Frequent vigorous exercise or a physically demanding day",
} as const;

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
    heightCm: profile.heightCm == null ? "" : String(profile.heightCm),
    weightKg: profile.weightKg == null ? "" : String(profile.weightKg),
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
 * The nutrition profile fields (design: Nutrition setup · activity and
 * measures).
 *
 * Every field is OPTIONAL: a blank field is a valid answer and is simply
 * not stored. A field that IS filled in must be inside the published adult
 * range, and the reason is written next to the field and announced — the
 * first field with a problem takes the focus.
 *
 * The bounds and the messages come from the shared model
 * (`src/lib/nutritionTargets.ts`), so the form, the storage rules and the
 * estimate always agree on one set of numbers.
 */
export function NutritionProfileForm({
  profile,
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
  const [units, setUnits] = useState<Units>("metric");
  const [usInput, setUsInput] = useState<Partial<Record<Measurement, string>>>({});
  const [showMethod, setShowMethod] = useState(false);
  const ageRef = useRef<HTMLInputElement>(null);
  const heightRef = useRef<HTMLInputElement>(null);
  const weightRef = useRef<HTMLInputElement>(null);

  // The stored profile arrives a tick after the screen mounts. It replaces
  // the draft only while the person has not typed anything, so a profile
  // saved elsewhere never overwrites an edit in progress.
  useEffect(() => {
    if (!dirty) setDraft(draftFrom(profile));
  }, [profile, dirty]);

  const issueFor = (field: FieldName): string | undefined =>
    issues.find((i) => i.field === field)?.message;
  const isUS = units === "us";
  const nextProfile = profileFromDraft(draft, profile);
  const preview = estimateNutritionTargets(nextProfile);

  const update = (key: keyof Draft, value: string) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
    setIssues((prev) => prev.filter((i) => i.field !== key));
  };

  const measureValue = (key: Measurement): string => {
    if (!isUS) return draft[key];
    const metric = numberOrUndefined(draft[key]);
    return usInput[key] ?? (metric == null ? "" : String(round(metric / METRIC_PER_US_UNIT[key], 2)));
  };

  const updateMeasurement = (key: Measurement, value: string) => {
    setUsInput((values) => ({ ...values, [key]: isUS ? value : undefined }));
    update(key, isUS && value !== "" ? String(round(Number(value) * METRIC_PER_US_UNIT[key], 6)) : value);
  };

  const focusFirstIssue = (found: NutritionFieldError[]) => {
    const first = found[0];
    if (!first) return;
    const target =
      first.field === "age"
        ? ageRef.current
        : first.field === "heightCm"
          ? heightRef.current
          : weightRef.current;
    target?.focus();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const validation = validateNutritionProfile({
      age: draft.age,
      heightCm: draft.heightCm,
      weightKg: draft.weightKg,
    });
    setIssues(validation.errors);
    if (!validation.valid) {
      focusFirstIssue(validation.errors);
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
          <input
            id={`${prefix}-age`}
            ref={ageRef}
            className={`ns-input${issueFor("age") ? " ns-input-invalid" : ""}`}
            type="number"
            inputMode="numeric"
            step={1}
            min={AGE_MIN}
            max={AGE_MAX}
            value={draft.age}
            aria-invalid={issueFor("age") ? true : undefined}
            aria-describedby={issueFor("age") ? `${prefix}-age-error` : undefined}
            onChange={(e) => update("age", e.target.value)}
          />
          {issueFor("age") ? (
            <p className="ns-error" id={`${prefix}-age-error`} role="alert">
              {issueFor("age")}
            </p>
          ) : null}
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-sex`}>
            Sex for references
          </label>
          <select
            id={`${prefix}-sex`}
            className="mike-select"
            value={draft.sex}
            onChange={(e) => update("sex", e.target.value)}
          >
            <option value="">Not specified</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
          </select>
        </div>

        <div className="ns-field-wide chip-row ns-units" role="group" aria-label="Measurement units">
          <button type="button" className={`chip${!isUS ? " chip-selected" : ""}`} aria-pressed={!isUS} onClick={() => setUnits("metric")}>
            cm and kg
          </button>
          <button type="button" className={`chip${isUS ? " chip-selected" : ""}`} aria-pressed={isUS} onClick={() => setUnits("us")}>
            in and lb
          </button>
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-height`}>
            {isUS ? "Height (in)" : "Height (cm)"}
          </label>
          <input
            id={`${prefix}-height`}
            ref={heightRef}
            className={`ns-input${issueFor("heightCm") ? " ns-input-invalid" : ""}`}
            type="number"
            inputMode="decimal"
            step={0.5}
            min={isUS ? HEIGHT_IN_RANGE[0] : HEIGHT_MIN_CM}
            max={isUS ? HEIGHT_IN_RANGE[1] : HEIGHT_MAX_CM}
            value={measureValue("heightCm")}
            aria-invalid={issueFor("heightCm") ? true : undefined}
            aria-describedby={issueFor("heightCm") ? `${prefix}-height-error` : undefined}
            onChange={(e) => updateMeasurement("heightCm", e.target.value)}
          />
          {issueFor("heightCm") ? (
            <p className="ns-error" id={`${prefix}-height-error`} role="alert">
              {isUS ? `Enter a height between about ${HEIGHT_IN_RANGE.map((bound) => round(bound, 1)).join(" and ")} in.` : issueFor("heightCm")}
            </p>
          ) : null}
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-weight`}>
            {isUS ? "Weight (lb)" : "Weight (kg)"}
          </label>
          <input
            id={`${prefix}-weight`}
            ref={weightRef}
            className={`ns-input${issueFor("weightKg") ? " ns-input-invalid" : ""}`}
            type="number"
            inputMode="decimal"
            step={0.1}
            min={isUS ? WEIGHT_LB_RANGE[0] : WEIGHT_MIN_KG}
            max={isUS ? WEIGHT_LB_RANGE[1] : WEIGHT_MAX_KG}
            value={measureValue("weightKg")}
            aria-invalid={issueFor("weightKg") ? true : undefined}
            aria-describedby={issueFor("weightKg") ? `${prefix}-weight-error` : undefined}
            onChange={(e) => updateMeasurement("weightKg", e.target.value)}
          />
          {issueFor("weightKg") ? (
            <p className="ns-error" id={`${prefix}-weight-error`} role="alert">
              {isUS ? `Enter a weight between about ${WEIGHT_LB_RANGE.map((bound) => round(bound, 1)).join(" and ")} lb.` : issueFor("weightKg")}
            </p>
          ) : null}
        </div>

        <div className="ns-field ns-field-wide">
          <label className="ns-label" htmlFor={`${prefix}-activity`}>
            Activity level
          </label>
          <select
            id={`${prefix}-activity`}
            className="mike-select"
            value={draft.activity}
            onChange={(e) => update("activity", e.target.value)}
          >
            <option value="">Choose</option>
            {ACTIVITY_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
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
          How suggestions are calculated
        </button>
        <div id={`${prefix}-estimate-method`} hidden={!showMethod}>
          <p>Mike uses the Mifflin–St Jeor resting-energy equation and adjusts it for your activity level. The estimate is for weight maintenance.</p>
          <ul>
            {ACTIVITY_OPTIONS.map(({ id, label }) => (
              <li key={id}>{label} ({ACTIVITY_MULTIPLIERS[id]}×) · {ACTIVITY_GUIDE[id]}</li>
            ))}
          </ul>
          <p>The estimate allocates 20% of calories to protein, 50% to carbs, and 30% to fat. All five fields are needed to calculate targets. You can leave them blank and still log food.</p>
        </div>
      </div>
    </form>
  );
}
