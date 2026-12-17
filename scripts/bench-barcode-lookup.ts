// Dev benchmark for the barcode lookup stage (network + parse), run under Node.
//
//   npx vite-node scripts/bench-barcode-lookup.ts -- cold <code>      one lookup, fresh process (cold connections)
//   npx vite-node scripts/bench-barcode-lookup.ts -- warm <code...>   first lookup warms connections; the rest are timed
//   npx vite-node scripts/bench-barcode-lookup.ts -- cached <code...> lookup, remember food[0], then time the repeat
//   npx vite-node scripts/bench-barcode-lookup.ts -- repeat <code...> lookup each code twice; time the 2nd (chosen or not)
//   npx vite-node scripts/bench-barcode-lookup.ts -- warmed <code>    fresh process, scanner-open warm-up, 1.5 s of "camera start", then time the lookup
//
// Prints one JSON line per timed lookup. It reads provider URLs/keys from the
// process environment only (never printed) and sends nothing to analytics.

import { clearRememberedFoods, lookupBarcode, rememberBarcodeFood } from "../src/lib/barcodeLookup";

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  },
});

// Open Food Facts throttles Node's default client and any rapid keep-alive
// burst, which a phone never produces. Present the request the way the app's
// web view does (a mobile Safari user agent) and log every provider answer so
// a throttled sample can be told apart from a real one.
const MOBILE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const realFetch = globalThis.fetch.bind(globalThis);
let requestLog: Array<{ host: string; status: number; at: number }> = [];
let requestEpoch = 0;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  if (!headers.has("user-agent")) headers.set("user-agent", MOBILE_SAFARI);
  const host = new URL(typeof input === "string" || input instanceof URL ? input : input.url).host;
  const response = await realFetch(input, { ...init, headers });
  requestLog.push({ host, status: response.status, at: Math.round((performance.now() - requestEpoch) * 10) / 10 });
  return response;
}) as typeof fetch;

function marks(): Array<{ name: string; at: number }> {
  return ((globalThis as { __mikeScanMarks?: Array<{ name: string; at: number }> }).__mikeScanMarks ?? []).slice();
}

async function timed(mode: string, code: string) {
  (globalThis as { __mikeScanMarks?: unknown }).__mikeScanMarks = [];
  const t0 = performance.now();
  requestLog = [];
  requestEpoch = t0;
  const result = await lookupBarcode(code);
  const total = performance.now() - t0;
  const rel: Record<string, number> = {};
  for (const m of marks()) rel[m.name.replace(/^lookup:/, "")] = Math.round((m.at - t0) * 10) / 10;
  const arrivals = ["usda-done", "off-done", "verified-done"].map((k) => rel[k]).filter((v) => typeof v === "number");
  const lastArrival = arrivals.length ? Math.max(...arrivals) : 0;
  console.log(JSON.stringify({
    mode,
    status: result.status,
    foods: result.status === "match" ? result.foods.length : 0,
    totalMs: Math.round(total * 10) / 10,
    afterLastNetworkMs: Math.round((total - lastArrival) * 10) / 10,
    marks: rel,
    reqs: requestLog,
  }));
  return result;
}

/** Keep the average request rate well under the providers' throttles. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 2000));

const [mode, ...codes] = process.argv.slice(2).filter((a) => a !== "--");
clearRememberedFoods();

if (mode === "cold") {
  await timed("cold", codes[0]);
} else if (mode === "warm") {
  const [warmup, ...rest] = codes;
  await lookupBarcode(warmup); // opens connections; not timed
  for (const code of rest) {
    await pause();
    await timed("warm", code);
  }
} else if (mode === "warmed") {
  // What the app does: the scanner opens (warm-up), the camera takes a moment, a code is detected.
  const mod = (await import("../src/lib/barcodeLookup")) as { warmBarcodeLookup?: () => void };
  mod.warmBarcodeLookup?.();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await timed("warmed", codes[0]);
} else if (mode === "cached") {
  for (const code of codes) {
    const first = await lookupBarcode(code);
    if (first.status === "match") rememberBarcodeFood(first.foods[0]);
    await timed("cached", code);
    await pause();
  }
} else if (mode === "repeat") {
  for (const code of codes) {
    await lookupBarcode(code);
    await pause();
    await timed("repeat", code);
    await pause();
  }
} else {
  console.error("unknown mode");
  process.exit(2);
}
