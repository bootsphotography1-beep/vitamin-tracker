/** Net carbs = total carbohydrates minus fiber. No sugar-alcohol handling (decided for v9.1).
 *
 *  Carbohydrates unknown → net carbs unknown (null), never 0. Fiber unknown → nothing to subtract, so net carbs equals
 *  total carbs. The result is never negative (a label can round fiber above carbs). Two decimals, like every other
 *  scaled amount. */
export function netCarbsOf(carbohydrates: number | null | undefined, fiber: number | null | undefined): number | null {
  if (typeof carbohydrates !== "number" || !Number.isFinite(carbohydrates)) return null;
  const fibre = typeof fiber === "number" && Number.isFinite(fiber) ? fiber : 0;
  return Math.round(Math.max(0, carbohydrates - fibre) * 100) / 100;
}
