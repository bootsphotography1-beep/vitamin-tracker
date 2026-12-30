import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCatalog } from "../src/data/catalogAccess";
import type { Food } from "../src/data/foodTypes";
import { parseAndResolveVoiceLog, parseFoodLogLocally } from "../src/lib/voiceFoodLog";
import { score } from "./fixtures/voice-eval/score";

// 680 made-up dictated lines (1,299 foods) with the foods and amounts a person would expect. No real logs.
// The floors sit just under what the phone's own parser scored when they were set, so a change that makes it
// worse fails here. They are not targets: raise them when the parser gets better.
const read = (name: string) => readFileSync(`tests/fixtures/voice-eval/${name}`, "utf8");
const lines = read("lines.jsonl").trim().split("\n").map((line) => JSON.parse(line));
/** "what was said => food picked" pairs that a judge called a different food. */
const wrongFoods = new Set<string>(JSON.parse(read("wrong-foods.json")));

const SPLIT = "item split, by line";
const FOOD = "right food, by item";
const AMOUNT = "said amount and unit right, by item";
const OVERALL = "OVERALL: food and amount right, by item";

describe("dictated food lines, read on the phone", () => {
  const run: Record<string, unknown> = {};
  beforeAll(async () => {
    const catalogFoods: readonly Food[] = await loadCatalog();
    for (const { id, say } of lines) {
      const plan = await parseAndResolveVoiceLog(say, { offlineOnly: true, catalogFoods, now: new Date(2026, 11, 30, 12) });
      const said = parseFoodLogLocally(say).items;
      run[id] = {
        intent: plan.intent,
        items: plan.items.map((item, at) => ({
          query: item.query, spoken: item.spoken, quantity: item.quantity, unit: item.unit, grams: item.grams, food: item.food?.name ?? null,
          // The amount as heard, before a serving of the matched food rewrites it.
          parsed: said.length === plan.items.length ? { quantity: said[at].quantity, unit: said[at].unit } : undefined,
        })),
      };
    }
  }, 240_000);

  it.each([
    ["D", { [SPLIT]: 96, [FOOD]: 86, [AMOUNT]: 98, [OVERALL]: 85 }],
    ["E", { [SPLIT]: 97, [FOOD]: 86, [AMOUNT]: 97.5, [OVERALL]: 84.5 }],
    ["F", { [SPLIT]: 86, [FOOD]: 79, [AMOUNT]: 96, [OVERALL]: 71 }],
    ["G", { [SPLIT]: 88.5, [FOOD]: 65.5, [AMOUNT]: 97, [OVERALL]: 62.5 }],
  ])("set %s stays at or above its floors", (set, floors) => {
    const { pct } = score(lines.filter(({ id }) => id.startsWith(set)), run, (said: string, food: string) => !wrongFoods.has(`${said} => ${food}`));
    const below = Object.entries(floors).filter(([name, floor]) => pct[name as keyof typeof pct] < floor).map(([name, floor]) => `${name}: ${pct[name as keyof typeof pct]} is under ${floor}`);
    expect(below).toEqual([]);
  });
});
