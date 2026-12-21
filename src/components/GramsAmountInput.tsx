import { useId, useRef } from "react";
import { useT } from "../i18n";
import { haptic } from "../lib/haptics";
import "../styles/food-logging-v3.css";

export interface GramsAmountInputProps {
  /** The accessible name, e.g. "Amount (g)". */
  label: string;
  /** The typed amount, kept as the person typed it. */
  value: string;
  /** The validation message for the current value, or null when it is valid. */
  error?: string | null;
  /** The largest amount the field accepts, in grams. */
  max: number;
  /** Fires on every keystroke so the nutrition preview updates live. */
  onChange: (value: string) => void;
}

/** A typed gram amount: one large serif figure with its unit. The keypad is the
 *  decimal pad, the text is selected on focus, and a commit (blur or Enter)
 *  buzzes light when the amount is valid and warning when it is not. */
export function GramsAmountInput({ label, value, error, max, onChange }: GramsAmountInputProps) {
  const t = useT();
  const errorId = useId();
  const changed = useRef(false);
  const number = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(number) && number > 0 && number <= max;

  const commit = () => {
    if (!changed.current) return;
    changed.current = false;
    haptic(error || !valid ? "warning" : "light");
  };

  return (
    <div className="grams-amount" data-testid="grams-amount">
      <label className="grams-amount-field">
        <span className="grams-amount-caption" aria-hidden="true">{t("Amount")}</span>
        <span className="grams-amount-row">
          <input
            type="text"
            role="spinbutton"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            className="grams-amount-input"
            data-testid="grams-amount-input"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={max}
            aria-valuenow={valid ? number : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            value={value}
            onFocus={(event) => {
              changed.current = false;
              event.currentTarget.select();
            }}
            onChange={(event) => {
              changed.current = true;
              onChange(event.target.value);
            }}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
          />
          <span className="grams-amount-unit" aria-hidden="true">g</span>
        </span>
      </label>
      {error ? <p className="field-error grams-amount-error" id={errorId} role="alert">{error}</p> : null}
    </div>
  );
}
