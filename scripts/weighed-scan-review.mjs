// Run with vite-node from the app root. Replays only the benchmark output, offline.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadCatalog } from "../src/data/catalogAccess";
import { photoReview } from "../src/lib/gatewayFoods";
import { itemFor, scanTotals } from "../src/components/scan/scanModel";

const out = process.env.N5K_OUT;
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null } });
globalThis.fetch = () => { throw new Error("No network during review replay"); };
await loadCatalog();
for (const variant of (process.env.N5K_REVIEW ?? "baseline,grounded,scaled").split(",")) {
  const replies = readFileSync(join(out, variant + ".jsonl"), "utf8").trim().split("\n").map(x => JSON.parse(x));
  const results = [];
  for (const reply of replies) {
    if (!reply.usage || reply.error) continue;
    const { rows } = await photoReview(reply);
    const selected = rows.filter(r => r.selected).map(r => itemFor(r));
    const totals = scanTotals(selected);
    const [protein_g, carbs_g, fat_g] = totals.grams;
    results.push({ key: reply.key, grams: selected.reduce((n, r) => n + Number(r.grams), 0),
      kcal: totals.kcal, protein_g, carbs_g, fat_g, valid: totals.valid,
      selected: selected.map(r => ({ name: r.title, grams: r.grams, check: r.check })) });
  }
  console.log(variant, results.length, "reviews,", results.filter(r => r.valid).length, "valid");
  writeFileSync(join(out, variant + (process.env.N5K_SUFFIX ?? "") + "-review.json"), JSON.stringify(results, null, 2) + "\n");
}
