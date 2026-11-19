import { useState } from "react";
import { NUTRITION_ESTIMATE_NOTICE } from "../../lib/nutritionTargets";
import { useNutritionProfile, type NutritionProfileDraft } from "../reference/useNutritionProfile";
import { NutritionProfileForm } from "./NutritionProfileForm";
import "../../styles/mike-nutrition-setup.css";

export interface NutritionProfileEditorProps {
  /** Leave the editor and go back to You. */
  onClose: () => void;
  /** The profile was saved. */
  onSaved?: () => void;
}

/**
 * The editable nutrition profile (design: Nutrition setup · activity and
 * measures, in the You tab).
 *
 * It is the same profile the onboarding writes: one local profile, one
 * store, one set of bounds. The fields are optional, and the person can
 * change the exact age at any time — the adult reference band follows the
 * age, and the reference table itself is edited under "Nutrient
 * references".
 */
export function NutritionProfileEditor({ onClose, onSaved }: NutritionProfileEditorProps) {
  const { profile, update, targets } = useNutritionProfile();
  const [error, setError] = useState<string | null>(null);

  const save = (draft: NutritionProfileDraft) => {
    const message = update(draft);
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    onSaved?.();
    onClose();
  };

  return (
    <div className="tab-panel" data-testid="nutrition-profile-editor">
      <div className="screen-head">
        <p className="mike-page-title">Nutrition profile</p>
        <button type="button" className="mike-row-action" onClick={onClose}>
          Back
        </button>
      </div>

      <p className="mike-sub">
        Optional. Your details stay on this device and are used for suggestions only.
      </p>

      <NutritionProfileForm
        profile={profile}
        onSubmit={save}
        submitLabel="Save profile"
        error={error}
        note={<p className="ns-note">Optional · Your profile stays on this device.</p>}
      />

      {targets ? (
        <section className="ns-suggestion" aria-label="Suggested intake">
          <p className="ns-suggestion-label">SUGGESTED INTAKE</p>
          <p className="mike-energy-value ns-energy-value">
            {Math.round(targets.energy)} <span className="mike-energy-unit">kcal</span>
          </p>
          <p className="ns-suggestion-macros">
            Protein {Math.round(targets.protein)} g · Carbohydrate {Math.round(targets.carbohydrates)} g ·
            Total fat {Math.round(targets.totalFat)} g
          </p>
          <p className="ns-disclaimer">{NUTRITION_ESTIMATE_NOTICE}</p>
        </section>
      ) : null}
    </div>
  );
}
