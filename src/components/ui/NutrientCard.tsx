import { useId } from "react";
import type { NutrientTotal } from "../../lib/nutrition";
import { percentOfDailyValue } from "../../lib/nutrition";
import { headValue, pctLabel } from "../../lib/format";
import { NUTRIENT_COLOR } from "../../data/nutrients";

/** Labeled nutrient progress row (design: Bloom/Nutrient card).
 *  - Known: primary bar filled to % of the general Daily Value.
 *  - Unknown: "Incomplete data" text and a disabled-color stub bar.
 *  Progress is announced to screen readers via the visible text. */
export function NutrientCard({ total }: { total: NutrientTotal }) {
  const pct = percentOfDailyValue(total);
  const unknown = total.sum == null;
  const clamped = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  const id = useId();
  const color = NUTRIENT_COLOR[total.id] ?? "primary";
  const colorVar = `var(--color-${color})`;
  const softVar = `var(--color-${color}Soft)`;
  return (
    <div className="nutrient-card" data-nutrient-color={color} style={{ background: softVar }}>
      <div className="nutrient-head">
        <p className="nutrient-name" style={{ color: colorVar }}>{headValueLabel(total)}</p>
        <p className="nutrient-value" id={id}>
          {headValue(total)}
          {pct != null ? <span className="sr-only">, {pctLabel(total)} of the general daily reference</span> : <span className="sr-only">, no complete data yet</span>}
        </p>
      </div>
      <div
        className={`progress-track${unknown ? " progress-unknown" : ""}`}
        style={{ width: "100%" }}
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={unknown ? undefined : Math.round(clamped)}
        aria-valuetext={unknown ? "Incomplete data" : `${Math.round(clamped)}% of general daily reference`}
      >
        <div
          className={`progress-fill${unknown ? " progress-fill-unknown" : ""}`}
          style={{ width: unknown ? "12px" : `${Math.max(clamped, 0.8)}%`, background: unknown ? undefined : colorVar }}
        />
      </div>
    </div>
  );
}

function headValueLabel(total: NutrientTotal): string {
  return total.label;
}
