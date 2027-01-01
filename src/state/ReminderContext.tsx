import { formatNumber, t, useLocale } from "../i18n";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FOODS } from "../data/foods";
import { CONSENT_VERSION, MAX_LEAD_MINUTES, MIN_LEAD_MINUTES, SNOOZE_MINUTES } from "../data/planVersions";
import { computeTotals } from "../lib/nutrition";
import { getFoodResolver } from "../lib/foods";
import { getTrackingStreaks } from "../lib/trackingStreaks";
import { DAY_CUTOFF_EVENT, getDayCutoffHour, localDateKey } from "../lib/dates";
import { buildTodayWidgetSnapshot } from "../lib/todayWidgetSnapshot";
import { useNutritionProfile } from "../components/reference/useNutritionProfile";
import {
  buildMealCheckInWidgetSnapshot,
  buildMissedMealScheduleItems,
  type MissedMealScheduleItem,
  mealRemindersEnabled,
  NOTIFICATION_PRIVACY_KEY,
  type MealCheckInWidgetSnapshot,
  type NotificationPrivacyMode,
} from "../lib/mealCheckInNotifications";
import { glp1ProfileFromStored } from "../lib/glp1Profile";
import {
  buildMealReminders, loadMealSettings, loadMealTimes, MEAL_SETTINGS_KEY, MEAL_TIMES_KEY,
  mealDiaryFor, readMealSettings, reconcileMealTimes, type MealSettings,
} from "../lib/mealReminders";
import { isUuid } from "../lib/sync/types";
import { useAuthOptional } from "./AuthContext";
import { useDevicePrefs, useTodayProteinFocus } from "./devicePrefs";
import { useDiaryMeals } from "./useDiaryMeals";
import {
  clearMealReminders,
  getNotificationAccessStatus,
  isNativeNotificationsAvailable,
  requestNotificationAccess,
  sendTestMealNotification,
  syncMealCheckInReminders,
  syncTodayWidgetSnapshot,
  syncWidgetSnapshot,
  type MikeNotificationAccessResult,
  type NotificationAccessStatus,
} from "../lib/nativeNotifications";
import {
  buildDailyReminderItems,
  loadDailyReminder,
  loadOpenHours,
  saveDailyReminder,
  type DailyReminderSettings,
  type DailyReminderSource,
} from "../lib/dailyReminder";
import { localDateInZone, deviceTimeZone } from "../lib/localTime";
import { setVisibleInterval } from "../lib/visibleInterval";
import {
  isInsideQuietWindow,
  isPastBedtime,
  planMealOpportunities,
  type MealOpportunity,
  type MealPlan,
} from "../lib/mealPlan";
import {
  defaultSchedule,
  isValidLeadMinutes,
  loadReminders,
  saveReminders,
  validateSchedule,
  type Ledger,
  type PersistedReminders,
  type ReminderConsent,
  type ReminderPreferences,
  type ReminderSchedule,
  type ScheduleIssue,
} from "../lib/reminderSchedule";
import { useAppState } from "./AppStateContext";

/** Reminder state: the user's rhythm, their consent, the handled-occurrence
 *  ledger and the plan that follows from them.
 *
 *  The plan is a pure function of these inputs plus an injected clock, so a
 *  diary edit, a preference change or a re-plan can never quietly hand out
 *  an extra idea: the occurrence keys are stable and the caps are recomputed
 *  from the same deterministic occurrence set. */

