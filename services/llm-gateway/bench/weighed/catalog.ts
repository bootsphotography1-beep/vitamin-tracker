/** Serve USDA search from Mike's bundled data so both variants see identical records.
 * The gateway still performs its own retries, matching, rejection and macro scaling. */
import { readFileSync } from "node:fs";
import { groundFood } from "../../src/grounding";
import { memoryLimiter } from "../../src/limits";
import { matchScore, type GroundedFood } from "../../src/shared/macros";

export function offlineGrounder() {
  const records = ["srLegacy", "foundation"].flatMap((file) =>
    readFileSync("../../src/data/" + file + "Catalog.ts", "utf8").split(/\r?\n/)
      .filter(line => /^\d+\|/.test(line)).flatMap(line => {
        const [id, label, , , raw] = line.split("|");
        // SR files plain oatmeal under "Cereals, oats". Use Mike's own household
        // measure alias so the local index doesn't return a cookie for oatmeal.
        const description = id === "173905" ? "Oatmeal cooked in water" : label;
        const values = raw.split(",").slice(0, 4);
        if (values.length !== 4 || values.includes("")) return [];
        return [{
          fdcId: Number(id), description, dataType: file === "foundation" ? "Foundation" : "SR Legacy",
          foodNutrients: values.map((value, i) => ({ nutrientId: [1008, 1003, 1004, 1005][i], value: Number(value) })),
        }];
      }));
  if (records.length < 7000) throw new Error("Missing USDA catalog");
  const cache = new Map<string, Promise<GroundedFood | null>>();
  const limiter = memoryLimiter();
  return function ground(query: string) {
    if (!cache.has(query)) cache.set(query, groundFood(query, {}, {
      limiter, usdaHourlyCap: 100000, defer: () => {}, supabaseUrl: "", serviceKey: "", usdaKey: "offline",
      fetch: async (_, init) => {
        const { query: q } = JSON.parse(String(init?.body));
        const tokens = q.toLowerCase().match(/[a-z]{3,}/g) ?? [];
        const foods = records.filter(r => tokens.some((t: string) => r.description.toLowerCase().includes(t.slice(0, 3))))
          .map(r => ({ r, score: matchScore(q, r.description) })).filter(x => x.score > 0)
          .sort((a, b) => b.score - a.score || a.r.description.length - b.r.description.length)
          .slice(0, 25).map(x => x.r);
        return Response.json({ foods });
      },
    }));
    return cache.get(query)!;
  };
}
