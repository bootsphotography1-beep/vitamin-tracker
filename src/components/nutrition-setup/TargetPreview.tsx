import { Fragment, useEffect, useRef } from "react";
import type { NutrientId } from "../../data/nutrients";
import { haptic } from "../../lib/haptics";
import { getNutrientReference } from "../../lib/nutrientReference";
import { ageBandForAge } from "../../lib/nutritionTargets";
import "../../styles/first-meal-ring.css";

/** Three targets that move the most with age and sex, so the change is felt. */
const PREVIEW: readonly { id: NutrientId; label: string }[] = [
  { id: "vitaminD", label: "vitamin D" },
  { id: "iron", label: "iron" },
  { id: "calcium", label: "calcium" },
];

function formatAmount(value: number, unit: string): string {
  const shown = value >= 100 ? Math.round(value).toLocaleString("en-US") : String(Math.round(value * 10) / 10);
  return `${shown} ${unit}`;
}

/**
 * A live peek at the person's own targets while they answer "Make it yours".
 * Each value fills in as soon as the age (and, where the tables differ, the
 * gender) can answer for it, with a selection tick when one changes.
 */
export function TargetPreview({ age, sex }: { age: string; sex: "" | "female" | "male" }) {
  const years = Number.parseInt(age, 10);
  const ageBand = Number.isFinite(years) ? ageBandForAge(years) : null;
  const rows = PREVIEW.map(({ id, label }) => {
    if (!ageBand) return { id, label, value: null as string | null };
    const info = getNutrientReference(id, { ageBand, ...(sex ? { sex } : {}) });
    return { id, label, value: info.dri ? formatAmount(info.dri.value, String(info.dri.unit)) : null };
  });
  const signature = rows.map((row) => row.value ?? "").join("|");

  const previous = useRef(signature);
  useEffect(() => {
    if (previous.current === signature) return;
    previous.current = signature;
    if (signature.replace(/\|/g, "")) haptic("selection");
  }, [signature]);

  const hint = !ageBand ? "Add your age to see them." : !sex ? "Choose a gender for iron." : null;
  return (
    <div className="ns-target-preview" data-testid="ns-target-preview" aria-live="polite">
      <p className="ns-target-preview-title">Your daily targets</p>
      <p className="ns-target-preview-line">
        {rows.map((row, index) => (
          <Fragment key={row.id}>
            {/* Outside the no-wrap item, so the line can break between targets. */}
            {index > 0 ? <span className="ns-target-preview-sep" aria-hidden="true"> · </span> : null}
            <span className="ns-target-preview-item" data-filled={row.value ? "true" : "false"}>
              <strong key={row.value ?? "empty"}>{row.value ?? "—"}</strong> {row.label}
            </span>
          </Fragment>
        ))}
      </p>
      {hint ? <p className="ns-target-preview-hint">{hint}</p> : null}
    </div>
  );
}
