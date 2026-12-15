import { round } from "../../lib/nutrition";

export type UnitSystem = "imperial" | "metric";

const UNIT_STORAGE_KEY = "mike:unit-system:v1";
export const CM_PER_INCH = 2.54;
export const KG_PER_LB = 0.45359237;

export function loadUnitSystem(): UnitSystem {
  try {
    const raw = window.localStorage.getItem(UNIT_STORAGE_KEY);
    if (raw === "metric" || raw === "imperial") return raw;
  } catch {
    // Storage unavailable
  }
  return "imperial";
}

export function saveUnitSystem(units: UnitSystem): void {
  try {
    window.localStorage.setItem(UNIT_STORAGE_KEY, units);
  } catch {
    // Storage unavailable
  }
}

const HEIGHT_UNIT_STORAGE_KEY = "mike:height-unit:v1";

/** Height can have its own unit (You › Units): "ft and in" or centimetres. Until the person picks one it
 *  follows the unit system, so nothing changes for anyone who never opens it. */
export function loadHeightUnitSystem(): UnitSystem {
  try {
    const raw = window.localStorage.getItem(HEIGHT_UNIT_STORAGE_KEY);
    if (raw === "metric" || raw === "imperial") return raw;
  } catch {
    // Storage unavailable
  }
  return loadUnitSystem();
}

export function saveHeightUnitSystem(units: UnitSystem): void {
  try {
    window.localStorage.setItem(HEIGHT_UNIT_STORAGE_KEY, units);
  } catch {
    // Storage unavailable
  }
}

export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalInches = cm / CM_PER_INCH;
  let feet = Math.floor(totalInches / 12);
  let inches = round(totalInches - feet * 12, 1);
  if (inches >= 12) {
    feet += 1;
    inches = 0;
  }
  return { feet, inches };
}

export function feetInchesToCm(feetRaw: string, inchesRaw: string): number | undefined {
  const ftTrim = feetRaw.trim();
  const inTrim = inchesRaw.trim();
  if (ftTrim === "" && inTrim === "") return undefined;
  const ft = ftTrim === "" ? 0 : Number(ftTrim);
  const inc = inTrim === "" ? 0 : Number(inTrim);
  if (!Number.isFinite(ft) || !Number.isFinite(inc)) return Number.NaN;
  return round((ft * 12 + inc) * CM_PER_INCH, 4);
}

export function kgToLb(kg: number): number {
  return round(kg / KG_PER_LB, 1);
}

export function lbToKg(lbRaw: string): number | undefined {
  const trimmed = lbRaw.trim();
  if (trimmed === "") return undefined;
  const lb = Number(trimmed);
  if (!Number.isFinite(lb)) return Number.NaN;
  return round(lb * KG_PER_LB, 6);
}

/** Format a stored metric height (cm) in the user's chosen unit system. */
export function formatHeight(cm: number, units: UnitSystem = loadHeightUnitSystem()): string {
  if (units === "imperial") {
    const { feet, inches } = cmToFeetInches(cm);
    return `${feet} ft ${inches} in`;
  }
  return `${round(cm, 1)} cm`;
}

/** Format a stored metric weight (kg) in the user's chosen unit system. */
export function formatWeight(kg: number, units: UnitSystem = loadUnitSystem()): string {
  if (units === "imperial") {
    return `${kgToLb(kg)} lb`;
  }
  return `${round(kg, 1)} kg`;
}
