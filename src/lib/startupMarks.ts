interface StartupSample {
  entryMs: number;
  bootstrapMs: number;
  readyMs: number;
  catalogPreloadMs: number;
  uniqueSavedFoodIds: number;
  usdaSavedFoodIds: number;
  /** ms from navigation start to the splash being dismissed (null until it is). Perf builds only. */
  splashExitMs?: number | null;
  /** Which path ended the splash (perf builds only). */
  splashExitReason?: string | null;
  /** First time each splash step happened, ms from navigation start (perf builds only). */
  splashEvents?: Record<string, number>;
  /** Short text snapshots taken at named splash steps (perf builds only; ids, counts and ms, no user data). */
  splashDetail?: Record<string, string>;
}

declare global {
  interface Window {
    __mikePerf?: StartupSample;
  }
}

function enabled(): boolean {
  if (typeof window === "undefined") return false;
  if (import.meta.env.VITE_MIKE_PERF_MARKS === "1") return true;
  try {
    return window.localStorage.getItem("mike.perfMarks") === "1";
  } catch {
    return false;
  }
}

const recording = enabled() && typeof globalThis.performance?.mark === "function" &&
  typeof globalThis.performance?.measure === "function";
export const reportFreshStartupReady = recording ? markStartupReady : undefined;
let entryMs = 0;
let bootstrapMs = 0;
let catalogPreloadMs = 0;
let uniqueSavedFoodIds = 0;
let usdaSavedFoodIds = 0;
let splashExitMs: number | null = null;
let splashExitReason: string | null = null;
const splashEvents: Record<string, number> = {};
const splashDetail: Record<string, string> = {};

export function markStartupEntry() {
  if (recording) entryMs = performance.mark("mike:startup:entry").startTime;
}

export function markCatalogPreloadStart() {
  if (recording) performance.mark("mike:startup:catalog-start");
}

export function markCatalogPreloadEnd(ids: string[]) {
  if (!recording) return;
  performance.mark("mike:startup:catalog-end");
  catalogPreloadMs = performance.measure(
    "mike:startup:catalog-preload", "mike:startup:catalog-start", "mike:startup:catalog-end",
  ).duration;

  const unique = new Set(ids.filter(Boolean));
  uniqueSavedFoodIds = unique.size;
  usdaSavedFoodIds = [...unique].filter((id) => id.startsWith("usda-")).length;
}

export function markBootstrapResolved() {
  if (recording) bootstrapMs = performance.mark("mike:startup:bootstrap-resolved").startTime;
}

export function markStartupReady() {
  if (!recording || window.__mikePerf) return;
  performance.mark("mike:startup:ready");
  const readyMs = performance.measure("mike:startup:time-to-ready", {
    start: 0,
    end: "mike:startup:ready",
  }).duration;
  const sample = { entryMs, bootstrapMs, readyMs, catalogPreloadMs, uniqueSavedFoodIds, usdaSavedFoodIds, splashExitMs, splashExitReason, splashEvents: { ...splashEvents }, splashDetail: { ...splashDetail } };
  window.__mikePerf = sample;
  console.info("MIKE_PERF " + JSON.stringify(sample));
}

/**
 * The splash has been dismissed. Recorded on the navigation clock, the same clock as readyMs. If the sample is already
 * out, it is re-emitted with splashExitMs so the last MIKE_PERF line carries both.
 */
/** First time a named splash step happens (mount, paint posted, reveal, armed, ...). Perf builds only. */
export function markSplashEvent(name: string) {
  if (!recording || name in splashEvents) return;
  splashEvents[name] = performance.mark("mike:splash:" + name).startTime;
}

export function markSplashDetail(name: string, text: () => string) {
  if (!recording || name in splashDetail) return;
  splashDetail[name] = text();
}

/** Which path ended the splash. Set just before the splash reports done. Perf builds only. */
export function markSplashExitReason(reason: string) {
  if (recording && splashExitReason === null) splashExitReason = reason;
}

export function markSplashExit() {
  if (!recording || splashExitMs !== null) return;
  splashExitMs = performance.mark("mike:startup:splash-exit").startTime;
  if (window.__mikePerf) {
    window.__mikePerf = { ...window.__mikePerf, splashExitMs, splashExitReason, splashEvents: { ...splashEvents }, splashDetail: { ...splashDetail } };
    console.info("MIKE_PERF " + JSON.stringify(window.__mikePerf));
  }
}
