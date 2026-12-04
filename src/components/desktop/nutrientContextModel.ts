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
 *  AI, no medical wording: every sentence restates a sum, a count or a name.
 *
 *  Three kinds of food are told apart: a positive amount (listed as a
 *  contributor), a reported zero (counted in `zeroCount`, never listed) and no
 *  value at all (counted in `unreportedCount`). */
export function buildNutrientContextModel(args: {
  entries: readonly NutrientContextEntry[];
  unit: string;
  target: number | null;
}) {
  const reported = args.entries.filter((entry): entry is NutrientContextEntry & { value: number } => entry.value != null && Number.isFinite(entry.value));
  const contributors: NutrientContributor[] = reported
    .filter((entry) => entry.value > 0)
    .map((entry) => ({ ...entry, valueText: formatAmountWithUnit(entry.value, args.unit) }))
    .sort((a, b) => b.value - a.value);
  const zeroCount = reported.length - contributors.length;
  const unreportedCount = args.entries.length - reported.length;
  const total = contributors.reduce((sum, item) => sum + item.value, 0);
  const top = contributors[0];
  const targetText = args.target == null ? "—" : formatAmountWithUnit(args.target, args.unit);
  const sentences: string[] = [];
  if (contributors.length === 0) {
    sentences.push(zeroCount === 0
      ? "No logged food reports this nutrient for this day."
      : "Logged foods report none of this nutrient for this day.");
  } else {
    if (args.target != null && args.target > 0) {
      sentences.push(`Reported amounts add up to ${Math.round((total / args.target) * 100)}% of the target${unreportedCount ? ", so the total is partial" : ""}.`);
    }
    sentences.push(`${top.name} is the largest reported contributor at ${top.valueText}.`);
  }
  return { contributors, zeroCount, unreportedCount, targetText, note: sentences.join(" ") };
}
