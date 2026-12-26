import { useEffect, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { getAccessCredentials, readSupabaseConfig } from "../../lib/supabaseAuth";
import { createSyncClient } from "../../lib/sync";
import { createRealtimeSync } from "../../lib/sync/realtime";
import { checkpoint, syncLiveWorkout, type LiveClient } from "../../lib/train/liveWorkoutSync";
import type { Training } from "../../lib/train/workout";

function editing(): ReturnType<LiveClient["editing"]> {
  const active = document.activeElement;
  const field = active?.getAttribute("data-set-keypad");
  const id = active?.closest(".tr-set")?.id;
  if (field && id) return { id, field: field === "decimal" ? "weight" : "reps" };
  if (active?.matches('textarea[name="note"], .tr-rest-input')) return "sheet";
}

/** A separate subscription only for a locally running, opted-in draft.
 * The socket carries invalidations. Only authenticated REST results reach React. */
export function useLiveWorkout(owner: string | null, data: Training, setData: Dispatch<SetStateAction<Training>>) {
  const latest = useRef(data);
  const wake = useRef<() => void>();
  const { draft, liveWorkout } = data;
  const id = draft?.id ?? liveWorkout?.id;
  useLayoutEffect(() => { latest.current = data; }, [data]);

  useEffect(() => {
    if (!owner || !draft || liveWorkout?.id === draft.id) return;
    setData(old => old.draft?.id === draft.id && old.liveWorkout?.id !== draft.id
      ? { ...old, liveWorkout: checkpoint(owner, old.draft) } : old);
  }, [owner, draft, liveWorkout, setData]);

  const enabled = !!owner && liveWorkout?.owner === owner && liveWorkout.id === id;
  useEffect(() => {
    if (!enabled || !owner) return;
    const config = readSupabaseConfig();
    if (!config.configured) return;
    const connection = { baseUrl: config.url, anonKey: config.anonKey, getCredentials: getAccessCredentials };
    const { rest } = createSyncClient({ ...connection, ownerId: owner });
    let stopped = false, running = false, again = false;
    const current = () => !stopped && latest.current.liveWorkout?.owner === owner && latest.current.liveWorkout?.id === id;
    const run = async () => {
      if (!current()) return;
      if (running) { again = true; return; }
      running = true;
      try {
        const client = { rest, read: () => latest.current, update: setData, current, editing };
        if (await syncLiveWorkout(client) === "retry" && current()) await syncLiveWorkout(client);
      } catch { /* Offline, or before migration. Keep the persisted draft and retry on the next nudge. */ }
      finally {
        running = false;
        if (again && current()) { again = false; void run(); }
      }
    };
    const visible = () => { if (document.visibilityState !== "hidden") void run(); };
    wake.current = run;
    const socket = createRealtimeSync({ ...connection, userId: owner, tables: ["active_workouts"], onChange: visible });
    socket.start();
    visible();
    const fallback = setInterval(visible, 15_000);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", visible);
    window.addEventListener("online", visible);
    const onBlur = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches('[data-set-keypad], textarea[name="note"], .tr-rest-input')) visible();
    };
    document.addEventListener("focusout", onBlur);
    return () => {
      stopped = true;
      wake.current = undefined;
      socket.stop();
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", visible);
      document.removeEventListener("focusout", onBlur);
    };
  }, [enabled, owner, id, setData]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => wake.current?.(), draft ? 300 : 0);
    return () => clearTimeout(timer);
  }, [enabled, draft, liveWorkout]);
}
