import "../styles/mike-time-field.css";
import { joinTime12h, splitTime12h } from "../lib/localTime";

const hours = Array.from({ length: 12 }, (_, i) => i + 1);
const minutes = Array.from({ length: 60 }, (_, i) => i);

export function Time12hField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const parsed = splitTime12h(value);
  const hour12 = parsed?.hour12 ?? 12;
  const minute = parsed?.minute ?? 0;
  const period = parsed?.period ?? "AM";

  const emit = (h: number, m: number, p: "AM" | "PM") => {
    const next = joinTime12h(h, m, p);
    if (next) onChange(next);
  };

  return (
    <div className={`mike-time-field${disabled ? " mike-time-field--disabled" : ""}`} role="group" aria-label={label}>
      <select
        className="mike-time-field__select"
        aria-label={`${label} hour`}
        value={hour12}
        disabled={disabled}
        onChange={(e) => emit(Number(e.target.value), minute, period)}
      >
        {hours.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span aria-hidden="true">:</span>
      <select
        className="mike-time-field__select"
        aria-label={`${label} minute`}
        value={minute}
        disabled={disabled}
        onChange={(e) => emit(hour12, Number(e.target.value), period)}
      >
        {minutes.map((m) => (
          <option key={m} value={m}>
            {String(m).padStart(2, "0")}
          </option>
        ))}
      </select>
      <div
        className="mike-time-field__period"
        role="radiogroup"
        aria-label={`${label} period`}
        onKeyDown={(event) => {
          if (disabled || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          const next = period === "AM" ? "PM" : "AM";
          event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="false"]')?.focus();
          emit(hour12, minute, next);
        }}
      >
        {(["AM", "PM"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={period === p}
            tabIndex={period === p ? 0 : -1}
            disabled={disabled}
            onClick={() => emit(hour12, minute, p)}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
