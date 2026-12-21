import { msg } from "../i18n";
import { parseAmount, servingGramsOf, type FormRow } from "./customFoodForm";
import type { CustomFoodDraft } from "./labelOcr";
import { availableCarbsG, kcalToKj, sodiumMgToSaltG, type LabelRegion } from "./labelRegion";

export function labelDefaults(draft: CustomFoodDraft, region: LabelRegion) {
  const international = usesAvailableCarbs(region);
  // Don't reinterpret an existing column until the serving has a weight.
  const locked = basisLocked(draft);
  return {
    labelRegion: region,
    labelBasis: locked ? draft.labelBasis ?? "serving" : international && !draft.supplement ? "100" : "serving",
    labelEnergy: international ? "kJ" : "kcal",
  } as const;
}

type Entry = ReturnType<typeof labelDefaults>;

export function basisLocked(draft: CustomFoodDraft) {
  return !servingGramsOf(draft) && Object.keys(draft.values).length > 0;
}

export function labelEntry(draft: CustomFoodDraft, fallback: LabelRegion): Entry {
  const defaults = labelDefaults(draft, draft.labelRegion ?? fallback);
  return {
    ...defaults,
    labelBasis: draft.labelBasis ?? defaults.labelBasis,
    labelEnergy: draft.labelEnergy ?? defaults.labelEnergy,
  };
}

export function usesAvailableCarbs(region: LabelRegion) {
  return region === "EU" || region === "AU";
}

export function labelRow(row: FormRow, entry: Entry): FormRow {
  const region = entry.labelRegion;
  if (row.id === "energy" && entry.labelEnergy === "kJ") return { ...row, label: msg("Energy"), unit: "kJ" };
  if (row.id === "sodium" && region === "EU") return { ...row, label: msg("Salt"), unit: "g" };
  if (row.id === "carbohydrates" && usesAvailableCarbs(region)) return { ...row, label: msg("Available carbs") };
  if (row.id === "fiber" && region !== "US") return { ...row, label: msg("Fibre") };
  if (row.id === "sugar" && region !== "US") return { ...row, label: region === "CA" ? msg("Sugars / Sucres") : msg("Sugars") };
  return row;
}

// An empty serving is invalid at save time. While typing a weight, keep the
// per-100 column intact even through the intermediate empty string.
function factor(draft: CustomFoodDraft, entry: Entry) {
  return entry.labelBasis === "100" ? (servingGramsOf(draft) || 100) / 100 : 1;
}

function numberText(value: number, precision = 14) {
  return String(Number(value.toPrecision(precision)));
}

/** Project from canonical per-serving values. Switching columns never writes rounded display values back. */
export function labelValues(draft: CustomFoodDraft, entry: Entry) {
  const scale = factor(draft, entry);
  const result = { ...draft.values };
  for (const [id, text] of Object.entries(draft.values)) {
    const amount = parseAmount(text);
    if (amount === null) continue;
    let value = amount;
    if (id === "energy" && entry.labelEnergy === "kJ") value = kcalToKj(amount);
    if (id === "sodium" && entry.labelRegion === "EU") value = sodiumMgToSaltG(amount);
    if (id === "carbohydrates" && usesAvailableCarbs(entry.labelRegion)) {
      value = availableCarbsG(amount, parseAmount(draft.values.fiber)) ?? 0;
    }
    if (scale !== 1 || value !== amount) result[id] = numberText(value / scale, 7);
  }
  return result;
}

export function editLabelValue(draft: CustomFoodDraft, entry: Entry, id: string, raw: string) {
  const values = { ...draft.values };
  const text = raw.replace(",", ".");
  const amount = parseAmount(text);
  if (!text.trim()) delete values[id];
  else if (amount === null) values[id] = text;
  else {
    let value = amount * factor(draft, entry);
    if (id === "energy" && entry.labelEnergy === "kJ") value /= 4.184;
    if (id === "sodium" && entry.labelRegion === "EU") value *= 400;
    if (id === "carbohydrates" && usesAvailableCarbs(entry.labelRegion)) value += parseAmount(values.fiber) ?? 0;
    values[id] = numberText(value);
  }
  if (id === "fiber" && usesAvailableCarbs(entry.labelRegion)) {
    const available = availableCarbsG(parseAmount(draft.values.carbohydrates), parseAmount(draft.values.fiber));
    if (available !== null) values.carbohydrates = numberText(available + (parseAmount(values.fiber) ?? 0));
  }
  return values;
}

export function editServing(draft: CustomFoodDraft, entry: Entry, patch: Pick<Partial<CustomFoodDraft>, "servingGrams" | "servingUnitId">) {
  const ratio = factor({ ...draft, ...patch }, entry) / factor(draft, entry);
  if (ratio === 1) return patch;
  const values = { ...draft.values };
  for (const [id, text] of Object.entries(values)) {
    const amount = parseAmount(text);
    if (amount !== null) values[id] = numberText(amount * ratio);
  }
  return { ...patch, values };
}