export interface ReminderContextValue {
  schedule: ReminderSchedule | null;
  consent: ReminderConsent;
  preferences: ReminderPreferences;
  ledger: Ledger;
  pausedDates: string[];
  plan: MealPlan;
  planRevision: number;
  /** The clock the plan was computed with. */
  now: Date;
  /** The local day being planned, in the schedule's time zone. */
  localDate: string;
  /** The zone the plan is computed in. */
  timeZone: string;
  storageError: string | null;
  /** True when the diary's day and the schedule's day disagree. */
  zoneMismatch: boolean;
  /** Notification privacy mode for native check-ins. */
  privacyMode: NotificationPrivacyMode;
  setPrivacyMode(mode: NotificationPrivacyMode): void;
  /** Sanitized widget snapshot (always built, even on web). */
  widgetSnapshot: MealCheckInWidgetSnapshot;
  /** Native notification access state. */
  nativeNotificationAccess: MikeNotificationAccessResult;
  /** Explicit user action to enable native notifications. Resolves with the access afterwards
   *  (null when not on iOS or a request is already running). */
  enableNativeNotifications(): Promise<MikeNotificationAccessResult | null>;
  /** Re-read the access state (after the person returns from iOS Settings). */
  refreshNativeNotificationAccess(): Promise<void>;
  /** Shared quiet hours for every Mike notification. */
  quietHours: { quietFrom: string; quietUntil: string };
  setQuietHours(quiet: { quietFrom: string; quietUntil: string }): void;
  /** Meal and weekly check-ins about to be scheduled (fire time and kind only). */
  pendingCheckIns: readonly { fireAt: number; kind: "meal" | "weekly" }[];
  /** The next GLP-1 check-in, exactly as it will be delivered. Null when none is planned. On-device only. */
  nextCheckIn: MissedMealScheduleItem | null;
  /** Opt-in daily reminder settings and actions. */
  dailyReminder: DailyReminderSettings;
  mealSettings: MealSettings;
  mealDiary: ReturnType<typeof mealDiaryFor>;
  setMealSettings(settings: MealSettings): void;
  /** Whether a daily reminder can actually be delivered here (native iOS). */
  dailyReminderAvailable: boolean;
  enableDailyReminder(options?: {
    hour?: number;
    minute?: number;
    source?: DailyReminderSource;
  }): Promise<{ ok: boolean; permission: NotificationAccessStatus }>;
  disableDailyReminder(): void;
  setDailyReminderTime(time: { hour: number; minute: number }): void;
  /** Send a test notification using current sanitized preview copy. */
  sendNativeTestNotification(): Promise<boolean>;
  saveSchedule(schedule: ReminderSchedule): { ok: boolean; issues: ScheduleIssue[] };
  grantConsent(): void;
  revokeConsent(): void;
  setLeadMinutes(minutes: number): { ok: boolean; error?: string };
  snooze(opportunity: MealOpportunity): { ok: boolean; message: string };
  skip(opportunity: MealOpportunity): { ok: boolean; message: string };
  nextCandidate(opportunity: MealOpportunity): { ok: boolean; message: string };
  pauseToday(): void;
  resumeToday(): void;
  isPaused(date: string): boolean;
}

const ReminderContext = createContext<ReminderContextValue | null>(null);

type Action =
  | { type: "replace"; state: PersistedReminders }
  | { type: "setSchedule"; schedule: ReminderSchedule }
  | { type: "setConsent"; consent: ReminderConsent }
  | { type: "setPreferences"; preferences: ReminderPreferences }
  | { type: "setLedger"; ledger: Ledger }
  | { type: "setPaused"; pausedDates: string[] }
  | { type: "setQuietHours"; quietHours: { quietFrom: string; quietUntil: string } }
  | { type: "bumpRevision" };

function reducer(state: PersistedReminders, action: Action): PersistedReminders {
  switch (action.type) {
    case "replace":
      return action.state;
    case "setSchedule":
      return { ...state, schedule: action.schedule, planRevision: state.planRevision + 1 };
    case "setConsent":
      return { ...state, consent: action.consent, planRevision: state.planRevision + 1 };
    case "setPreferences":
      return { ...state, preferences: action.preferences, planRevision: state.planRevision + 1 };
    case "setLedger":
      return { ...state, ledger: action.ledger };
    case "setPaused":
      return { ...state, pausedDates: action.pausedDates, planRevision: state.planRevision + 1 };
    case "setQuietHours":
      return {
        ...state,
        quietHours: action.quietHours,
        schedule: state.schedule ? { ...state.schedule, ...action.quietHours } : state.schedule,
        planRevision: state.planRevision + 1,
      };
    case "bumpRevision":
      return { ...state, planRevision: state.planRevision + 1 };
    default:
      return state;
  }
}

