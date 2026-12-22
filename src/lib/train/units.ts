import { formatNumber, t } from "../../i18n";
import { appRegion, detectedRegion, regionFromLocaleTag } from "../region";
import { LB_TO_KG } from "./progress";
import type { TypedLoad, WeightUnit } from "./types";

/**
 * Weight units for Train (board 26, "Weight units · rules, rounding & toggle").
 *
 * - Sets store `{ amount, unit }` exactly as typed. Nothing here rewrites a
 *   stored set: every function returns a new value for display.
 * - Single set loads, suggestions and weight PRs round to the nearest 0.5.
 * - Totals (set volume, session and weekly volume) convert every set at full
 *   precision first, then round the sum to a whole number.
 * - A value shown in the other unit than it was logged in is marked
 *   `approx` (shown with ≈) and `loggedIn` ("logged in kg").
 * - PRs compare in kg (`toKg` in progress.ts), never in the display unit.
 */

/** Regions that measure body weight in pounds: the US, Liberia and Myanmar. */
export const POUND_REGIONS = new Set(["US", "LR", "MM"]);

/** The region part of a BCP 47 locale tag, or "" when it has none. */
export function localeRegion(tag: string | undefined | null): string {
  return regionFromLocaleTag(tag);
}

/** Default unit for a region: lbs for US, LR and MM, kg everywhere else. */
export function unitForRegion(region: string): WeightUnit {
  return POUND_REGIONS.has(region.toUpperCase()) ? "lb" : "kg";
}

/**
 * The app's default weight unit: the manual region override when one is set,
 * otherwise the device's locale, exactly as before. A unit the person chose
 * (stored on the training settings) always wins over this default.
 */
export function deviceDefaultUnit(): WeightUnit {
  return unitForRegion(appRegion());
}

export function deviceRegion(): string {
  return detectedRegion();
}

/** The train unit follow rule, as a pure decision. Train's unit is stored at
 *  first run with no record of whether the person chose it, so when the region
 *  changes the stored unit moves to the new region's default ONLY while it
 *  still equals the old region's default; anything else is treated as an
 *  explicit choice and kept. Returns the unit to move to, or null when the
 *  stored unit stays. Logged sets are never converted. */
export function followedUnitForRegionChange(
  stored: WeightUnit,
  oldRegion: string,
  newRegion: string,
): WeightUnit | null {
  if (oldRegion === newRegion) return null;
  if (stored !== unitForRegion(oldRegion)) return null;
  const next = unitForRegion(newRegion);
  return next === stored ? null : next;
}

/** Label shown after an amount: "kg" or "lbs". */
export function unitLabel(unit: WeightUnit): string {
  return unit === "kg" ? "kg" : "lbs";
}

/** Convert an amount between units at full precision. */
export function convert(amount: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return amount;
  return to === "kg" ? amount * LB_TO_KG : amount / LB_TO_KG;
}

/** Nearest 0.5, with float noise removed. 30 kg → 66 lbs; 28 kg → 61.5 lbs. */
export function roundHalf(value: number): number {
  return Math.round(Math.round(value * 2 * 1e6) / 1e6) / 2;
}

/** Nearest whole number for totals. */
export function roundWhole(value: number): number {
  return Math.round(Math.round(value * 1e6) / 1e6);
}

/** "61.5", "66", "1,250": no trailing .0, grouped thousands. */
export function formatAmount(value: number): string {
  return formatNumber(value, { maximumFractionDigits: 1, minimumFractionDigits: 0 });
}

export interface DisplayLoad {
  /** Rounded amount in the display unit. */
  amount: number;
  unit: WeightUnit;
  /** True when the set was logged in the other unit and converted for display. */
  approx: boolean;
  /** The unit the set was logged in, for "logged in kg". */
  loggedIn: WeightUnit;
  /** "≈66 lbs" or "30 kg". */
  text: string;
}

/** One set's load for display. The stored load is never changed. */
export function displayLoad(load: TypedLoad, unit: WeightUnit): DisplayLoad {
  const approx = load.unit !== unit;
  const amount = approx ? roundHalf(convert(load.amount, load.unit, unit)) : load.amount;
  return {
    amount, unit, approx, loggedIn: load.unit,
    text: approx
      ? t("≈{amount} {unit}", { amount: formatAmount(amount), unit: unitLabel(unit) })
      : t("{amount} {unit}", { amount: formatAmount(amount), unit: unitLabel(unit) }),
  };
}

/** "logged in kg" note for converted values, or "" when nothing was converted. */
export function loggedInNote(units: Iterable<WeightUnit>, display: WeightUnit): string {
  const other = new Set<WeightUnit>();
  for (const u of units) if (u !== display) other.add(u);
  if (!other.size) return "";
  const list = [...other].map(unitLabel);
  if (list.length === 1) return t("logged in {unit}", { unit: list[0] });
  return t("logged in {first} and {second}", { first: list[0], second: list[1] });
}

/** A kg basis value (PRs, volumes in progress.ts) shown in the display unit as a single load. */
export function kgToDisplayHalf(kg: number, unit: WeightUnit): number {
  return roundHalf(convert(kg, "kg", unit));
}

/** A kg basis total shown in the display unit, whole number. */
export function kgToDisplayWhole(kg: number, unit: WeightUnit): number {
  return roundWhole(convert(kg, "kg", unit));
}

/** Sum of loads × reps, each set converted at full precision before summing. */
export function volumeIn(sets: readonly { load: TypedLoad | null; reps: number }[], unit: WeightUnit): number {
  let total = 0;
  for (const s of sets) if (s.load) total += convert(s.load.amount, s.load.unit, unit) * s.reps;
  return total;
}
