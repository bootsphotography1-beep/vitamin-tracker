/** The nights Sleep Details has read, kept in memory only so a night that was already fetched (or prefetched
 *  while the Sleep card was open) shows at once. Nothing is stored or sent anywhere.
 *
 *  A night is only ever served under its own wake-up day, to the account that read it, while Apple Health is
 *  connected and the sleep read is on: any change of those empties the whole cache. A past night hardly changes,
 *  so it is reused for a while; last night can still be syncing, so it is shown and read again quietly. */

import {
  APPLE_HEALTH_ENABLED_EVENT,
  clearAppleHealthReadCache,
  ensureSleepHeartRateAccess,
  hasAskedSleepHeartRateAccess,
  isAppleHealthEnabled,
  readAppleHealthSleepHeartRate,
  readAppleHealthSleepStages,
} from "./appleHealth";
import { APPLE_HEALTH_READS_EVENT, isAppleHealthReadOn } from "./appleHealthReads";
import {
  createSleepNightLoader,
  todayKey,
  weekDates,
  weekWindowEnd,
  type SleepNightData,
  type SleepNightLoaderOptions,
} from "./sleepAnalysis";

/** How long a past night is reused before it is read again. */
export const SLEEP_PAST_NIGHT_FRESH_MS = 30 * 60_000;

type Partial = (data: SleepNightData) => void;

interface Running {
  promise: Promise<SleepNightData>;
  listeners: Set<Partial>;
  partial?: SleepNightData;
}

export function createSleepNightStore(readers: Omit<SleepNightLoaderOptions, "connected">) {
  const read = createSleepNightLoader({ ...readers, connected: isAppleHealthEnabled });
  const kept = new Map<string, { data: SleepNightData; at: number }>();
  const running = new Map<string, Running>();
  let owner: string | null = null;
  /** Bumped by every clear, so a read that was still running cannot put its night back. */
  let generation = 0;

  const clear = () => {
    generation += 1;
    kept.clear();
    running.clear();
  };
  if (typeof window !== "undefined") {
    window.addEventListener(APPLE_HEALTH_ENABLED_EVENT, clear);
    window.addEventListener(APPLE_HEALTH_READS_EVENT, clear);
  }

  /** Whether kept nights may be shown to `scope` right now. */
  const allowed = (scope: string): boolean => {
    if (owner !== scope) {
      if (owner !== null) {
        clear();
        clearAppleHealthReadCache();
      }
      owner = scope;
    }
    if (isAppleHealthEnabled() && isAppleHealthReadOn("sleep")) return true;
    clear();
    return false;
  };

  const fetchNight = (date: string, onPartial?: Partial): Promise<SleepNightData> => {
    let run = running.get(date);
    if (!run) {
      const issued = generation;
      const listeners = new Set<Partial>();
      const before = kept.get(date)?.data;
      const next: Running = { listeners, promise: undefined as unknown as Promise<SleepNightData> };
      next.promise = read(date, before ? undefined : (partial) => {
        next.partial = partial;
        if (issued === generation) listeners.forEach((listener) => listener(partial));
      }).then((fresh) => {
        if (issued !== generation) return fresh;
        running.delete(date);
        // A refresh that could not read keeps what was there.
        if (before && fresh.stages.status === "unavailable") return before;
        const data = before && fresh.heartRate.status === "unavailable" ? { ...fresh, heartRate: before.heartRate } : fresh;
        if (data.connected && data.stages.status !== "unavailable") kept.set(date, { data, at: Date.now() });
        return data;
      });
      running.set(date, next);
      run = next;
    }
    if (onPartial) {
      run.listeners.add(onPartial);
      if (run.partial) onPartial(run.partial);
    }
    return run.promise;
  };

  const peek = (scope: string) => (date: string): SleepNightData | undefined =>
    allowed(scope) ? kept.get(date)?.data : undefined;

  const load = (scope: string) => (date: string, onPartial?: Partial): Promise<SleepNightData> => {
    if (!allowed(scope)) return read(date);
    const hit = kept.get(date);
    if (hit && date < todayKey() && hit.data.stages.status === "ready" && Date.now() - hit.at < SLEEP_PAST_NIGHT_FRESH_MS) {
      return Promise.resolve(hit.data);
    }
    return fetchNight(date, onPartial);
  };

  return { load, peek, clear };
}

/** The app's one store. Reads are passive, so a night Today just read is not asked for twice. */
export const sleepNights = createSleepNightStore({
  readStages: (date) => readAppleHealthSleepStages(date, { passive: true }),
  readHeartRate: (date) => readAppleHealthSleepHeartRate(date, { passive: true }),
  beforeHeartRate: ensureSleepHeartRateAccess,
});

/** Read a night (then its week) before the page is asked for, while the Sleep card is open. Never shows the
 *  Apple Health permission sheet: until heart rate has been asked for, the page does the reading. */
export function prefetchSleepNight(scope: string, date: string): void {
  if (!isAppleHealthEnabled() || !isAppleHealthReadOn("sleep") || !hasAskedSleepHeartRateAccess()) return;
  const load = sleepNights.load(scope);
  void load(date)
    .then(() => Promise.all(weekDates(weekWindowEnd(date, todayKey())).map((night) => load(night))))
    .catch(() => undefined);
}
