import type { WeightUnit } from "../../lib/train/types";
import { convert, roundHalf } from "../../lib/train/units";

/** A typed weight and the unit it was typed in. */
export interface TypedWeight { weight: string; unit: WeightUnit }

function shownIn(base: TypedWeight, unit: WeightUnit): string {
  if (base.unit === unit) return base.weight;
  const amount = Number(base.weight.replace(",", "."));
  return Number.isFinite(amount) && amount > 0 ? String(roundHalf(convert(amount, base.unit, unit))) : base.weight;
}

/** Remembers what was typed for each set, so switching lbs → kg → lbs brings
 *  back the exact number instead of a rounded copy of a rounded copy. */
export function createWeightSwitcher() {
  const typed = new Map<string, TypedWeight>();
  return (id: string, current: TypedWeight, to: WeightUnit): string => {
    if (!current.weight || current.unit === to) return current.weight;
    let base = typed.get(id);
    // Retyped since the last switch: what is on screen is the new original.
    if (!base || shownIn(base, current.unit) !== current.weight) {
      base = current;
      typed.set(id, base);
    }
    return shownIn(base, to);
  };
}
