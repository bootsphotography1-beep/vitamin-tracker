import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { NUTRITION_ESTIMATE_NOTICE } from "../../lib/nutritionTargets";
import { useNutritionProfile, type NutritionProfileDraft } from "../reference/useNutritionProfile";
import { Icon } from "../ui/Icon";
import { AppleHealthActivitySection } from "./AppleHealthPanel";
import { NutritionProfileForm } from "./NutritionProfileForm";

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
 *
 * The activity level has two sources here too: the person's own choice,
 * which is what this form writes, and the level Apple Health derives from
 * their workouts. The section below says which one is in charge and lets
 * the person hand the level back to their own choice.
 */
export function NutritionProfileEditor({ onClose, onSaved }: NutritionProfileEditorProps) {
  const t = useT();
  const { profile, update, activityOverrideEnabled, appleHealthActivity } = useNutritionProfile();
  const [error, setError] = useState<string | null>(null);
  const [firstName, setFirstName] = useState(() => profile.firstName ?? "");
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const scroll = heading.current?.closest<HTMLElement>(".scroll-viewport, .desktop-main-inner");
    if (scroll) scroll.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, []);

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

  /** The first name is optional and lives beside the profile: saving it
   *  never touches the measurements, and an empty name simply clears it. */
  const saveFirstName = () => {
    const name = firstName.trim().slice(0, 40).trim();
    const message = update({ ...profile, firstName: name || undefined });
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setFirstName(name);
    onSaved?.();
  };

  return (
    <div className="tab-panel" data-testid="nutrition-profile-editor">
      <div className="screen-head">
        <h1 ref={heading} className="mike-page-title" tabIndex={-1}>{t("Nutrition profile")}</h1>
        <button
          type="button"
          className="mike-close-btn"
          data-testid="ns-profile-close"
          aria-label={t("Close")}
          onClick={onClose}
        >
          <Icon name="close" size={20} />
        </button>
      </div>

      <p className="mike-sub">
        {t("Optional. Your details stay here and are used for suggestions only.")}
      </p>

      <NutritionProfileForm
        profile={profile}
        syncedActivity={activityOverrideEnabled ? appleHealthActivity ?? undefined : undefined}
        onSubmit={save}
        submitLabel={t("Save profile")}
        error={error}
        note={<p className="ns-disclaimer">{t(NUTRITION_ESTIMATE_NOTICE)}</p>}
      />

      <AppleHealthActivitySection heading={t("Apple Health activity")} />

      <section className="ns-namefield" aria-labelledby="ns-first-name-label">
        <h2 className="ns-label" id="ns-first-name-label">{t("What should Mike call you?")}</h2>
        <p className="ns-disclaimer">{t("Optional. Your first name stays here.")}</p>
        <div className="ns-field">
          <label className="ns-sr-only" htmlFor="ns-first-name">
            {t("First name")}
          </label>
          <input
            id="ns-first-name"
            data-testid="ns-first-name-input"
            className="ns-input"
            type="text"
            autoComplete="given-name"
            autoCapitalize="words"
            autoCorrect="off"
            maxLength={40}
            placeholder={t("First name")}
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="mike-button mike-button-quiet"
          data-testid="ns-first-name-save"
          onClick={saveFirstName}
        >
          {t("Save name")}
        </button>
      </section>
    </div>
  );
}
