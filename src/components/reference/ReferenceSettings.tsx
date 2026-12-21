import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  DRI_SOURCE,
  cleanProfile,
  type AgeBand,
  type NutritionProfile,
  type ReferenceSex,
} from "../../lib/nutrientReference";
import { ACTIVITY_OPTIONS, ageBandForAge } from "../../lib/nutritionTargets";
import { formatHeight, formatWeight, loadUnitSystem } from "../nutrition-setup/units";
import { AGE_BAND_OPTIONS, SEX_OPTIONS } from "./referenceState";
import { MikeSelect } from "../ui/MikeSelect";
import { t, useT } from "../../i18n";

export interface ReferenceSettingsProps {
  /** The stored profile the settings start from. */
  profile: NutritionProfile;
  /** Persist a new profile. Returns an error message, or null on success. */
  onSave: (profile: NutritionProfile) => string | null;
  /** Leave the reference settings and go back. */
  onClose: () => void;
}

/** The reference part of the profile: the table, the band and the choice
 *  between the published DRI table and the general FDA Daily Values. */
interface ReferenceDraft {
  /** The published table the person chose. It is kept even while the
   *  general Daily Values are in charge, so the choice is never lost. */
  sex: "" | ReferenceSex;
  ageBand: "" | AgeBand;
  /** The general FDA Daily Values are in charge. */
  general: boolean;
}

function draftFrom(profile: NutritionProfile): ReferenceDraft {
  return {
    sex: profile.sex ?? "",
    ageBand: profile.ageBand ?? "",
    general: profile.referenceMode === "general",
  };
}

/** True when the profile carries any of the personalized energy fields. */
function hasEnergyProfile(profile: NutritionProfile): boolean {
  return (
    profile.age != null ||
    profile.heightCm != null ||
    profile.weightKg != null ||
    profile.activity != null ||
    profile.calorieMode === "manual"
  );
}

/** A short, honest summary of the energy profile that is being kept. */
function energySummary(profile: NutritionProfile): string {
  const units = loadUnitSystem();
  const parts: string[] = [];
  if (profile.age != null) parts.push(t("age {age}", { age: profile.age }));
  if (profile.heightCm != null) parts.push(formatHeight(profile.heightCm, units));
  if (profile.weightKg != null) parts.push(formatWeight(profile.weightKg, units));
  const activity = ACTIVITY_OPTIONS.find((o) => o.id === profile.activity)?.label;
  if (activity) parts.push(t(activity).toLowerCase());
  if (profile.calorieMode === "manual" && profile.manualCalories != null) parts.push(t("{calories} kcal a day (your goal)", { calories: profile.manualCalories.toLocaleString("en-US") }));
  return parts.join(", ");
}

/** Nutrient reference settings (design: Nutrient references).
 *
 *  Local and optional: the adult age range and the female/male DRI table.
 *  Both are stored on this device only, and the general FDA Daily Values
 *  stay available at any time.
 *
 *  The reference table and the ENERGY profile are independent. Switching
 *  back to the general Daily Values keeps the age, the height, the weight
 *  and the activity level: only the published table is put aside. The one
 *  exception is a profile with no personalized fields at all, where the
 *  earlier behaviour — clearing the whole profile — is kept.
 *
 *  An exact age owns the age band: the band follows the age, and the age
 *  itself is changed in the nutrition profile. */
