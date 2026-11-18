// Input validation helpers for backend writes. Pure functions, no I/O.

export function isPositiveFinite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

export function isValidLocalDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function isValidTimezone(s: unknown): s is string {
  // Structural check only; server should verify against IANA list when available.
  return typeof s === "string" && s.length > 0 && !s.includes("\n");
}

export function isValidMeal(s: unknown): s is "breakfast" | "lunch" | "dinner" | "snacks" {
  return s === "breakfast" || s === "lunch" || s === "dinner" || s === "snacks";
}

export function isNonEmptyString(s: unknown, max = 200): s is string {
  return typeof s === "string" && s.trim().length > 0 && s.length <= max;
}

export function validateDiaryEntryInput(input: {
  clientEntryId?: unknown;
  grams?: unknown;
  meal?: unknown;
  localDate?: unknown;
  timezone?: unknown;
}): string[] {
  const errors: string[] = [];
  if (!isNonEmptyString(input.clientEntryId)) errors.push("clientEntryId required");
  if (!isPositiveFinite(input.grams)) errors.push("grams must be a positive finite number");
  if (!isValidMeal(input.meal)) errors.push("meal invalid");
  if (!isValidLocalDate(input.localDate)) errors.push("localDate invalid");
  if (!isValidTimezone(input.timezone)) errors.push("timezone invalid");
  return errors;
}

export function validateCustomFoodInput(input: {
  name?: unknown;
  servingGrams?: unknown;
  servingLabel?: unknown;
}): string[] {
  const errors: string[] = [];
  if (!isNonEmptyString(input.name)) errors.push("name required");
  if (!isPositiveFinite(input.servingGrams)) errors.push("servingGrams must be positive finite");
  if (!isNonEmptyString(input.servingLabel)) errors.push("servingLabel required");
  return errors;
}