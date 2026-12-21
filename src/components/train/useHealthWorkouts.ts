import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { msg } from "../../i18n";
import {
  APPLE_HEALTH_ENABLED_EVENT, appleHealthConnectErrorMessage, connectAppleHealth,
  isAppleHealthEnabled, readRecentWorkouts, supportsRecentWorkouts,
} from "../../lib/appleHealth";
import { APPLE_HEALTH_READS_EVENT, isAppleHealthReadOn, setAppleHealthReadOn } from "../../lib/appleHealthReads";
import { DAY_CUTOFF_EVENT } from "../../lib/dates";
import { parseHealthWorkouts, workoutTimeline, type HealthWorkout } from "../../lib/train/healthWorkouts";
import type { WorkoutSession } from "../../lib/train/types";

type Status = "hidden" | "connect" | "off" | "loading" | "ready" | "error";
type State = { status: Status; rows: HealthWorkout[]; error?: string };

export function useHealthWorkouts(sessions: WorkoutSession[], suspended: boolean) {
  const [state, setState] = useState<State>({ status: "hidden", rows: [] });
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const token = ++generation.current;
    if (suspended || !supportsRecentWorkouts()) return setState({ status: "hidden", rows: [] });
    if (!isAppleHealthEnabled()) return setState({ status: "connect", rows: [] });
    if (!isAppleHealthReadOn("workouts")) return setState({ status: "off", rows: [] });
    setState(old => ({ status: "loading", rows: old.rows }));
    try {
      const result = await readRecentWorkouts();
      if (token !== generation.current) return;
      setState({ status: "ready", rows: parseHealthWorkouts(result, isAppleHealthReadOn("activeEnergy")) });
    } catch {
      if (token === generation.current) setState({ status: "error", rows: [], error: msg("Couldn’t read workouts. Check Apple Health access and try again.") });
    }
  }, [suspended]);

  useEffect(() => {
    void refresh();
    if (suspended || !supportsRecentWorkouts()) return;
    const resume = () => { if (!document.hidden) void refresh(); };
    const reset = () => { setState({ status: "hidden", rows: [] }); void refresh(); };
    const events = [APPLE_HEALTH_ENABLED_EVENT, APPLE_HEALTH_READS_EVENT, DAY_CUTOFF_EVENT, "mike:training-erased"];
    events.forEach(event => window.addEventListener(event, reset));
    document.addEventListener("visibilitychange", resume);
    return () => {
      generation.current++;
      events.forEach(event => window.removeEventListener(event, reset));
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh, suspended]);

  async function sync() {
    if (!isAppleHealthEnabled()) {
      setState({ status: "loading", rows: [] });
      const error = appleHealthConnectErrorMessage(await connectAppleHealth());
      if (error) setState({ status: "connect", rows: [], error });
    } else if (!isAppleHealthReadOn("workouts")) {
      if (!setAppleHealthReadOn("workouts", true)) setState({ status: "off", rows: [], error: msg("Couldn’t save this setting.") });
    } else await refresh();
  }

  const timeline = useMemo(() => workoutTimeline(sessions, state.rows), [sessions, state.rows]);
  return { ...timeline, status: state.status, error: state.error, sync };
}
