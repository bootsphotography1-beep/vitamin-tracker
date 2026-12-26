import { useEffect, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { COACH_STORAGE_KEY } from "../../lib/coach/types";
import { getAccessCredentials, readSupabaseConfig } from "../../lib/supabaseAuth";
import { createSyncClient, isUuid } from "../../lib/sync";
import type { Training } from "../../lib/train/workout";
import { createWorkoutSync, type WorkoutSyncView } from "../../lib/train/workoutSync";
import { useLiveWorkout } from "./useLiveWorkout";
import { useAuthOptional } from "../../state/AuthContext";

/** Saving a workout, a routine or an edit settles for this long before it is sent. */
const SETTLE_MS = 2_000;
const RETRY_MS = 60_000;

export interface WorkoutSyncApi extends WorkoutSyncView { turnOn(): Promise<void>; turnOff(): Promise<boolean> }

/** Keeps the opt-in account copy of Train up to date. No request is made while the switch is off or nobody is signed in. */
export function useWorkoutSync(data: Training, setData: Dispatch<SetStateAction<Training>>): WorkoutSyncApi {
  const auth = useAuthOptional();
  const userId = auth?.status === "authenticated" && isUuid(auth.user?.id) ? auth.user!.id : null;
  const latest = useRef(data);
  const before = useRef(data);
  const [sync] = useState(() => createWorkoutSync({
    // Read through on each call: storage can be unavailable, and that must not stop Train from opening.
    store: {
      getItem: key => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: key => localStorage.removeItem(key),
    },
    read: () => latest.current,
    apply(merge) {
      const next = merge(latest.current);
      localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(next));
      latest.current = next;
      setData(merge);
    },
  }));
  const view = useSyncExternalStore(sync.subscribe, sync.view);

  useEffect(() => {
    latest.current = data;
    sync.observe(before.current, data);
    before.current = data;
  }, [data, sync]);

  // After the store itself was read again (TrainingProvider listens for the same event).
  useEffect(() => {
    window.addEventListener("mike:training-erased", sync.reset);
    return () => window.removeEventListener("mike:training-erased", sync.reset);
  }, [sync]);

  useEffect(() => {
    const config = readSupabaseConfig();
    if (!userId || !config.configured) { sync.setAccount(null); return; }
    const { rest } = createSyncClient({ baseUrl: config.url, anonKey: config.anonKey, ownerId: userId, getCredentials: getAccessCredentials });
    sync.setAccount({ id: userId, rest });
    return () => sync.setAccount(null);
  }, [sync, userId]);

  useEffect(() => {
    if (!view.on) return;
    const go = () => { if (document.visibilityState !== "hidden") void sync.run(); };
    go();
    window.addEventListener("online", go);
    document.addEventListener("visibilitychange", go);
    return () => { window.removeEventListener("online", go); document.removeEventListener("visibilitychange", go); };
  }, [sync, view.on]);

  useLiveWorkout(sync.enabledFor(userId) ? userId : null, data, setData);

  const { sessions, plans, customExercises } = data;
  useEffect(() => {
    if (!view.on) return;
    const timer = setTimeout(() => void sync.run(), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [sync, view.on, sessions, plans, customExercises]);

  useEffect(() => {
    if (view.phase !== "waiting") return;
    const timer = setTimeout(() => void sync.run(), RETRY_MS);
    return () => clearTimeout(timer);
  }, [sync, view.phase]);

  return { ...view, turnOn: sync.turnOn, turnOff: sync.turnOff };
}
