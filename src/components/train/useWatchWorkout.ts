import { trackEvent, trackFirst } from "../../lib/analytics";
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { useT } from "../../i18n";
import { watchPlugin } from "../../lib/nativeWatch";
import { applyWatchActions, parseWatchAction, watchState, type WatchAction } from "../../lib/train/watchWorkout";
import type { Training } from "../../lib/train/workout";

/** Typing a weight changes the workout on every key. The watch gets the result, not each step. */
const SETTLE_MS = 150;

/** Keeps Mike on Apple Watch on the running workout, and applies the sets and rests it sends back. */
export function useWatchWorkout(data: Training, setData: Dispatch<SetStateAction<Training>>): void {
  const t = useT();
  const latest = useRef(data);
  latest.current = data;
  const sent = useRef<string>();
  /** Read from native, waiting for the workout that holds them to be saved. */
  const unsaved = useRef(new Set<string>());

  const send = useCallback(() => {
    const plugin = watchPlugin();
    if (!plugin) return;
    const state = JSON.stringify(watchState(latest.current));
    if (state === sent.current) return;
    sent.current = state;
    void plugin.syncState({ state }).catch(() => { if (sent.current === state) sent.current = undefined; });
  }, []);

  const { draft, sessions, settings, resets } = data;
  useEffect(() => {
    if (!watchPlugin()) return;
    // A hidden page may be put to sleep before a timer runs.
    if (sent.current === undefined || document.hidden) { send(); return; }
    const timer = setTimeout(send, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [draft, sessions, settings, resets, t, send]);

  // TrainingProvider saves in a layout effect, so by now the applied actions are on the device.
  useEffect(() => {
    const ids = (draft?.watchActions ?? []).filter(id => unsaved.current.delete(id));
    if (ids.length) {
      trackFirst("apple_watch_connected");
      trackEvent("apple_watch_synced");
    }
    if (ids.length) void watchPlugin()?.acknowledgeActions({ ids }).catch(() => { /* Read again next time; an id is applied once. */ });
  }, [draft?.watchActions]);

  useEffect(() => {
    const plugin = watchPlugin();
    if (!plugin) return;
    let active = true;
    const read = async () => {
      let received: unknown[];
      try {
        const result = await plugin.pendingActions();
        if (active && result.connected) trackFirst("apple_watch_connected");
        received = result.actions;
      }
      catch { return; }
      if (!active || !received.length) return;
      const current = latest.current.draft;
      const mine: WatchAction[] = [];
      const settled: string[] = [];
      for (const value of received) {
        const action = parseWatchAction(value);
        const id = action?.id ?? (value as { id?: unknown } | null)?.id;
        // For a workout that is over, unreadable, or already applied: nothing left to do.
        if (action && action.draftId === current?.id && !current.watchActions?.includes(action.id)) mine.push(action);
        else if (typeof id === "string") settled.push(id);
      }
      if (settled.length) void plugin.acknowledgeActions({ ids: settled }).catch(() => {});
      if (!mine.length) return;
      mine.forEach(action => unsaved.current.add(action.id));
      const now = Date.now();
      setData(old => applyWatchActions(old, mine, now));
    };
    void read();
    let handle: Promise<{ remove(): Promise<void> | void } | void>;
    try { handle = Promise.resolve(plugin.addListener("actionsChanged", () => { if (active) void read(); })).catch(() => {}); }
    catch { handle = Promise.resolve(); }
    const visibility = () => { if (document.hidden) send(); else void read(); };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", visibility);
      void handle.then(h => h?.remove()).catch(() => {});
    };
  }, [send, setData]);
}
