/**
 * One measurement in one fresh process (driven by scripts/bench-search.mjs, which runs it many times).
 *   cold: CPU ms of the FIRST search_foods call in an isolate (includes building the index columns and decoding).
 *   coldMatch: CPU ms of the FIRST log_meal name match in an isolate (matchByName).
 *   warm: average CPU ms per search after a warm-up.
 */
import { getFoodById, matchByName, searchFoods } from "../src/catalogue";

const mode = process.argv[2] ?? "cold";
const queries = ["chicken breast", "oatmeal", "salmon", "banana", "egg", "milk", "rice", "apple", "broccoli", "greek yogurt"];

function cpuMs(start: NodeJS.CpuUsage): number {
  const d = process.cpuUsage(start);
  return (d.user + d.system) / 1000;
}

if (mode === "cold") {
  const t = process.cpuUsage();
  const top = searchFoods("chicken breast", 5);
  console.log(JSON.stringify({ mode, cpuMs: +cpuMs(t).toFixed(2), top: top[0]?.name }));
} else if (mode === "coldMatch") {
  const t = process.cpuUsage();
  const match = matchByName("chicken breast");
  console.log(JSON.stringify({ mode, cpuMs: +cpuMs(t).toFixed(2), top: match?.food.name }));
} else if (mode === "coldById") {
  const t = process.cpuUsage();
  const food = getFoodById("usda-171477");
  console.log(JSON.stringify({ mode, cpuMs: +cpuMs(t).toFixed(2), name: food?.name }));
} else {
  searchFoods("warm up", 5);
  const t = process.cpuUsage();
  const n = 300;
  for (let i = 0; i < n; i++) searchFoods(queries[i % queries.length], 5);
  console.log(JSON.stringify({ mode, avgCpuMsPerSearch: +(cpuMs(t) / n).toFixed(3) }));
}
