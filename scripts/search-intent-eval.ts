/**
 * Prints top-1 and top-3 accuracy of the food search on the intent fixture,
 * with and without a seeded user history, plus per-keystroke timing.
 *
 *   npx vite-node scripts/search-intent-eval.ts            # markdown report
 *   npx vite-node scripts/search-intent-eval.ts --json     # machine-readable
 *
 * Runs offline against the bundled catalogue only (no online results, no
 * remembered scans), so two checkouts can be compared on the same input.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_FOODS } from "../src/data/catalog";
import { filterFoods } from "../src/lib/search";
import {
  evaluateIntent,
  timeKeystrokes,
  type EvalReport,
  type IntentFixture,
  type SearchFn,
} from "./searchIntentEval";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, "../tests/fixtures/search-intent-queries.json"), "utf8"),
) as IntentFixture;
const catalog = [...CATALOG_FOODS];
const search = filterFoods as unknown as SearchFn;

const timing = timeKeystrokes(search, catalog, fixture);
const plain = evaluateIntent(search, catalog, fixture, false);
const history = evaluateIntent(search, catalog, fixture, true);

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

function table(report: EvalReport): string {
  const rows = report.outcomes.map((o) => {
    const mark = (hit: boolean) => (hit ? "yes" : "no");
    const got = o.got.map((food) => food.name).join(" / ");
    return `| ${o.q}${o.heldOut ? " (held out)" : ""} | ${mark(o.top1Hit)} | ${mark(o.top3Hit)} | ${o.rank ?? "-"} | ${got} |`;
  });
  return ["| query | top-1 | top-3 | rank of answer | first three results |", "|---|---|---|---|---|", ...rows].join("\n");
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ timing, plain, history }, null, 2));
} else {
  console.log(`catalogue: ${catalog.length} foods, fixture: ${fixture.queries.length} queries`);
  for (const [label, report] of [["no history", plain], ["seeded history", history]] as const) {
    console.log(`\n## ${label}`);
    console.log(`all ${report.all.n}: top-1 ${pct(report.all.top1)}, top-3 ${pct(report.all.top3)}`);
    console.log(`tuning ${report.tuning.n}: top-1 ${pct(report.tuning.top1)}, top-3 ${pct(report.tuning.top3)}`);
    console.log(`held out ${report.heldOut.n}: top-1 ${pct(report.heldOut.top1)}, top-3 ${pct(report.heldOut.top3)}`);
    console.log("");
    console.log(table(report));
  }
  console.log(
    `\n## timing\ncold ${timing.coldMs.toFixed(1)} ms; ${timing.keystrokes} keystrokes: median ${timing.medianMs.toFixed(2)} ms, p90 ${timing.p90Ms.toFixed(2)} ms, p99 ${timing.p99Ms.toFixed(2)} ms, max ${timing.maxMs.toFixed(2)} ms`,
  );
}
