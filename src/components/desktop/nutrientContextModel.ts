import { formatAmountWithUnit } from "../macroTotalsModel";

/** One logged food on the selected day. `value` is null when the food does not
 *  report this nutrient (or its record is unknown): it is counted, never guessed. */
export interface NutrientContextEntry {
  id: string;
  name: string;
  value: number | null;
}

export interface NutrientContributor extends NutrientContextEntry {
  value: number;
  valueText: string;
}

/** Builds the nutrient detail context from logged values only. No network, no
 *  AI, no medical wording: every sentence restates a sum, a count or a name. */
export function buildNutrientContextModel(args: {
  entries: readonly NutrientContextEntry[];
  unit: string;
  target: number | null;
}) {
  const contributors: NutrientContributor[] = args.entries
    .filter((entry): entry is NutrientContextEntry & { value: number } => entry.value != null && Number.isFinite(entry.value))
    .map((entry) => ({ ...entry, valueText: formatAmountWithUnit(entry.value, args.unit) }))
    .sort((a, b) => b.value - a.value);
  const unreportedCount = args.entries.length - contributors.length;
  const total = contributors.reduce((sum, item) => sum + item.value, 0);
  const top = contributors[0];
  const targetText = args.target == null ? "—" : formatAmountWithUnit(args.target, args.unit);
  const sentences: string[] = [];
  if (contributors.length === 0) {
    sentences.push("No logged food reports this nutrient for this day.");
  } else {
    if (args.target != null && args.target > 0) {
      sentences.push(`Reported amounts add up to ${Math.round((total / args.target) * 100)}% of the target${unreportedCount ? ", so the total is partial" : ""}.`);
    }
    sentences.push(`${top.name} is the largest reported contributor at ${top.valueText}.`);
  }
  return { contributors, unreportedCount, targetText, note: sentences.join(" ") };
}
