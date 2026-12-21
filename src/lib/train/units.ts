import { formatNumber, t } from "../../i18n";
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
  if (!tag) return "";
  try {
    const Locale = (Intl as unknown as { Locale?: new (tag: string) => { region?: string; maximize?: () => { region?: string } } }).Locale;
    if (Locale) {
      const locale = new Locale(tag);
      // A tag without a region ("en") says nothing about the person's region;
      // only an explicit region counts, so "en" alone never means pounds.
      if (locale.region) return locale.region.toUpperCase();
      return "";
    }
  } catch {
    // Malformed tag: fall through to the manual parse.
  }
  const match = /^[a-z]{2,3}(?:[-_][A-Za-z]{4})?[-_]([A-Za-z]{2}|\d{3})(?:$|[-_])/.exec(tag);
  return match ? match[1].toUpperCase() : "";
}

/** Default unit for a region: lbs for US, LR and MM, kg everywhere else. */
export function unitForRegion(region: string): WeightUnit {
  return POUND_REGIONS.has(region.toUpperCase()) ? "lb" : "kg";
}

/**
 * The device's default weight unit, read from its locale with no permission
 * and no network. iOS hands the web view the person's region in its locale
 * tags (for example "en-US" or "en-GB").
 */
export function deviceDefaultUnit(): WeightUnit {
  return unitForRegion(deviceRegion());
}

export function deviceRegion(): string {
  const tags: string[] = [];
  try {
    if (typeof navigator !== "undefined") {
      if (Array.isArray(navigator.languages)) tags.push(...navigator.languages);
      if (navigator.language) tags.push(navigator.language);
    }
  } catch { /* No navigator: fall back to Intl. */ }
  try {
    tags.push(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch { /* Intl is always there in practice. */ }
  for (const tag of tags) {
    const region = localeRegion(tag);
    if (region) return region;
  }
  return "";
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
