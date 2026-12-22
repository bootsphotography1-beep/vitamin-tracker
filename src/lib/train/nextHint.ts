import type { NextTarget } from "./types";
import { convert } from "./units";
import type { Hint } from "./workout";

/**
 * Turns last time's values into the next target, one set at a time.
 *
 * Only a step up changes a hint: more weight once every set reached the top of
 * its range, or a rep where a set fell short of the target. After pain, on a
 * first try, or when the plan would ease off, last time's values stay.
 */
export function nextHint(last: Hint | undefined, target: NextTarget | null): Hint | undefined {
  if (!last?.reps || !target) return last;
  const load = target.load && last.weight ? convert(target.load.amount, target.load.unit, last.unit) : null;
  if (target.reason === "add-load") {
    // Lighter back-off sets keep their own weight.
    if (load == null || !target.load) return last;
    const from = Number(last.weight);
    if (from >= load || from < load * .9) return last;
    return { weight: target.load.unit === last.unit ? String(target.load.amount) : String(Math.round(load * 2) / 2), unit: last.unit, reps: String(target.reps.min) };
  }
  if (target.reason === "add-reps" && +last.reps < target.reps.min) return { ...last, reps: String(target.reps.min) };
  return last;
}
/** True when the shown hint asks for more than last time. */
export function isStepUp(last: Hint | undefined, next: Hint | undefined): boolean {
  return !!last && !!next && (last.weight !== next.weight || last.reps !== next.reps);
}
