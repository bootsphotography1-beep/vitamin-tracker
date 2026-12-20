/**
 * Mike — coarse launch timing for PostHog (`app_startup_timed`, once per app launch).
 *
 * Only how long the app took to become usable, rounded to 100 ms, capped at a minute and
 * bucketed, plus which launch path ran. No device model, memory, network or anything personal.
 */

import { trackEvent } from "./analytics";

export type LaunchKind = "splash" | "first_launch" | "direct";

const MAX_MS = 60_000;
let reported = false;

/** The bucket a launch time falls in (for simple breakdowns in PostHog). */
export function startupBucket(ms: number): string {
  if (ms < 1_000) return "under_1s";
  if (ms < 2_000) return "1_2s";
  if (ms < 4_000) return "2_4s";
  if (ms < 8_000) return "4_8s";
  return "8s_plus";
}

/** Round to 100 ms and cap, so the value says nothing finer than "about how long". */
export function coarseStartupMs(ms: number): number {
  return Math.min(MAX_MS, Math.max(0, Math.round(ms / 100) * 100));
}

/** Report that the app is ready to use. Only the first call per launch sends anything. */
export function reportAppReady(launchKind: LaunchKind): void {
  if (reported) return;
  reported = true;
  try {
    const now = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : NaN;
    if (!Number.isFinite(now)) return;
    const readyMs = coarseStartupMs(now);
    trackEvent("app_startup_timed", { ready_ms: readyMs, ready_bucket: startupBucket(readyMs), launch_kind: launchKind });
  } catch {
    // Timing is optional.
  }
}

/** Tests: allow another report. */
export function resetPerfTimingForTests(): void {
  reported = false;
}
