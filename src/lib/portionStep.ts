import { servingQuantity } from "./servingQuantity";
import { GRAMS_UNIT_VALUE } from "./portionUnits";

/** How far one tap of − or + moves the amount: 10 g or 10 ml (1 at a time up to 10), a quarter pound or cup, half of
 *  anything else. The amount lands on a round step (185 g goes to 190 or 180), so a typed value never drags its odd
 *  digits along. */
function stepOf(unitId: string, amount: number, direction: 1 | -1): number {
  if (unitId === GRAMS_UNIT_VALUE || unitId === "__unit:ml__") {
    return amount < 10 || (direction === -1 && amount === 10) ? 1 : 10;
  }
  return unitId === "__unit:cup__" || unitId === "__unit:lb__" ? 0.25 : 0.5;
}

/** The amount after one tap, as the field shows it, or null when there is nowhere to go (zero, or past the limit). */
export function nudgeAmount(raw: string, unitId: string, direction: 1 | -1, max: number): string | null {
  const typed = servingQuantity(raw);
  const amount = raw.trim() === "" || !Number.isFinite(typed) || typed < 0 ? 0 : typed;
  const step = stepOf(unitId, amount, direction);
  // A hair of tolerance keeps 0.1 + 0.2 style remainders from counting as a step of their own.
  const next = direction === 1 ? (Math.floor(amount / step + 1e-6) + 1) * step : (Math.ceil(amount / step - 1e-6) - 1) * step;
  if (next <= 0) return null;
  if (direction === 1 && next > max) return null;
  return String(Math.round(next * 100) / 100);
}