export function ReminderProvider({ children }: { children: ReactNode }) {
  const { state: appState } = useAppState();
  const { profile, targets } = useNutritionProfile();
  const nativeAvailable = isNativeNotificationsAvailable();
  const [stored, dispatch] = useReducer(reducer, undefined, () => loadReminders().state);
  const [dailyReminder, setDailyReminder] = useState<DailyReminderSettings>(() => loadDailyReminder());
  const account = useAuthOptional()?.user?.id;
  const owner = account && isUuid(account) ? account : null;
  const scope = account ? ":" + account : "";
  const [revision, refreshSettings] = useReducer((n: number) => n + 1, 0);
  const savedMeals = useMemo(() => loadMealSettings(scope), [scope, revision]);
  const mealSettings = useMemo(() => savedMeals ?? readMealSettings(null), [savedMeals]);
  const mealDiary = useMemo(() => nativeAvailable ? mealDiaryFor(appState.diary, owner) : [], [nativeAvailable, appState.diary, owner]);
  const deadlines = useMemo(() => ({ current: loadMealTimes(scope) }), [scope]);
  const [storageError, setStorageError] = useState<string | null>(null);
  const setMealSettings = useCallback((settings: MealSettings) => {
    try {
      localStorage.setItem(MEAL_SETTINGS_KEY + scope, JSON.stringify(settings));
      refreshSettings();
    }
    catch { setStorageError(t("Your reminder settings couldn't be saved. Your changes are still here.")); }
  }, [scope]);
  const [now, setNow] = useState(() => new Date());

  const [privacyMode, setPrivacyModeState] = useState<NotificationPrivacyMode>(() => {
    try {
      if (window.localStorage.getItem(NOTIFICATION_PRIVACY_KEY) === "progress") return "progress";
    } catch {
      // Lock-screen details stay private when preferences cannot be read.
    }
    return "private";
  });
  const setPrivacyMode = useCallback((mode: NotificationPrivacyMode) => {
    setPrivacyModeState(mode);
    try {
      window.localStorage.setItem(NOTIFICATION_PRIVACY_KEY, mode);
    } catch {
      // The change still applies to the current session.
    }
  }, []);

  const [nativeAccess, setNativeAccess] = useState<MikeNotificationAccessResult>({
    supported: false, status: "not_determined", widgetKitAvailable: false,
  });
  const accessQuery = useRef(0);
  const askingForAccess = useRef(false);

  // The clock is injected, never read inside the planner. It rests while the
  // page is hidden (a workout with a wearable keeps this JS alive behind the
  // lock screen) and runs once on return. The state only moves when the minute
  // did, so a tick inside the same minute never re-renders the plan's
  // consumers; a reminder boundary is never missed because the first tick that
  // sees the new minute moves the clock, and returning to visible reads it
  // outright.
  useEffect(() => {
    const stop = setVisibleInterval(() => {
      setNow((prev) => {
        const next = new Date();
        return Math.floor(next.getTime() / 60_000) === Math.floor(prev.getTime() / 60_000) ? prev : next;
      });
    }, 30_000);
    const onVisible = () => {
      if (!document.hidden) setNow(new Date());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const refreshNativeNotificationAccess = useCallback(async () => {
    if (!nativeAvailable || askingForAccess.current) return;
    const query = ++accessQuery.current;
    const status = await getNotificationAccessStatus();
    if (accessQuery.current === query) setNativeAccess(status);
  }, [nativeAvailable]);

  useEffect(() => {
    if (!nativeAvailable) return;
    const refresh = refreshNativeNotificationAccess;
    void refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        setNow(new Date());
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(DAY_CUTOFF_EVENT, onVisibility);
    return () => {
      accessQuery.current++;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(DAY_CUTOFF_EVENT, onVisibility);
    };
  }, [nativeAvailable, refreshNativeNotificationAccess]);

  const timeZone = stored.schedule?.timeZone ?? deviceTimeZone() ?? "UTC";
  const localDate = localDateInZone(now.getTime(), timeZone);
  const deviceDate = localDateInZone(now.getTime(), deviceTimeZone() ?? "UTC");

  const foods = useMemo(() => FOODS, []);
  const getFood = useMemo(() => getFoodResolver(appState.customFoods), [appState.customFoods]);
  const cutoffHour = getDayCutoffHour();
  const widgetDate = localDateKey(now, cutoffHour);

  const proteinFocus = useTodayProteinFocus();
  useEffect(() => {
    if (!nativeAvailable) return;
    void syncTodayWidgetSnapshot(buildTodayWidgetSnapshot(
      appState.diary, getFood, profile, targets, widgetDate, cutoffHour, Date.now(), proteinFocus,
    ));
  }, [appState.diary, cutoffHour, getFood, nativeAvailable, profile, proteinFocus, targets, widgetDate]);

  const energyLogged = useMemo(() => {
    const realEntries = appState.diary.filter((entry) => !entry.id.startsWith("demo-") && entry.date === localDate);
    const energy = computeTotals(realEntries, getFood).totals.energy;
    return energy.complete ? energy.sum : null;
  }, [appState.diary, getFood, localDate]);

  const energyTarget = targets?.energy ?? 2000;
  const streakDays = useMemo(() => getTrackingStreaks(appState.diary, now).days, [appState.diary, now]);

  const planInput = useMemo(
    () => ({
      now,
      localDate,
      schedule: stored.schedule,
      consent: stored.consent,
      preferences: stored.preferences,
      diet: appState.preferences.diet,
      exclusions: appState.preferences.exclusions,
      diary: appState.diary,
      foods,
      ledger: stored.ledger,
      paused: stored.pausedDates.includes(localDate),
      planRevision: stored.planRevision,
    }),
    [
      now,
      localDate,
      stored.schedule,
      stored.consent,
      stored.preferences,
      stored.ledger,
      stored.pausedDates,
      stored.planRevision,
      appState.preferences,
      appState.diary,
      foods,
    ],
  );

  const result = useMemo(() => planMealOpportunities(planInput), [planInput]);

  // The GLP-1 profile comes from the device-only preferences. Changing
  // either changes checkInInput, which re-plans and re-syncs the native reminders.
  const devicePrefs = useDevicePrefs();
  const glp1 = useMemo(
    () => glp1ProfileFromStored(devicePrefs),
    [devicePrefs.glp1, devicePrefs.glp1Schedule],
  );

  // A hidden default meal gets no check-in, so the schedule re-plans when the person's meals change.
  const diaryMeals = useDiaryMeals();
  /* The meal-schedule editor was retired, so nobody has a saved schedule any more, and without one the
   * planner returns nothing: a Yes to GLP-1 asked for permission and then never scheduled a reminder.
   * The standard meal times stand in, in the device's own zone, with the quiet hours from Settings. */
  const checkInZone = deviceTimeZone() ?? "UTC";
  const checkInSchedule = useMemo(
    () => stored.schedule ?? { ...defaultSchedule(checkInZone), ...stored.quietHours },
    [stored.schedule, stored.quietHours, checkInZone],
  );
  const checkInInput = useMemo(
    () => ({
      meals: diaryMeals.config,
      schedule: checkInSchedule,
      diary: appState.diary,
      energyLogged,
      energyTarget,
      streakDays,
      privacyMode,
      now,
      pausedDates: stored.pausedDates,
      glp1,
    }),
    [diaryMeals.config, checkInSchedule, appState.diary, energyLogged, energyTarget, streakDays, privacyMode, now, stored.pausedDates, glp1],
  );
  const locale = useLocale();
  const widgetSnapshot = useMemo(() => buildMealCheckInWidgetSnapshot(checkInInput), [checkInInput, locale]);
  // The existing GLP-1 check-ins keep their own consent and weekly cadence.
  const missedItems = useMemo(
    () => mealRemindersEnabled(glp1) ? buildMissedMealScheduleItems(checkInInput) : [],
    [checkInInput, glp1],
  );
  const adaptiveItems = useMemo(() => buildMealReminders({
    settings: mealSettings, diary: mealDiary, meals: diaryMeals.config, privacyMode,
    schedule: { ...checkInSchedule, timeZone: checkInZone }, pausedDates: stored.pausedDates, now,
  }), [mealSettings, mealDiary, diaryMeals.config, privacyMode, checkInSchedule, checkInZone, stored.pausedDates, now, locale]);
  const nextCheckIn = savedMeals && missedItems[0]?.kind === "meal"
    ? adaptiveItems[0] ?? null : missedItems[0] ?? null;
  const openHours = useMemo(() => loadOpenHours(), [now, dailyReminder]);
  const dailyItems = useMemo(
    () =>
      dailyReminder.enabled
        ? buildDailyReminderItems({
            settings: dailyReminder,
            openHours,
            diary: appState.diary,
            now,
            streakDays,
            schedule: stored.schedule,
            privacyMode,
          })
        : [],
    [dailyReminder, openHours, appState.diary, now, streakDays, stored.schedule, privacyMode],
  );

  // Only one planner owns a meal slot. Keep weekly check-ins and unrelated streak reminders.
  const reminderPlan = useMemo(() => {
    const meals = savedMeals ? [...adaptiveItems, ...missedItems.filter(x => x.kind === "weekly")] : missedItems;
    const ids = new Set(adaptiveItems.map(item => item.id));
    if (mealSettings.enabled) {
      for (const [id, due] of Object.entries(deadlines.current)) {
        if (due <= now.getTime()) ids.add(id);
      }
    }
    const daily = dailyItems.filter(item => !item.mealSlot || !ids.has(item.id.replace("daily@", item.mealSlot + "@")));
    const planned = [...daily, ...meals].sort((a, b) => Date.parse(a.fireAt) - Date.parse(b.fireAt));
    return reconcileMealTimes(planned, deadlines.current, Date.now());
  }, [dailyItems, missedItems, adaptiveItems, mealSettings.enabled, savedMeals, deadlines, now]);
  const reminderItems = reminderPlan.items;
  const pendingCheckIns = useMemo(
    () => reminderItems.map((item) => ({ fireAt: Date.parse(item.fireAt), kind: item.kind === "weekly" ? "weekly" as const : "meal" as const })),
    [reminderItems],
  );
  const quietHours = useMemo(
    () => stored.schedule
      ? { quietFrom: stored.schedule.quietFrom, quietUntil: stored.schedule.quietUntil }
      : stored.quietHours ?? { quietFrom: "21:30", quietUntil: "07:00" },
    [stored.schedule, stored.quietHours],
  );
  const setQuietHours = useCallback((quiet: { quietFrom: string; quietUntil: string }) => {
    dispatch({ type: "setQuietHours", quietHours: quiet });
  }, []);

  // The planner reports the occurrences it offered; the ledger keeps them
  // so a later revision cannot hand out a second idea for the same meal.
  useEffect(() => {
    if (result.ledger !== stored.ledger) {
      dispatch({ type: "setLedger", ledger: result.ledger });
    }
  }, [result.ledger, stored.ledger]);

  // Persist. The reminder state lives in its own key, so the diary and the
  // custom foods are never touched by it.
  useEffect(() => {
    const error = saveReminders({ ...stored, inputRevision: result.plan.inputRevision });
    setStorageError((prev) => (prev === error ? prev : error));
  }, [stored, result.plan.inputRevision]);

  const lastWidgetSnapshot = useRef<string | null>(null);
  useEffect(() => {
    if (!nativeAvailable) return;
    const serialized = JSON.stringify(widgetSnapshot);
    if (lastWidgetSnapshot.current === serialized) return;
    lastWidgetSnapshot.current = serialized;
    void syncWidgetSnapshot(widgetSnapshot);
  }, [nativeAvailable, widgetSnapshot]);

  // Swift diffs the whole set on its serial queue. A separate clear before sync
  // could let an older async call re-add a meal that was just logged.
  const lastReminderPayload = useRef<string | null>(null);
  useEffect(() => {
    if (!nativeAvailable || !nativeAccess.supported) return;
    // Access is part of the payload: a grant (or a refusal) syncs once, and a refused queue is not retried
    // on every clock tick.
    const payload = JSON.stringify([scope, nativeAccess.status, reminderItems]);
    if (lastReminderPayload.current === payload) return;
    lastReminderPayload.current = payload;
    const expected = nativeAccess.status === "authorized" || nativeAccess.status === "provisional";
    deadlines.current = expected ? reminderPlan.times : reconcileMealTimes([], deadlines.current, Date.now()).times;
    try { localStorage.setItem(MEAL_TIMES_KEY + scope, JSON.stringify(deadlines.current)); }
    catch { /* Still deduplicate during this session. */ }
    if (!reminderItems.length) {
      void clearMealReminders();
      return;
    }

    void syncMealCheckInReminders({ items: reminderItems })
      .then(({ scheduled, skipped }) => {
        if (lastReminderPayload.current === payload && expected && (skipped || scheduled !== reminderItems.length)) {
          lastReminderPayload.current = null;
        }
      });
  }, [nativeAvailable, nativeAccess.supported, nativeAccess.status, reminderItems, reminderPlan, deadlines, scope]);

  const saveSchedule = useCallback(
    (schedule: ReminderSchedule) => {
      const issues: ScheduleIssue[] = validateSchedule(schedule);
      if (issues.length) return { ok: false, issues };
      const saved: ReminderSchedule = {
        ...schedule,
        revision: (stored.schedule?.revision ?? 0) + 1,
        savedAt: Date.now(),
      };
      dispatch({ type: "setSchedule", schedule: saved });
      return { ok: true, issues: [] };
    },
    [stored.schedule],
  );

  const grantConsent = useCallback(() => {
    dispatch({
      type: "setConsent",
      consent: { version: CONSENT_VERSION, granted: true, grantedAt: Date.now(), revokedAt: null },
    });
  }, []);

  const revokeConsent = useCallback(() => {
    dispatch({
      type: "setConsent",
      consent: { ...stored.consent, granted: false, revokedAt: Date.now() },
    });
  }, [stored.consent]);

  const setLeadMinutes = useCallback(
    (minutes: number) => {
      if (!isValidLeadMinutes(minutes)) {
        return { ok: false, error: t("Use a lead time between {min} and {max} minutes.", { min: MIN_LEAD_MINUTES, max: MAX_LEAD_MINUTES }) };
      }
      dispatch({ type: "setPreferences", preferences: { ...stored.preferences, leadMinutes: Math.round(minutes) } });
      return { ok: true };
    },
    [stored.preferences],
  );

  const snooze = useCallback(
    (opportunity: MealOpportunity) => {
      const key = opportunity.occurrence.occurrenceKey;
      const existing = stored.ledger[key];
      if (existing?.state === "snoozed") {
        return { ok: false, message: t("You have already snoozed this one.") };
      }
      const planned = opportunity.occurrence.plannedEpochMs;
      if (planned == null) return { ok: false, message: t("This idea has no time to snooze.") };
      const snoozeUntilMs = now.getTime() + SNOOZE_MINUTES * 60_000;
      const snoozeUntil = new Date(snoozeUntilMs).toISOString();

      if (snoozeUntilMs > planned) {
        return { ok: false, message: t("This idea is too close to the meal time to snooze.") };
      }
      if (stored.schedule && isInsideQuietWindow(snoozeUntilMs, stored.schedule)) {
        return { ok: false, message: t("Snoozing would land inside your quiet hours, so it was not snoozed.") };
      }
      if (stored.schedule && isPastBedtime(snoozeUntilMs, opportunity.occurrence.localDate, stored.schedule)) {
        return { ok: false, message: t("Snoozing would run past your bedtime, so it was not snoozed.") };
      }
      dispatch({
        type: "setLedger",
        ledger: {
          ...stored.ledger,
          [key]: {
            occurrenceKey: key,
            mealId: opportunity.occurrence.mealId,
            localDate: opportunity.occurrence.localDate,
            state: "snoozed",
            snoozeUntil,
            candidateIndex: existing?.candidateIndex ?? opportunity.candidateIndex,
            updatedAt: now.getTime(),
          },
        },
      });
      return { ok: true, message: t("{minutes, plural, one {Snoozed for # minute.} other {Snoozed for # minutes.}}", { minutes: SNOOZE_MINUTES }) };
    },
    [stored.ledger, stored.schedule, now],
  );

  const skip = useCallback(
    (opportunity: MealOpportunity) => {
      const key = opportunity.occurrence.occurrenceKey;
      dispatch({
        type: "setLedger",
        ledger: {
          ...stored.ledger,
          [key]: {
            occurrenceKey: key,
            mealId: opportunity.occurrence.mealId,
            localDate: opportunity.occurrence.localDate,
            state: "skipped",
            snoozeUntil: null,
            candidateIndex: stored.ledger[key]?.candidateIndex ?? opportunity.candidateIndex,
            updatedAt: now.getTime(),
          },
        },
      });
      return { ok: true, message: t("Skipped. You can still log the meal in your diary.") };
    },
    [stored.ledger, now],
  );

  const nextCandidate = useCallback(
    (opportunity: MealOpportunity) => {
      const key = opportunity.occurrence.occurrenceKey;
      const current = stored.ledger[key]?.candidateIndex ?? opportunity.candidateIndex;
      const next = current + 1;
      if (next >= opportunity.candidates.length) {
        return { ok: false, message: t("No other idea fits this meal right now.") };
      }
      dispatch({
        type: "setLedger",
        ledger: {
          ...stored.ledger,
          [key]: {
            occurrenceKey: key,
            mealId: opportunity.occurrence.mealId,
            localDate: opportunity.occurrence.localDate,
            state: stored.ledger[key]?.state === "snoozed" ? "snoozed" : "offered",
            snoozeUntil: stored.ledger[key]?.snoozeUntil ?? null,
            candidateIndex: next,
            updatedAt: now.getTime(),
          },
        },
      });
      return { ok: true, message: t("Here is another idea.") };
    },
    [stored.ledger, now],
  );

  const enableNativeNotifications = useCallback(async () => {
    if (!nativeAvailable || askingForAccess.current) return null;
    askingForAccess.current = true;
    const query = ++accessQuery.current;
    const access = await requestNotificationAccess();
    askingForAccess.current = false;
    if (accessQuery.current === query) setNativeAccess(access);
    return access;
  }, [nativeAvailable]);

  const enableDailyReminder = useCallback(
    async (options?: { hour?: number; minute?: number; source?: DailyReminderSource }) => {
      // Only a reminder that can be delivered is turned on: native iOS with
      // notifications allowed (or provisionally allowed). The web, a refused
      // or failed permission request, or a request already showing never
      // mark it on.
      if (!nativeAvailable) return { ok: false, permission: nativeAccess.status };
      if (askingForAccess.current) return { ok: false, permission: nativeAccess.status };
      askingForAccess.current = true;
      const query = ++accessQuery.current;
      let access: MikeNotificationAccessResult;
      try {
        access = await requestNotificationAccess();
      } finally {
        askingForAccess.current = false;
      }
      if (accessQuery.current === query) setNativeAccess(access);
      if (!access.supported || (access.status !== "authorized" && access.status !== "provisional")) {
        return { ok: false, permission: access.status };
      }

      const rawHour = options?.hour ?? dailyReminder.hour;
      const rawMinute = options?.minute ?? dailyReminder.minute;
      const hour = Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : 8;
      const minute = Number.isInteger(rawMinute) && rawMinute >= 0 && rawMinute <= 59 ? rawMinute : 0;
      const source = options?.source ?? dailyReminder.source ?? "first-log";
      const next: DailyReminderSettings = {
        enabled: true,
        hour,
        minute,
        source,
        enabledAt: dailyReminder.enabled && dailyReminder.enabledAt > 0 ? dailyReminder.enabledAt : Date.now(),
      };
      saveDailyReminder(next);
      setDailyReminder(next);
      return { ok: true, permission: access.status };
    },
    [dailyReminder, nativeAccess, nativeAvailable],
  );

  const disableDailyReminder = useCallback(() => {
    setDailyReminder((prev) => {
      const next: DailyReminderSettings = { ...prev, enabled: false };
      saveDailyReminder(next);
      return next;
    });
  }, []);

  const setDailyReminderTime = useCallback(({ hour, minute }: { hour: number; minute: number }) => {
    const cleanHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 8;
    const cleanMinute = Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : 0;
    setDailyReminder((prev) => {
      const next: DailyReminderSettings = {
        ...prev,
        hour: cleanHour,
        minute: cleanMinute,
        source: "manual",
      };
      saveDailyReminder(next);
      return next;
    });
  }, []);

  const sendNativeTestNotification = useCallback(() => {
    // The progress body carries the day's tally AND the target, exactly like
    // the lock-screen card, so a test notification reads the same as the
    // real thing. The private body stays generic.
    const progressFooter = widgetSnapshot.privacyMode === "progress"
      ? t("{logged} of {total} meals logged today · {energy} / {target} kcal", {
          logged: widgetSnapshot.mealsLogged ?? "—",
          total: widgetSnapshot.mealsTotal ?? 3,
          energy: widgetSnapshot.energyLogged == null ? "—" : formatNumber(Math.round(widgetSnapshot.energyLogged)),
          target: widgetSnapshot.energyTarget == null ? "—" : formatNumber(Math.round(widgetSnapshot.energyTarget)),
        })
      : widgetSnapshot.footer;
    return sendTestMealNotification({
      title: "Mike",
      subtitle: widgetSnapshot.headline,
      body: widgetSnapshot.timeRange
        ? t("{timeRange} · {footer}", { timeRange: widgetSnapshot.timeRange, footer: progressFooter })
        : progressFooter,
      privacyMode: widgetSnapshot.privacyMode,
      mealSlot: widgetSnapshot.mealSlot ?? undefined,
    });
  }, [widgetSnapshot]);

  const pauseToday = useCallback(() => {
    if (stored.pausedDates.includes(localDate)) return;
    dispatch({ type: "setPaused", pausedDates: [...stored.pausedDates, localDate] });
  }, [stored.pausedDates, localDate]);

  const resumeToday = useCallback(() => {
    dispatch({ type: "setPaused", pausedDates: stored.pausedDates.filter((d) => d !== localDate) });
  }, [stored.pausedDates, localDate]);

  const value = useMemo<ReminderContextValue>(
    () => ({
      schedule: stored.schedule,
      consent: stored.consent,
      preferences: stored.preferences,
      ledger: stored.ledger,
      pausedDates: stored.pausedDates,
      plan: result.plan,
      planRevision: stored.planRevision,
      now,
      localDate,
      timeZone,
      storageError,
      zoneMismatch: stored.schedule != null && deviceDate !== localDate,
      saveSchedule,
      grantConsent,
      revokeConsent,
      setLeadMinutes,
      snooze,
      skip,
      nextCandidate,
      pauseToday,
      resumeToday,
      isPaused: (date: string) => stored.pausedDates.includes(date),
      privacyMode,
      setPrivacyMode,
      widgetSnapshot,
      nativeNotificationAccess: nativeAccess,
      enableNativeNotifications,
      refreshNativeNotificationAccess,
      sendNativeTestNotification,
      quietHours,
      setQuietHours,
      pendingCheckIns,
      nextCheckIn,
      dailyReminder,
      mealSettings,
      mealDiary,
      setMealSettings,
      dailyReminderAvailable: nativeAvailable,
      enableDailyReminder,
      disableDailyReminder,
      setDailyReminderTime,
    }),
    [
      stored,
      result.plan,
      now,
      localDate,
      timeZone,
      storageError,
      deviceDate,
      saveSchedule,
      grantConsent,
      revokeConsent,
      setLeadMinutes,
      snooze,
      skip,
      nextCandidate,
      pauseToday,
      resumeToday,
      privacyMode,
      setPrivacyMode,
      widgetSnapshot,
      nativeAccess,
      enableNativeNotifications,
      refreshNativeNotificationAccess,
      sendNativeTestNotification,
      quietHours,
      setQuietHours,
      pendingCheckIns,
      nextCheckIn,
      dailyReminder,
      mealSettings,
      mealDiary,
      setMealSettings,
      nativeAvailable,
      enableDailyReminder,
      disableDailyReminder,
      setDailyReminderTime,
    ],
  );

  return <ReminderContext.Provider value={value}>{children}</ReminderContext.Provider>;
}

export function useReminders(): ReminderContextValue {
  const ctx = useContext(ReminderContext);
  if (!ctx) throw new Error("useReminders outside provider");
  return ctx;
}

/** The reminder state, or null when there is no provider.
 *
 *  The app always has one (`ReminderProvider` wraps the whole shell), so
 *  `useReminders` is the normal door. This one is for a surface that can
 *  be rendered on its own — a component under test, for instance — and
 *  that must not explode when the provider is missing. It never throws:
 *  it reports "there is no reminder state here" and the caller decides
 *  what to do about it. */
export function useRemindersOptional(): ReminderContextValue | null {
  return useContext(ReminderContext);
}
