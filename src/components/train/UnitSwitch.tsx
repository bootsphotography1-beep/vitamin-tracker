import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import type { WeightUnit } from "../../lib/train/types";
import { unitLabel } from "../../lib/train/units";
import "./UnitSwitch.css";

/**
 * A small segmented lbs | kg control for editors (session, plan, live logger).
 * Switching converts the numbers shown so the real load stays the same; the
 * editor owns what happens to the values, this only reports the picked unit.
 * The sliding thumb glides on transform and rests under prefers-reduced-motion.
 */
export function UnitSwitch({ value, onChange, label }: {
  value: WeightUnit;
  onChange: (unit: WeightUnit) => void;
  label: string;
}) {
  const t = useT();
  const pick = (unit: WeightUnit) => { if (unit !== value) { haptic("selection"); onChange(unit); } };
  return (
    <div className="tr-unitswitch" role="radiogroup" aria-label={label}
      onKeyDown={e => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        const next = value === "kg" ? "lb" : "kg";
        pick(next);
        e.currentTarget.querySelector<HTMLButtonElement>(`[data-unit="${next}"]`)?.focus();
      }}>
      <span className="tr-unitswitch-thumb" aria-hidden="true" data-kg={value === "kg" ? "true" : "false"} />
      {(["lb", "kg"] as const).map(unit => (
        <button key={unit} type="button" role="radio" aria-checked={value === unit} data-unit={unit} tabIndex={value === unit ? 0 : -1}
          aria-label={unit === "lb" ? t("Pounds") : t("Kilograms")}
          onClick={() => pick(unit)}>
          {unitLabel(unit)}
        </button>
      ))}
    </div>
  );
}
