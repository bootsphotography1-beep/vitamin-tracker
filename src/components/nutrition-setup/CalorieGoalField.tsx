import { useT } from "../../i18n";
import { CALORIE_MODES, MANUAL_CALORIES_MAX, MANUAL_CALORIES_MIN, type CalorieMode } from "../../lib/nutritionTargets";
import { groupThousands } from "../../lib/format";
import { Icon } from "../ui/Icon";

export interface CalorieGoalFieldProps {
  /** A stable id prefix for the field (the radio group and the input). */
  idPrefix: string;
  mode: CalorieMode;
  /** What the person typed for the manual goal, kept as text. */
  value: string;
  onModeChange: (mode: CalorieMode) => void;
  onValueChange: (value: string) => void;
  /** The inline validation message for the manual number, or null. */
  error?: string | null;
  /** The automatic estimate, shown as a hint while it is available. */
  autoEnergy?: number | null;
  /** Extra test-id prefix so both entry points can be told apart. */
  testIdPrefix?: string;
}

/**
 * The calorie goal choice shared by onboarding and Settings: Automatic (the
 * activity-adjusted estimate) or Manual (the person's own whole number of
 * daily kcal). It reuses the existing radio-card and input styles.
 */
export function CalorieGoalField({
  idPrefix,
  mode,
  value,
  onModeChange,
  onValueChange,
  error,
  autoEnergy,
  testIdPrefix = "ns-calorie",
}: CalorieGoalFieldProps) {
  const t = useT();
  const labelId = `${idPrefix}-calorie-mode-label`;
  const inputId = `${idPrefix}-calorie-manual`;
  const errorId = `${inputId}-error`;
  const noteId = `${inputId}-note`;
  return (
    <div className="ns-field ns-field-wide" data-testid={`${testIdPrefix}-field`}>
      <span className="ns-label" id={labelId}>
        {t("Daily calories")}
      </span>
      <div className="ns-choice-stack" role="radiogroup" aria-labelledby={labelId}>
        {CALORIE_MODES.map((option) => {
          const selected = mode === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`${testIdPrefix}-mode-${option.id}`}
              className={`ns-choice-card ns-choice-card--stacked${selected ? " is-selected" : ""}`}
              onClick={() => onModeChange(option.id)}
            >
              <span className="ns-choice-copy">
                <span className="ns-choice-title">{option.label}</span>
                <span className="ns-choice-hint">
                  {option.id === "auto" && autoEnergy != null
                    ? t("{hint} · now {kcal} kcal", { hint: option.hint, kcal: groupThousands(autoEnergy) })
                    : option.hint}
                </span>
              </span>
              <span className="ns-choice-check" aria-hidden="true">
                <Icon name="check" size={16} />
              </span>
            </button>
          );
        })}
      </div>
      {mode === "manual" ? (
        <div className="ns-field">
          <label className="ns-label" htmlFor={inputId}>
            {t("Your daily calories (kcal)")}
          </label>
          <div className="ns-input-unit-wrap">
            <input
              id={inputId}
              data-testid={`${testIdPrefix}-manual-input`}
              className={`ns-input ns-input-with-unit${error ? " ns-input-invalid" : ""}`}
              type="number"
              inputMode="numeric"
              placeholder="2100"
              min={MANUAL_CALORIES_MIN}
              max={MANUAL_CALORIES_MAX}
              step={1}
              value={value}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${errorId} ${noteId}` : noteId}
              onChange={(event) => onValueChange(event.target.value)}
            />
            <span className="ns-input-unit" aria-hidden="true">kcal</span>
          </div>
          {error ? (
            <p className="ns-error" id={errorId} role="alert" data-testid={`${testIdPrefix}-manual-error`}>
              {error}
            </p>
          ) : null}
          <p className="ns-disclaimer" id={noteId}>
            {t("This goal stays the same when your weight or activity changes.")}
          </p>
        </div>
      ) : null}
    </div>
  );
}
