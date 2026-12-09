// Search CPU benchmark for the catalogue (see scripts/bench-search.ts). Bundles the benchmark with esbuild, then runs it in
// fresh Node processes so every "cold" number is a real first call in an empty isolate.
// Usage (from services/mike-mcp):  npm run bench:search        (RUNS=21 npm run bench:search for more samples)
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const outdir = join(process.cwd(), ".tmp");
mkdirSync(outdir, { recursive: true });
const outfile = join(outdir, "bench-search.mjs");
await build({ entryPoints: ["scripts/bench-search.ts"], bundle: true, platform: "node", format: "esm", outfile, logLevel: "warning" });

const runs = Number(process.env.RUNS ?? 9);
const run = (mode) => {
  const out = execFileSync(process.execPath, [outfile, mode], { encoding: "utf8" });
  return JSON.parse(out.trim().split("\n").pop());
};
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const cold = Array.from({ length: runs }, () => run("cold").cpuMs);
const coldMatch = Array.from({ length: runs }, () => run("coldMatch").cpuMs);
const coldById = Array.from({ length: runs }, () => run("coldById").cpuMs);
const warm = Array.from({ length: 3 }, () => run("warm").avgCpuMsPerSearch);

const report = {
  runs,
  coldFirstSearchMs: { median: +median(cold).toFixed(2), min: +Math.min(...cold).toFixed(2), max: +Math.max(...cold).toFixed(2) },
  coldFirstNameMatchMs: { median: +median(coldMatch).toFixed(2), max: +Math.max(...coldMatch).toFixed(2) },
  coldFirstGetByIdMs: { median: +median(coldById).toFixed(2), max: +Math.max(...coldById).toFixed(2) },
  warmSearchMsPerCall: { median: +median(warm).toFixed(3) },
};
console.log(JSON.stringify(report, null, 2));
