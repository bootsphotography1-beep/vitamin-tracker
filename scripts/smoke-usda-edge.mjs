#!/usr/bin/env node
/**
 * Live smoke test for the deployed `usda-barcode` Edge Function.
 *
 *   SUPABASE_URL=https://<project-ref>.supabase.co \
 *   SUPABASE_ANON_KEY=<publishable key> \
 *     node scripts/smoke-usda-edge.mjs
 *
 * Config (env only, values are never printed):
 *   SUPABASE_URL | VITE_SUPABASE_URL                                  (required unless SMOKE_URL is set)
 *   SUPABASE_ANON_KEY | VITE_SUPABASE_ANON_KEY | VITE_SUPABASE_PUBLISHABLE_KEY   (required)
 *   SMOKE_URL           full function URL, replaces the default `<SUPABASE_URL>/functions/v1/usda-barcode`
 *   SMOKE_ROUNDS        calls per code, whole number >= 1 (default 3)
 *   SMOKE_KNOWN_UPC     a real branded UPC that USDA holds (default 016000275287, Cheerios)
 *   SMOKE_UNKNOWN_UPC   a valid-check-digit code with no product (default 000000000017)
 *
 * What it does: POSTs {code} to the function for each code and round, prints one line per call
 * (code label, HTTP status, body status, body source, ms), then a timing table (round 1 cold,
 * rounds 2+ cached) and a verdict. It passes when the known code is a match every time, the unknown
 * code is not-found every time, rounds 2+ come from the cache, and nothing was unavailable.
 * Exit 0 on pass, 1 on fail, 2 on missing config.
 *
 * `--app-path` (or SMOKE_MODE=app) runs the app's own lookup path afterwards:
 * `npx vitest run tests/usda-edge-live.test.ts` with SMOKE_LIVE=1. That exits with vitest's status
 * if it fails. SMOKE_CODES is not supported; use the two code variables above.
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CALL_TIMEOUT_MS = 20_000;
const DEFAULT_KNOWN_UPC = "016000275287";
const DEFAULT_UNKNOWN_UPC = "000000000017";
const appMode = process.argv.includes("--app-path") || process.env.SMOKE_MODE === "app";

function exitWith(message, code) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function envValue(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

// Config. Names are printed when missing; values never are.
const supabaseUrl = envValue("SUPABASE_URL", "VITE_SUPABASE_URL");
const anonKey = envValue("SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY", "VITE_SUPABASE_PUBLISHABLE_KEY");
const smokeUrl = envValue("SMOKE_URL");
const missing = [];
if (!supabaseUrl && !smokeUrl) missing.push("SUPABASE_URL (or VITE_SUPABASE_URL, or SMOKE_URL)");
if (!anonKey) missing.push("SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY or VITE_SUPABASE_PUBLISHABLE_KEY)");
if (missing.length > 0) exitWith(`Smoke cannot run. Set: ${missing.join("; ")}.`, 2);

const functionUrl = smokeUrl ?? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/usda-barcode`;
let functionHost;
try {
  functionHost = new URL(functionUrl).host;
} catch {
  exitWith("Smoke cannot run. The function URL is not valid (check SMOKE_URL or SUPABASE_URL).", 2);
}

const roundsText = envValue("SMOKE_ROUNDS") ?? "3";
const rounds = Number(roundsText);
if (!Number.isInteger(rounds) || rounds < 1) exitWith("Smoke cannot run. SMOKE_ROUNDS must be a whole number, 1 or more.", 2);

const knownCode = envValue("SMOKE_KNOWN_UPC") ?? DEFAULT_KNOWN_UPC;
const unknownCode = envValue("SMOKE_UNKNOWN_UPC") ?? DEFAULT_UNKNOWN_UPC;
for (const code of [knownCode, unknownCode]) {
  if (!/^\d{8,14}$/.test(code)) exitWith("Smoke cannot run. SMOKE_KNOWN_UPC and SMOKE_UNKNOWN_UPC must be 8 to 14 digits.", 2);
}

const targets = [
  { label: "known", code: knownCode, expected: "match" },
  { label: "unknown", code: unknownCode, expected: "not-found" },
];

/** One POST. Never throws; transport problems come back as `transport` other than "ok". */
async function callOnce(code) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  const started = performance.now();
  try {
    const response = await fetch(functionUrl, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ code }),
      signal: controller.signal,
    });
    const text = await response.text();
    const ms = performance.now() - started;
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { transport: "ok", http: response.status, body, ms };
  } catch (error) {
    const ms = performance.now() - started;
    if (controller.signal.aborted) {
      return { transport: "timeout", http: null, body: null, ms, reason: `no answer in ${CALL_TIMEOUT_MS / 1000} s` };
    }
    return { transport: "network", http: null, body: null, ms, reason: `network error (${error?.name ?? "unknown"})` };
  } finally {
    clearTimeout(timer);
  }
}

