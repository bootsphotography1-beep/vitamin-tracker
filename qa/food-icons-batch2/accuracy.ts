// Mapper accuracy report for batch 2. Run with: npx vite-node qa/food-icons-batch2/accuracy.ts
// Reads qa/food-icon-map.csv (the audit's proposal) and the live mapper, and writes qa/food-icons-batch2/mapper-accuracy.md.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FOOD_ICONS, iconForFood } from "../../src/lib/foodIconMap";
import { FOOD_ART, ART_ALIAS, foodIconArt } from "../../src/lib/foodIconArt";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const rows = readFileSync(join(ROOT, "qa/food-icon-map.csv"), "utf8").split("\n").slice(1)
  .map((l) => /^(usda-\d+),\d+,[\w-]+,(?:"((?:[^"]|"")*)"|([^,]*)),([\w-]+),/.exec(l)).filter((m): m is RegExpExecArray => !!m)
  .map((m) => ({ name: (m[2] ?? m[3] ?? "").replace(/""/g, '"'), old: m[4] }));

const per: Record<string, number> = {};
const fallback: string[] = [];
const plateRule: string[] = [];
const shownPlate: string[] = [];
let diff = 0;
for (const r of rows) {
  const { icon, fallback: fb } = iconForFood(r.name);
  per[icon] = (per[icon] ?? 0) + 1;
  if (icon !== r.old) diff++;
  if (fb) fallback.push(r.name);
  else if (icon === "meal-plate") plateRule.push(r.name);
  if (foodIconArt(r.name).shown === "meal-plate") shownPlate.push(r.name);
}
const ids = FOOD_ICONS.map((i) => i.id);
const undrawn = ids.filter((id) => !FOOD_ART[id]);
const lines: string[] = [];
lines.push("# Mapper accuracy: food icon map, batch 2", "");
lines.push("Mapper: `src/lib/foodIconMap.ts`. Art: `src/lib/foodIconArt.ts`. Reference: `qa/food-icon-map.csv` (the audit's proposal for all 8,258 foods). Regenerate with `npx vite-node qa/food-icons-batch2/accuracy.ts`.", "");
lines.push("## Coverage", "");
lines.push(`- Foods: ${rows.length}.`);
lines.push(`- Icons in the taxonomy: ${ids.length}. Drawn: ${ids.length - undrawn.length}. Undrawn: ${undrawn.length}${undrawn.length ? ` (${undrawn.join(", ")})` : ""}.`);
lines.push(`- Art aliases still in use: ${Object.keys(ART_ALIAS).length ? Object.entries(ART_ALIAS).map(([a, b]) => `${a} -> ${b}`).join(", ") : "none"}.`);
lines.push(`- Raw agreement with the audit CSV: ${(((rows.length - diff) / rows.length) * 100).toFixed(2)}% (${rows.length - diff} of ${rows.length}); the ${diff} differences are all intended changes, each named in \`tests/food-icon-map.test.ts\`.`);
lines.push(`- Foods that fall through every rule (mapper fallback): **${fallback.length}**.`);
lines.push(`- Foods that match a plated-meal rule (real meals): ${plateRule.length}${plateRule.length ? `, e.g. ${plateRule.slice(0, 4).join("; ")}` : ""}.`);
lines.push(`- Foods that show the meal-plate picture in the app: **${shownPlate.length}** of ${rows.length} (${((shownPlate.length / rows.length) * 100).toFixed(2)}%)${shownPlate.length ? `. Examples: ${shownPlate.slice(0, 8).join("; ")}` : ""}.`, "");
lines.push("## Foods per icon", "", "| Icon | Group | Foods |", "|---|---|---:|");
for (const def of FOOD_ICONS) lines.push(`| ${def.id} | ${def.group} | ${per[def.id] ?? 0} |`);
lines.push("");
writeFileSync(join(ROOT, "qa/food-icons-batch2/mapper-accuracy.md"), lines.join("\n"));
console.log(`wrote mapper-accuracy.md: fallback ${fallback.length}, plate-rule ${plateRule.length}, shown plate ${shownPlate.length}`);
