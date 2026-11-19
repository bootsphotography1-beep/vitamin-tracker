import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { NutritionProfile, ReferenceSex } from "../../lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  validateNutritionProfile,
  type NutritionFieldError,
} from "../../lib/nutritionTargets";
import type { NutritionProfileDraft } from "../reference/useNutritionProfile";
import "../../styles/mike-nutrition-setup.css";

export interface NutritionProfileFormProps {
  /** The stored profile the fields start from. */
  profile: NutritionProfile;
  /** Called with the validated profile when the person continues. */
  onSubmit: (draft: NutritionProfileDraft) => void;
  /** The label on the primary action. */
  submitLabel?: string;
  /** Extra actions under the primary action (the onboarding "Skip for now"). */
  secondary?: ReactNode;
  /** A note shown between the fields and the actions. */
  note?: ReactNode;
  /** A storage or other failure, shown above the actions. */
  error?: string | null;
  /** A stable id prefix for the fields (defaults to a generated one). */
  idPrefix?: string;
}

type FieldName = "age" | "heightCm" | "weightKg";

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

  const update = (key: keyof Draft, value: string) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
    setIssues((prev) => prev.filter((i) => i.field !== key));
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

    const next: NutritionProfileDraft = {
      // The reference fields (sex, age band, general mode) are kept: the
      // energy profile and the reference table are independent.
      ...profile,
      sex: (draft.sex === "female" || draft.sex === "male" ? (draft.sex as ReferenceSex) : undefined),
      age: numberOrUndefined(draft.age),
      heightCm: numberOrUndefined(draft.heightCm),
      weightKg: numberOrUndefined(draft.weightKg),
      activity: (ACTIVITY_OPTIONS.some((o) => o.id === draft.activity)
        ? draft.activity
        : undefined) as NutritionProfileDraft["activity"],
    };
    onSubmit(next);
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
            <option value="">Choose</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
          </select>
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-height`}>
            Height (cm)
          </label>
          <input
            id={`${prefix}-height`}
            ref={heightRef}
            className={`ns-input${issueFor("heightCm") ? " ns-input-invalid" : ""}`}
            type="number"
            inputMode="decimal"
            step={0.5}
            min={HEIGHT_MIN_CM}
            max={HEIGHT_MAX_CM}
            value={draft.heightCm}
            aria-invalid={issueFor("heightCm") ? true : undefined}
            aria-describedby={issueFor("heightCm") ? `${prefix}-height-error` : undefined}
            onChange={(e) => update("heightCm", e.target.value)}
          />
          {issueFor("heightCm") ? (
            <p className="ns-error" id={`${prefix}-height-error`} role="alert">
              {issueFor("heightCm")}
            </p>
          ) : null}
        </div>

        <div className="ns-field">
          <label className="ns-label" htmlFor={`${prefix}-weight`}>
            Weight (kg)
          </label>
          <input
            id={`${prefix}-weight`}
            ref={weightRef}
            className={`ns-input${issueFor("weightKg") ? " ns-input-invalid" : ""}`}
            type="number"
            inputMode="decimal"
            step={0.1}
            min={WEIGHT_MIN_KG}
            max={WEIGHT_MAX_KG}
            value={draft.weightKg}
            aria-invalid={issueFor("weightKg") ? true : undefined}
            aria-describedby={issueFor("weightKg") ? `${prefix}-weight-error` : undefined}
            onChange={(e) => update("weightKg", e.target.value)}
          />
          {issueFor("weightKg") ? (
            <p className="ns-error" id={`${prefix}-weight-error`} role="alert">
              {issueFor("weightKg")}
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
    </form>
  );
}
