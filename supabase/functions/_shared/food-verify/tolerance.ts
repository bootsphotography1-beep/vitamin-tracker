import type { SourceRecord, SubmittedFood } from "./types.ts";

export type MacroCheck = { ok: true; userPer100g: Record<string, number> } | { ok: false; reason: "missing_macros" | "inconsistent_input" | "macros_differ" };
const CORE = ["energy", "protein", "carbohydrates", "totalFat"] as const;

export function toPer100g(perServing: Record<string, number | null | undefined>, servingGrams: number): Record<string, number> | null {
  if (!Number.isFinite(servingGrams) || servingGrams <= 0) return null;
  const result: Record<string, number> = {};
  for (const key of CORE) {
    const value = perServing[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    result[key] = value * 100 / servingGrams;
  }
  return result;
}

export function sourceHasCompleteMacros(source: SourceRecord): boolean {
  return CORE.every((key) => typeof source.per100g[key] === "number" && Number.isFinite(source.per100g[key]!));
}

export function checkMacros(submitted: SubmittedFood, source: SourceRecord): MacroCheck {
  const user = toPer100g(submitted.perServing, submitted.servingGrams);
  if (!user) return { ok: false, reason: "missing_macros" };
  const atwater = user.protein * 4 + user.carbohydrates * 4 + user.totalFat * 9;
  if (Math.abs(atwater - user.energy) / Math.max(user.energy, 1) > 0.25) return { ok: false, reason: "inconsistent_input" };
  if (!sourceHasCompleteMacros(source)) return { ok: false, reason: "missing_macros" };
  const tolerance = (key: typeof CORE[number], value: number) => key === "energy" ? Math.max(Math.abs(value) * 0.1, 10) : Math.max(Math.abs(value) * 0.15, 1.5);
  for (const key of CORE) {
    const diff = Math.abs(user[key] - source.per100g[key]!);
    if (diff > tolerance(key, user[key])) return { ok: false, reason: "macros_differ" };
  }
  return { ok: true, userPer100g: user };
}
