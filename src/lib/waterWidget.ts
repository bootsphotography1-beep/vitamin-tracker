/** The home-screen Water widget (native/ios/App/MikeWidgets).
 *
 *  The app owns the log. It sends the widget the day's total, and logs the taps made on the widget the next time it
 *  is open, with the time they were made. Logging goes through addWater, so those taps reach Apple Health as well.
 *  A no-op on the web and on a native build without the widget. */

import { DAY_CUTOFF_EVENT, getDayCutoffHour, todayKey } from "./dates";
import { addWater, HYDRATION_EVENT, hydrationDay, loadHydration } from "./hydration";
import { syncWaterWidget, type WaterWidgetState } from "./nativeNotifications";
import { TODAY_WIDGETS_EVENT } from "./todayWidgets";

function widgetState(): WaterWidgetState {
  const date = todayKey();
  const { unit, goalMl, totalMl } = hydrationDay(loadHydration(), date);
  return { date, cutoffHour: getDayCutoffHour(), unit, goalMl, totalMl };
}

/** Logs the widget's taps. Returns the ids to take off its queue: a tap already in the log, or one that can never be
 *  logged, goes too, so the queue always empties. */
function takeIn(taps: readonly unknown[]): string[] {
  const taken: string[] = [];
  for (const tap of taps) {
    if (!tap || typeof tap !== "object") continue;
    const { id, date, ml, at } = tap as Record<string, unknown>;
    if (typeof id !== "string" || !id) continue;
    if (typeof date === "string" && typeof ml === "number") addWater(ml, date, { id, at: typeof at === "number" ? at : undefined });
    taken.push(id);
  }
  return taken;
}

let stopActive: (() => void) | null = null;

/** Keeps the widget and the log in step. Starting twice is safe. Returns the stop function. */
export function startWaterWidgetSync(): () => void {
  if (stopActive) return stopActive;
  let running = false;
  let again = false;
  const sync = async () => {
    // One pass at a time; a change made meanwhile gets one more pass.
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const taps = await syncWaterWidget(widgetState());
        if (taps?.length) await syncWaterWidget(widgetState(), takeIn(taps));
      } while (again);
    } finally {
      running = false;
    }
  };
  const run = () => void sync();
  const onVisible = () => { if (document.visibilityState === "visible") run(); };
  const events = [HYDRATION_EVENT, TODAY_WIDGETS_EVENT, DAY_CUTOFF_EVENT];
  events.forEach((name) => window.addEventListener(name, run));
  document.addEventListener("visibilitychange", onVisible);
  run();
  const stop = () => {
    events.forEach((name) => window.removeEventListener(name, run));
    document.removeEventListener("visibilitychange", onVisible);
    if (stopActive === stop) stopActive = null;
  };
  stopActive = stop;
  return stop;
}