export function ReferenceSettings({ profile, onSave, onClose }: ReferenceSettingsProps) {
  const t = useT();
  const [draft, setDraft] = useState<ReferenceDraft>(() => draftFrom(profile));
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Always open at the top of the screen so the heading and Back control are
  // immediately visible even when opened from deep in You at large text sizes.
  // Only THIS screen's own nearest scroll container is reset: this screen can
  // be portalled over another page (Micros -> Edit inside the pushed Charts
  // detail), and zeroing every `.scroll-viewport` on the document would also
  // throw away the scroll position of the page living underneath.
  useLayoutEffect(() => {
    const scroller = headingRef.current?.closest<HTMLElement>(
      ".chart-detail-body, .scroll-viewport, .desktop-main-inner",
    );
    if (scroller) scroller.scrollTop = 0;
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  // A stored profile always wins over the draft, so the screen opens on
  // what is actually saved.
  useEffect(() => {
    setDraft(draftFrom(profile));
  }, [profile]);

  const exactAge = typeof profile.age === "number" ? profile.age : null;
  const derivedBand = exactAge != null ? ageBandForAge(exactAge) : null;
  const bandValue: "" | AgeBand = exactAge != null ? (derivedBand ?? "") : draft.ageBand;
  const energyKept = hasEnergyProfile(profile);

  const persist = (next: NutritionProfile) => {
    const message = onSave(next);
    if (message) {
      setError(message);
      return false;
    }
    setError(null);
    onClose();
    return true;
  };

  const save = () => {
    const next = cleanProfile({
      // The energy profile is carried over untouched.
      ...profile,
      sex: draft.sex || undefined,
      ageBand: draft.ageBand || undefined,
      referenceMode: draft.general ? "general" : undefined,
    });
    persist(next);
  };

  const useGeneralDailyValues = () => {
    if (!energyKept) {
      // A profile with no personalized fields keeps the earlier behaviour:
      // the whole profile is cleared.
      persist({});
      return;
    }
    // Only the published table is put aside. The age, the height, the
    // weight and the activity level stay exactly as they are, and the
    // table can be picked again at any time.
    persist(cleanProfile({ ...profile, referenceMode: "general" }));
  };

  return (
    <div className="tab-panel mike-enter" data-testid="reference-settings">
      <div className="screen-head">
        <h1 ref={headingRef} tabIndex={-1} className="mike-page-title">{t("Nutrient references")}</h1>
        <button type="button" className="mike-row-action" style={{ minHeight: 44 }} onClick={onClose}>
          {t("Back")}
        </button>
      </div>

      <p className="mike-sub">
        {t("Choose the age range and reference table you want to use. Both are optional and saved here.")}
      </p>

      <div className="mike-field">
        <label className="mike-field-label" htmlFor="reference-age">
          {t("Age range")}
        </label>
        <MikeSelect
          id="reference-age"
          ariaLabel={t("Age range")}
          value={bandValue}
          disabled={exactAge != null}
          options={[
            { value: "", label: t("No age range") },
            ...AGE_BAND_OPTIONS.map((o) => ({ value: o.id, label: t(o.label) })),
          ]}
          onChange={(next) =>
            setDraft((prev) => ({
              ...prev,
              ageBand: next ? (next as AgeBand) : "",
            }))
          }
        />
        {exactAge != null ? (
          <p className="mike-note">
            {t("Your exact age ({age}) sets this range. Change your age under Nutrition profile.", { age: exactAge })}
          </p>
        ) : null}
      </div>

      <div className="mike-field">
        <label className="mike-field-label" htmlFor="reference-table">
          {t("Reference table")}
        </label>
        <MikeSelect
          id="reference-table"
          ariaLabel={t("Reference table")}
          value={draft.general ? "" : draft.sex}
          options={[
            { value: "", label: t("General FDA Daily Values") },
            ...SEX_OPTIONS.map((o) => ({
              value: o.id,
              label: t("DRI · Adult {sex}", { sex: t(o.label).toLowerCase() }),
            })),
          ]}
          onChange={(value) => {
            setDraft((prev) => ({
              ...prev,
              // Choosing the general Daily Values puts the published table
              // aside but keeps the choice; choosing a table brings it back.
              sex: value ? (value as ReferenceSex) : prev.sex,
              general: value === "",
            }));
          }}
        />
      </div>

      {energyKept ? (
        <p className="mike-note">
          {t("Your nutrition profile is kept: {summary}. Change it under Nutrition profile.", { summary: energySummary(profile) })}
        </p>
      ) : null}

      <p className="mike-note">
        {t.rich("Mike uses published adult reference values when you select both fields. You can switch back to FDA Daily Values at any time. <a>Reference sources</a>", {
          a: (s) => <a href={DRI_SOURCE.url} className="mike-inline-link">{s}</a>,
        })}
      </p>

      {error ? (
        <p className="fm-error" role="alert">
          {t(error)}
        </p>
      ) : null}

      <div className="fm-actions">
        <button type="button" className="mike-button mike-button-full" onClick={save}>
          {t("Save references")}
        </button>
        <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={useGeneralDailyValues}>
          {t("Use general Daily Values")}
        </button>
        <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={onClose}>
          {t("Back")}
        </button>
      </div>

    </div>
  );
}
