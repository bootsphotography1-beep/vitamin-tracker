import { trackFirst } from "../../lib/analytics";
import { useCallback, createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useT } from "../../i18n";
import { usePremium } from "../../state/PremiumContext";
import { COACH_STORAGE_KEY } from "../../lib/coach/types";
import { todayKey } from "../../lib/dates";
import { readTraining, type Training } from "../../lib/train/workout";
import { askForRestAlerts, setRestEnd, type RestAlert } from "../../lib/nativeNotifications";
import { syncWorkoutActivity } from "../../lib/nativeWorkout";
import { restAlert, workoutActivity } from "../../lib/train/workoutActivity";
import { coachEnabled } from "../../lib/mikeFeatures";
import { TrainOverlays } from "./TrainOverlays";
import { useWorkoutHeartRate } from "./useHeartRate";
import { restGain } from "../../lib/train/restSound";
import { useRestCues } from "./useRestCues";
import { useTrainingWidget } from "./useTrainingWidget";
import { useWatchWorkout } from "./useWatchWorkout";
import { useHealthWorkouts } from "./useHealthWorkouts";
import { useWorkoutSync, type WorkoutSyncApi } from "./useWorkoutSync";
import { navItem, type NavItemId } from "../navItems";
import { useSetRecord } from "./useSetRecord";
import "./train.css";

type Page = "mealEntry" | "workoutEntry" | "logger" | "chat" | "quick" | "summary" | "records" | null;
interface Value {
  health: ReturnType<typeof useHealthWorkouts>;
  sync: WorkoutSyncApi;
  heartRateMessage: string;
  setProgress: ReturnType<typeof useSetRecord>;
  saveSession: (session: Training["sessions"][number], attachTo?: string) => boolean;
  data: Training; setData: Dispatch<SetStateAction<Training>>; today: string;
  premium: boolean; coaching: boolean;
  page: Page; backLabel: string; show: (p: Page, origin?: NavItemId) => void;
}
const Context = createContext<Value | null>(null);
export const useTrainingOptional = () => useContext(Context);
export function useTraining() {
  const value = useTrainingOptional();
  if (!value) throw new Error("Missing Train provider");
  return value;
}

export function TrainingProvider({ children, suspended }: { children: ReactNode; suspended: boolean }) {
  const t = useT();
  // Coach is `mike_pro` only: RevenueCat, a Supabase entitlement or a founding claim (PremiumContext).
  const { isPremium: premium } = usePremium();
  const [data, setData] = useState(readTraining);
  const health = useHealthWorkouts(data.sessions, suspended);
  const [failed, setFailed] = useState(false);
  // These are overlays. Opening one never selects a tab. Preserve the same
  // destination through handoffs such as Coach → meal entry.
  const [{ page, origin }, setOverlay] = useState<{ page: Page; origin: NavItemId }>({ page: null, origin: "diary" });
  const show = useCallback((page: Page, from?: NavItemId) => {
    setOverlay(previous => {
      const origin = from ?? (previous.page ? previous.origin : "diary");
      return previous.page === page && previous.origin === origin ? previous : { page, origin };
    });
  }, []);
  const backLabel = navItem(origin)!.label;
  const today = todayKey();
  const coaching = coachEnabled() && premium && data.settings.enabled;
  useLayoutEffect(() => {
    try { localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(data)); setFailed(false); }
    catch { setFailed(true); }
  }, [data]);
  useEffect(() => {
    const reset = () => { show(null); setData(readTraining()); };
    window.addEventListener("mike:training-erased", reset);
    return () => window.removeEventListener("mike:training-erased", reset);
  }, []);
  const sync = useWorkoutSync(data, setData);
  // Only acknowledge an imported workout after local persistence succeeds.
  function saveSession(session: Training["sessions"][number], attachTo?: string) {
    const target = attachTo ? health.byId.get(attachTo)?.session : undefined;
    if (attachTo && (!target?.endedAt || target.exercises.length || data.sessions.some(s => s.id === attachTo))) return false;
    if (data.sessions.some(s => s.id === session.id)) return true;
    const entry = target ? {
      ...target, editVersion: 1, updatedAt: session.updatedAt,
      exercises: session.exercises.map(ex => ({
        ...ex, sets: ex.sets.map(set => ({ ...set, completedAt: target.endedAt! })),
      })),
    } : { ...session, untimed: true };
    const next = { ...data, sessions: [...data.sessions, entry] };
    try { localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(next)); }
    catch { setFailed(true); return false; }
    trackFirst("first_workout_logged");
    setData(next);
    return true;
  }
  const draft = suspended ? undefined : data.draft;
  const setProgress = useSetRecord(draft, data.sessions);
  // suspendedDraft tells the heart-rate hook a hidden draft is still stored:
  // disarming the native detector then would erase sets logged while locked.
  const heartRateMessage = useWorkoutHeartRate(draft && data.settings.heartRate, draft, setData, {
    suspendedDraft: suspended && !!data.draft,
    restSound: data.settings.restTimerSound,
  });
  const { restTimerSound: restSound, restTimerTone: restTone, restTimerVolume: restVolume } = data.settings;
  const alert = JSON.stringify({ ...restAlert(data.draft?.timer, restSound, restTone), volume: restGain(restVolume) });
  useEffect(() => {
    const next: RestAlert = JSON.parse(alert);
    void setRestEnd(next);
    if (!next.endAt) return;
    let current = true;
    void askForRestAlerts().then(allowed => { if (allowed && current) void setRestEnd(next); });
    // A trip to iOS Settings can enable alerts during a running rest.
    const resume = () => {
      if (!document.hidden && next.endAt > Date.now()) void setRestEnd(next);
    };
    document.addEventListener("visibilitychange", resume);
    return () => { current = false; document.removeEventListener("visibilitychange", resume); };
  }, [alert]);
  useRestCues(draft?.timer, restSound, restTone, restVolume);
  // The Live Activity hears about a change only when something it shows changed.
  const activity = useMemo(() => data.draft ? JSON.stringify(workoutActivity(data.draft)) : "", [data.draft, t]);
  useEffect(() => { void syncWorkoutActivity(activity ? JSON.parse(activity) : null); }, [activity]);
  useTrainingWidget(data);
  useWatchWorkout(data, setData);
  return <Context.Provider value={{ data, setData, health, sync, heartRateMessage, setProgress, saveSession, today, premium, coaching, page, backLabel, show }}>
    {children}
    {!suspended && <TrainOverlays />}
    {failed && <div role="alert" className="tr-storage">{t("Device storage is full. Your latest changes haven’t been saved.")}</div>}
  </Context.Provider>;
}
