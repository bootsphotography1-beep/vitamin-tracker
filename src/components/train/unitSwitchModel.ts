import { DEFAULT_INCREMENTS } from "../../lib/coach/rules";
import type { WeightUnit } from "../../lib/train/types";
import { convert, roundHalf } from "../../lib/train/units";
import type { Lift, Training } from "../../lib/train/workout";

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

/** One memory for the live workout, so switching back and forth in Settings
 *  never drifts the numbers on screen. */
const liveWeight = createWeightSwitcher();

/** Every weight of a live lift in the other unit: typed rows, rows accepted
 *  from a hint in the other unit, and the hints still waiting. */
export function liftInUnit(lift: Lift, from: WeightUnit, to: WeightUnit): Lift {
  return { ...lift, rows: lift.rows.map(r => ({
    ...r, unit: undefined,
    weight: liveWeight(r.id, { weight: r.weight, unit: r.unit ?? from }, to),
    ...(r.hint ? { hint: { ...r.hint, unit: to, weight: liveWeight("hint:" + r.id, r.hint, to) } } : {}),
  })) };
}

/** The weight unit is a preference: chosen in onboarding, changed in Settings.
 *  The logger has no switch of its own, so a workout in progress follows it.
 *  Saved sessions keep the unit they were logged in. */
export function trainingInUnit(data: Training, unit: WeightUnit): Training {
  const { draft, settings } = data;
  if (settings.unit === unit && (!draft || draft.unit === unit)) return data;
  return {
    ...data,
    settings: settings.unit === unit ? settings : { ...settings, unit, increments: { ...DEFAULT_INCREMENTS[unit] } },
    draft: draft && draft.unit !== unit
      ? { ...draft, unit, lifts: draft.lifts.map(l => liftInUnit(l, draft.unit, unit)) } : draft,
  };
}
