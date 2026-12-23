import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DAY_CUTOFF_EVENT, todayKey } from "../lib/dates";
import { hydrationDay, HYDRATION_EVENT, loadHydration } from "../lib/hydration";
import { deviceTimeZone } from "../lib/localTime";
import {
  clearWaterReminders,
  isNativeNotificationsAvailable,
  syncWaterReminders,
} from "../lib/nativeNotifications";
import { defaultSchedule } from "../lib/reminderSchedule";
import { setVisibleInterval } from "../lib/visibleInterval";
import {
  loadWaterReminders,
  planWaterReminders,
  saveWaterReminders,
  WATER_REMINDERS_STORAGE_KEY,
  type PersistedWaterReminders,
  type WaterReminderPlan,
  type WaterReminderSettings,
} from "../lib/waterReminders";
import { useLocale } from "../i18n";
import { useRemindersOptional } from "./ReminderContext";

/**
 * Randomized ~hourly water reminders at runtime.
 *
 * Runs the pure planner (lib/waterReminders.ts) on launch, on return to the
 * foreground, after every hydration log (HYDRATION_EVENT), after a settings
 * change and on a time-zone change, and replaces the pending native requests
 * each time. The iOS 64-pending cap is respected by budgeting against the
 * other reminder types' pending count.
 *
 * Privacy: settings live in `mike:water-reminders:v1` on this device only.
 * Nothing here calls analytics, RevenueCat or the AI services, and no
 * structured hydration data crosses the native bridge (only the copy, the
 * fire time and an opaque id).
 */

export interface WaterReminderContextValue {
  settings: WaterReminderSettings;
  updateSettings(patch: Partial<WaterReminderSettings>): void;
  /** The master switch as the person sees it: on, and iOS allows notifications. */
  effectiveEnabled: boolean;
  /** The current plan (for Settings' preview). */
  plan: WaterReminderPlan;
  /** How many reminders are currently pending natively. */
  pendingCount: number;
}

const WaterReminderContext = createContext<WaterReminderContextValue | null>(null);

const TICK_MS = 60_000;

export function WaterReminderProvider({ children }: { children: ReactNode }) {
  const reminders = useRemindersOptional();
  const native = isNativeNotificationsAvailable();

  const [store, setStore] = useState<PersistedWaterReminders>(() => loadWaterReminders());
  const storeRef = useRef(store);
  storeRef.current = store;
  const [now, setNow] = useState(() => Date.now());
  const [timeZone, setTimeZone] = useState(() => deviceTimeZone() ?? "UTC");
  // Hydration state version: bumped on every HYDRATION_EVENT so the plan re-runs.
  const [hydrationVersion, setHydrationVersion] = useState(0);

  useEffect(() => {
    saveWaterReminders(store);
  }, [store]);

  // A switch change in another tab must cancel its peers' timers.
  useEffect(() => {
    const reload = (event: StorageEvent) => {
      if (event.key !== null && event.key !== WATER_REMINDERS_STORAGE_KEY) return;
      const latest = loadWaterReminders();
      setStore((prev) => (JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest));
    };
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);

  // Re-plan when water is logged or undone.
  useEffect(() => {
    const onHydration = () => setHydrationVersion((v) => v + 1);
    window.addEventListener(HYDRATION_EVENT, onHydration);
    return () => window.removeEventListener(HYDRATION_EVENT, onHydration);
  }, []);

  // The clock and the zone are injected into the planner, never read inside it.
  useEffect(() => {
    const tick = () => {
      const t = Date.now();
      setNow((prev) => (Math.floor(t / 60_000) === Math.floor(prev / 60_000) ? prev : t));
      setTimeZone(deviceTimeZone() ?? "UTC");
    };
    const stop = setVisibleInterval(tick, TICK_MS);
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(DAY_CUTOFF_EVENT, tick);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(DAY_CUTOFF_EVENT, tick);
    };
  }, []);

  const access = reminders?.nativeNotificationAccess;
  const effectiveEnabled = store.settings.enabled
    && native
    && (access?.status === "authorized" || access?.status === "provisional");

  // The schedule (with quiet hours) comes from the reminder context, exactly
  // as meal check-ins use it. Falls back to the default schedule.
  const schedule = useMemo(
    () => reminders?.schedule ?? { ...defaultSchedule(timeZone), ...reminders?.quietHours },
    [reminders?.schedule, reminders?.quietHours, timeZone],
  );

  // How many pending slots the other reminder types already use. This is
  // reported by the reminder context (meal check-ins + daily reminders) plus
  // one for the nutrient nudge.
  const otherPendingCount = useMemo(() => {
    const checkIns = reminders?.pendingCheckIns?.length ?? 0;
    const nudge = 1; // nutrient nudges keep at most one pending
    return checkIns + nudge;
  }, [reminders?.pendingCheckIns]);

  const locale = useLocale();

  const plan = useMemo(() => {
    const hydration = loadHydration();
    const day = hydrationDay(hydration, todayKey());
    return planWaterReminders({
      settings: { ...store.settings, enabled: effectiveEnabled },
      schedule,
      timeZone,
      salt: store.salt,
      nowMs: now,
      totalMl: day.totalMl,
      goalMl: day.goalMl,
      otherPendingCount,
    });
  }, [store.settings, store.salt, effectiveEnabled, schedule, timeZone, now, otherPendingCount, hydrationVersion, locale]);

  // Replace only when the wire payload changes. The native plugin serializes
  // these writes (including clears) and removes only its water prefix.
  const lastPayload = useRef<string | null>(null);
  useEffect(() => {
    if (!native) return;
    const items = plan.requests;
    const payload = JSON.stringify(items);
    if (lastPayload.current === payload) return;
    lastPayload.current = payload;
    if (!items.length) {
      void clearWaterReminders().then((cleared) => {
        if (cleared === false && lastPayload.current === payload) lastPayload.current = null;
      });
      return;
    }
    void syncWaterReminders(items).then(({ scheduled, skipped }) => {
      if (lastPayload.current === payload && (skipped || scheduled !== items.length)) {
        lastPayload.current = null;
      }
    });
  }, [native, plan]);

  const updateSettings = useCallback((patch: Partial<WaterReminderSettings>) => {
    setStore((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
  }, []);

  const value = useMemo<WaterReminderContextValue>(
    () => ({
      settings: store.settings,
      updateSettings,
      effectiveEnabled,
      plan,
      pendingCount: plan.requests.length,
    }),
    [store.settings, updateSettings, effectiveEnabled, plan],
  );

  return <WaterReminderContext.Provider value={value}>{children}</WaterReminderContext.Provider>;
}

export function useWaterReminders(): WaterReminderContextValue {
  const ctx = useContext(WaterReminderContext);
  if (!ctx) throw new Error("useWaterReminders outside provider");
  return ctx;
}

/** The water reminder state, or null when there is no provider. */
export function useWaterRemindersOptional(): WaterReminderContextValue | null {
  return useContext(WaterReminderContext);
}
