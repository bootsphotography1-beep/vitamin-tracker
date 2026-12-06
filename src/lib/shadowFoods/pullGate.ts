/** Shadow foods · the throttle on the suggestions pull that the sync runs trigger (ticket S3, review D4).
 *
 *  Every sync run that is not the 8 s poll (`interval`) or a diary push (`enqueue`) used to start one suggestions GET. The
 *  focus, visibility, online and retry runs are throttled here: a new one starts only when no pull is in flight and the last
 *  pull completed at least `minIntervalMs` ago. The sign-in, a refresh the user asked for (`manual`) and a realtime nudge
 *  (`realtime`) always start a pull. The gate never changes what the sync engine itself does. */

export const SUGGESTION_PULL_MIN_INTERVAL_MS = 60_000;

/** Reasons that always start a pull, whatever happened just before. */
const UNTHROTTLED_REASONS: ReadonlySet<string> = new Set(["signin", "manual", "realtime"]);

export interface SuggestionPullGateOptions {
  /** Starts one pull. A rejection is swallowed by the gate (the suggestions keep what they showed). */
  pull: () => Promise<unknown>;
  /** Epoch milliseconds. Defaults to Date.now. */
  now?: () => number;
  minIntervalMs?: number;
}

export interface SuggestionPullGate {
  /** Start a pull for this sync reason unless it is throttled. Returns true when a pull started. */
  request(reason: string): boolean;
}

export function createSuggestionPullGate(options: SuggestionPullGateOptions): SuggestionPullGate {
  const now = options.now ?? (() => Date.now());
  const minIntervalMs = options.minIntervalMs ?? SUGGESTION_PULL_MIN_INTERVAL_MS;
  let inFlight = 0;
  /** When the most recent pull settled (success or failure), or null before the first one. */
  let lastSettledAt: number | null = null;
  return {
    request(reason) {
      if (!UNTHROTTLED_REASONS.has(reason)) {
        if (inFlight > 0) return false;
        if (lastSettledAt !== null && now() - lastSettledAt < minIntervalMs) return false;
      }
      inFlight += 1;
      const settle = () => {
        inFlight -= 1;
        lastSettledAt = now();
      };
      // The promise constructor runs the pull synchronously and turns a synchronous throw into a rejection.
      new Promise<unknown>((resolve) => resolve(options.pull())).then(settle, settle);
      return true;
    },
  };
}