/** Reduce one call to status, source and an unavailable reason. */
function classify(result) {
  if (result.transport !== "ok") {
    return { status: "unavailable", source: "-", reason: result.reason };
  }
  const body = result.body && typeof result.body === "object" ? result.body : {};
  if (result.http === 503 || result.http === 429) {
    const reason = typeof body.reason === "string" ? body.reason : typeof body.status === "string" ? body.status : `HTTP ${result.http}`;
    return { status: "unavailable", source: typeof body.source === "string" ? body.source : "-", reason: `HTTP ${result.http}, ${reason}` };
  }
  return {
    status: typeof body.status === "string" ? body.status : `HTTP ${result.http}`,
    source: typeof body.source === "string" ? body.source : "-",
    reason: null,
  };
}

function summarise(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { median, min: sorted[0], max: sorted[sorted.length - 1] };
}

function formatRow(name, phase, records) {
  const stats = summarise(records.map((r) => r.ms));
  const cells = stats
    ? [Math.round(stats.median), Math.round(stats.min), Math.round(stats.max)].map((v) => `${v} ms`)
    : ["-", "-", "-"];
  return `${name.padEnd(9)} ${phase.padEnd(20)} ${String(records.length).padStart(5)}  ${cells[0].padStart(8)}  ${cells[1].padStart(8)}  ${cells[2].padStart(8)}`;
}

const records = [];
const problems = [];

console.log(`Smoke: usda-barcode on host ${functionHost}, ${rounds} round(s), codes: ${targets.map((t) => t.label).join(", ")}`);

for (let round = 1; round <= rounds; round++) {
  for (const target of targets) {
    const result = await callOnce(target.code);
    const classified = classify(result);
    const ms = result.ms;
    records.push({ label: target.label, round, ms, status: classified.status, source: classified.source });

    const http = result.http === null ? "-" : String(result.http);
    const suffix = classified.reason ? `  (${classified.reason})` : "";
    console.log(
      `round ${round}  ${target.label.padEnd(8)} ${http.padEnd(4)} ${classified.status.padEnd(12)} source=${classified.source.padEnd(6)} ${String(Math.round(ms)).padStart(6)} ms${suffix}`,
    );

    if (classified.status === "unavailable") {
      problems.push(`${target.label} unavailable on round ${round}`);
      continue;
    }
    if (classified.status !== target.expected) {
      problems.push(`${target.label} returned ${classified.status} on round ${round}, expected ${target.expected}`);
      continue;
    }
    if (round >= 2 && classified.source !== "cache") {
      problems.push(`${target.label} round ${round} came from ${classified.source}, expected cache`);
    }
  }
}

console.log("");
console.log(`${"code".padEnd(9)} ${"phase".padEnd(20)} ${"calls".padStart(5)}  ${"median".padStart(8)}  ${"min".padStart(8)}  ${"max".padStart(8)}`);
for (const target of targets) {
  const mine = records.filter((r) => r.label === target.label);
  console.log(formatRow(target.label, "cold (round 1)", mine.filter((r) => r.round === 1)));
  console.log(formatRow(target.label, "cached (rounds 2+)", mine.filter((r) => r.round >= 2)));
  console.log(formatRow(target.label, "all calls", mine));
}
console.log(formatRow("overall", "cold (round 1)", records.filter((r) => r.round === 1)));
console.log(formatRow("overall", "cached (rounds 2+)", records.filter((r) => r.round >= 2)));
console.log(formatRow("overall", "all calls", records));
console.log("");

if (records.some((r) => r.round === 1 && r.source === "cache")) {
  console.log("Note: round 1 was already a cache hit (warm cache).");
}

const rawPassed = problems.length === 0;
if (rawPassed) {
  console.log("Smoke passed");
} else {
  console.log(`Smoke failed: ${problems.join("; ")}`);
}

let appStatus = 0;
if (appMode) {
  console.log("");
  console.log("Running the app's lookup path: npx vitest run tests/usda-edge-live.test.ts");
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const run = spawnSync(npx, ["vitest", "run", "tests/usda-edge-live.test.ts"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    // vitest.config blanks the VITE_ names, so hand the resolved values over under the plain names.
    env: {
      ...process.env,
      SMOKE_LIVE: "1",
      ...(supabaseUrl ? { SUPABASE_URL: supabaseUrl } : {}),
      SUPABASE_ANON_KEY: anonKey,
    },
  });
  if (run.error) console.log(`Could not start vitest (${run.error.code ?? "error"}).`);
  appStatus = run.status ?? 1;
  console.log(appStatus === 0 ? "App path passed" : `App path failed (exit ${appStatus})`);
}

if (!rawPassed) process.exit(1);
process.exit(appStatus);
