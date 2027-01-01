import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getFoodResolver } from "../lib/foods";
import { DAY_CUTOFF_EVENT, todayKey } from "../lib/dates";
import { deviceTimeZone, localTimeInZone } from "../lib/localTime";
import { tailorsReminders } from "../lib/glp1Profile";
import { evaluateDailyNutrients, evaluateSevenDayLowNutrients, type DailyNutrients, type SevenDayLowNutrientsResult } from "../lib/lowNutrients";
import {
  clearNudgeBackoff,
  findNudgeNote,
  FIRST_CHECK_IN,
  isClockInQuietHours,
  loadNudges,
  NUDGE_STORAGE_KEY,
  nudgeCopy,
  MAX_SUMMARY_NUTRIENTS,
  type NudgeCopy,
  planNutrientNudge,
  reconcileNudgeHistory,
  recordInsightView,
  recordNudgeAppOpen,
  saveNudges,
  shouldOfferNudgeExplainer,
  type NudgeNote,
  type NudgePlan,
  type NutrientNudgeSettings,
  type PersistedNudges,
} from "../lib/nutrientNudges";
import {
  clearNutrientNudges,
  isNativeNotificationsAvailable,
  openNotificationSettings,
  syncNutrientNudges,
  type MikeNotificationAccessResult,
} from "../lib/nativeNotifications";
import { selectDiaryTargets } from "../components/diaryNutrientPreviewModel";
import { setVisibleInterval } from "../lib/visibleInterval";
import { useNutritionProfile } from "../components/reference/useNutritionProfile";
import { useAppState } from "./AppStateContext";
import { useLocale } from "../i18n";
import { useGlp1Profile } from "./devicePrefs";
import { useRemindersOptional } from "./ReminderContext";
import { askBrowserPermission, browserPermission, scheduleBrowserNudge } from "../lib/webNutrientNotifications";

/**
 * Nutrient nudges at runtime.
 *
 * Runs the pure planner (lib/nutrientNudges.ts) on launch, on return to the
 * foreground, after every log, edit or delete (the diary changes), after a
 * settings change and on a time-zone change, and replaces the single pending
 * native request each time. No background refresh in v1.
 *
 * Privacy: settings and history live in `mike:nutrient-nudges:v1` on this
 * device only. Nothing here calls analytics, RevenueCat or the AI services,
 * and no structured nutrient data crosses the native bridge (only the copy, the
 * fire time and an opaque note id). tests/nutrient-nudges-privacy.test.ts
 * enforces that.
 */

export type NudgeAccess = "on" | "denied" | "unsupported" | "not-determined";

export interface NutrientNudgeContextValue {
  settings: NutrientNudgeSettings;
  updateSettings(patch: Partial<NutrientNudgeSettings>): void;
  /** The master switch as the person sees it: on, and iOS allows notifications. */
  effectiveEnabled: boolean;
  /** iOS notification access as nudges see it. */
  access: NudgeAccess;
  dailyCadenceRequired: boolean;
  /** 3 unopened nudges dropped the cadence to weekly. */
  backedOff: boolean;
  quietHours: { quietFrom: string; quietUntil: string };
  setQuietHours(quiet: { quietFrom: string; quietUntil: string }): void;
  /** "Turn on nudges": asks iOS only when it has not been asked yet. */
  turnOn(): Promise<NudgeAccess>;
  turnOff(): void;
  openSystemSettings(): Promise<void>;
  /** The shared 7-day evaluation as of today. */
  evaluation: SevenDayLowNutrientsResult;
  daily: DailyNutrients;
  preview: NudgeCopy;
  /** The current plan (for Settings' preview and the README's debug path). */
  plan: NudgePlan;
  /** Gaps sheet. */
  gaps: { open: boolean; note: NudgeNote | null };
  openGaps(noteId?: string | null): void;
  closeGaps(): void;
  /** Pre-permission explainer. */
  explainerOpen: boolean;
  /** Today and Charts call this on open; it shows the explainer when the rules allow. */
  offerExplainer(): void;
  openExplainer(): void;
  closeExplainer(): void;
  recordOnboardingOffer(): void;
  /** Opening Gaps, Charts or a nutrient detail skips today's nudge. */
  noteInsightView(): void;
}

const NutrientNudgeContext = createContext<NutrientNudgeContextValue | null>(null);

function accessOf(result: MikeNotificationAccessResult | null | undefined): NudgeAccess {
  if (!result || !result.supported) return "unsupported";
  if (result.status === "authorized" || result.status === "provisional") return "on";
  if (result.status === "denied") return "denied";
  return "not-determined";
}

const TICK_MS = 60_000;

/** QA only (docs/notifications/README.md): with `mike:qa:nudge-fire-in-seconds` set to a whole
 *  number from 5 to 3600, the planned nudge is handed to iOS to fire that many seconds after it
 *  was planned instead of at its slot, so a delivered notification can be checked on a simulator.
 *  The copy, the note id and every rule stay the same. Absent in normal use; nothing is sent anywhere. */
export const QA_FIRE_IN_SECONDS_KEY = "mike:qa:nudge-fire-in-seconds";

function qaFireInSeconds(): number | null {
  try {
    const raw = window.localStorage.getItem(QA_FIRE_IN_SECONDS_KEY);
    if (raw == null) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 5 && n <= 3600 ? n : null;
  } catch {
    return null;
  }
}

export function NutrientNudgeProvider({ children }: { children: ReactNode }) {
  const { state: appState } = useAppState();
  const reminders = useRemindersOptional();
  const { profile, targets } = useNutritionProfile();
  const glp1 = useGlp1Profile();
  const native = isNativeNotificationsAvailable();

  const [store, setStore] = useState<PersistedNudges>(() => {
    const loaded = loadNudges();
    // Launch counts as an app open for the back-off rule.
    return { ...loaded, history: recordNudgeAppOpen(loaded.history, Date.now()) };
  });
  const storeRef = useRef(store);
  storeRef.current = store;
  const [now, setNow] = useState(() => Date.now());
  const [timeZone, setTimeZone] = useState(() => deviceTimeZone() ?? "");
  const [gaps, setGaps] = useState<{ open: boolean; note: NudgeNote | null }>({ open: false, note: null });
  const [explainerOpen, setExplainerOpen] = useState(false);

  useEffect(() => {
    saveNudges(store);
  }, [store]);

  // A switch or privacy change in another tab must cancel its peers' timers.
  useEffect(() => {
    const reload = (event: StorageEvent) => {
      if (event.key !== null && event.key !== NUDGE_STORAGE_KEY) return;
      const latest = loadNudges();
      setStore(prev => JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest);
    };
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);

  // The clock and the zone are injected into the planner, never read inside it.
  // The tick rests while the page is hidden and runs once on return; the clock
  // state only moves when the minute did, so a tick that lands in the same
  // minute as the last update (a return to visible right after a tick) never
  // re-renders the planner's consumers.
  useEffect(() => {
    const tick = () => {
      const t = Date.now();
      setNow((prev) => (Math.floor(t / 60_000) === Math.floor(prev / 60_000) ? prev : t));
      setTimeZone(deviceTimeZone() ?? "");
      setStore((prev) => {
        const history = reconcileNudgeHistory(prev.history, t);
        return history === prev.history ? prev : { ...prev, history };
      });
    };
    const stop = setVisibleInterval(tick, TICK_MS);
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      tick();
      setStore((prev) => ({ ...prev, history: recordNudgeAppOpen(prev.history, Date.now()) }));
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(DAY_CUTOFF_EVENT, tick);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(DAY_CUTOFF_EVENT, tick);
    };
  }, []);

  const getFood = useMemo(() => getFoodResolver(appState.customFoods), [appState.customFoods]);
  const diary = useMemo(() => appState.diary.filter((entry) => !entry.id.startsWith("demo-")), [appState.diary]);
  const today = todayKey();
  const evaluation = useMemo(
    () => evaluateSevenDayLowNutrients({
      diary,
      todayDate: today,
      getFood,
      targets: { profile, proteinGrams: targets?.protein ?? null },
    }),
    [diary, today, getFood, profile, targets?.protein],
  );

  const daily = useMemo(() => evaluateDailyNutrients({
    diary: appState.diary,
    todayDate: today,
    getFood,
    profile,
    macroTargets: selectDiaryTargets(profile, targets),
  }), [appState.diary, today, getFood, profile, targets]);

  const quietHours = reminders?.quietHours ?? { quietFrom: "21:30", quietUntil: "07:00" };
  const pendingCheckIns = reminders?.pendingCheckIns;
  const glp1On = tailorsReminders(glp1);
  const nudgeContext = useMemo(
    () => ({ timeZone, quietHours, glp1On, otherNotifications: pendingCheckIns ?? [] }),
    [timeZone, quietHours.quietFrom, quietHours.quietUntil, glp1On, pendingCheckIns],
  );

  const [permission, setPermission] = useState(() => native ? null : browserPermission());
  useEffect(() => {
    if (native) return;
    const refresh = () => setPermission(browserPermission());
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [native]);
  const access: NudgeAccess = native ? accessOf(reminders?.nativeNotificationAccess)
    : permission === "granted" ? "on" : permission === "default" ? "not-determined" : permission ?? "unsupported";
  const effectiveEnabled = store.settings.enabled && access === "on";

  // Nudge copy is built in the app language: rebuild it when the language changes.
  const locale = useLocale();

  // Read the current instant on edits too. The last interval tick can
  // predate the slot even though it has already fired.
  const plan = useMemo(() => {
    const t = Date.now();
    return planNutrientNudge(
      daily, { ...store.settings, enabled: effectiveEnabled },
      reconcileNudgeHistory(store.history, t), t, nudgeContext,
    );
  }, [daily, store.settings, effectiveEnabled, store.history, now, nudgeContext, locale]);

  const preview = useMemo(() => plan.request ?? nudgeCopy(
    daily.deficits.filter(item => store.settings.nutrients.includes(item.nutrientId)).slice(0, MAX_SUMMARY_NUTRIENTS),
    store.settings.showNutrientNames,
  ), [daily, store.settings, plan.request, locale]);

  // Keep the single planned note on the device so a tap can find the named nutrients.
  useEffect(() => {
    const next = plan.note;
    setStore((prev) => {
      const history = reconcileNudgeHistory(prev.history, Date.now());
      if (JSON.stringify(history.planned) === JSON.stringify(next)) {
        return history === prev.history ? prev : { ...prev, history };
      }
      return { ...prev, history: { ...history, planned: next } };
    });
  }, [plan.note]);

  // Replace only when the wire payload changes. The native plugin serializes
  // these writes (including clears) and removes only its nutrient prefix.
  const lastPayload = useRef<string | null>(null);
  const qaFire = useRef<{ id: string; fireAt: string } | null>(null);
  useEffect(() => {
    if (!native) return;
    let request = plan.request;
    const qaSeconds = request ? qaFireInSeconds() : null;
    if (request && qaSeconds != null) {
      if (qaFire.current?.id !== request.id) {
        qaFire.current = { id: request.id, fireAt: new Date(Date.now() + qaSeconds * 1000).toISOString() };
      }
      const at = Date.parse(qaFire.current.fireAt);
      const clock = localTimeInZone(at, timeZone);
      if (at <= Date.parse(request.fireAt) && clock >= FIRST_CHECK_IN && !isClockInQuietHours(clock, quietHours)) {
        request = { ...request, fireAt: qaFire.current.fireAt };
      }
    }
    const items = request ? [request] : [];
    const payload = JSON.stringify(items);
    if (lastPayload.current === payload) return;
    lastPayload.current = payload;
    if (!items.length) {
      void clearNutrientNudges().then(cleared => {
        if (cleared === false && lastPayload.current === payload) lastPayload.current = null;
      });
      return;
    }
    void syncNutrientNudges(items).then(({ scheduled, skipped }) => {
      if (lastPayload.current === payload && (skipped || scheduled !== 1)) lastPayload.current = null;
    });
  }, [native, plan, timeZone, quietHours]);

  const updateSettings = useCallback((patch: Partial<NutrientNudgeSettings>) => {
    setStore((prev) => {
      let history = prev.history;
      // Choosing how often again clears a back-off.
      if (patch.frequency && history.backedOffAt != null) history = clearNudgeBackoff(history, Date.now());
      return { ...prev, settings: { ...prev.settings, ...patch }, history };
    });
  }, []);

  const enable = reminders?.enableNativeNotifications;
  const turnOn = useCallback(async (): Promise<NudgeAccess> => {
    if (!native) {
      const result = await askBrowserPermission();
      setPermission(result);
      if (result === "granted") updateSettings({ enabled: true });
      return result === "granted" ? "on" : result === "default" ? "not-determined" : result ?? "unsupported";
    }
    let current = access;
    // Ask iOS only after "Turn on nudges", and never again once it has answered.
    if (current === "not-determined" && enable) current = accessOf(await enable());
    if (current === "on") updateSettings({ enabled: true });
    return current;
  }, [native, access, enable, updateSettings]);

  const turnOff = useCallback(() => updateSettings({ enabled: false }), [updateSettings]);

  const refresh = reminders?.refreshNativeNotificationAccess;
  const openSystemSettings = useCallback(async () => {
    await openNotificationSettings();
    void refresh?.();
  }, [refresh]);

  const noteInsightView = useCallback(() => {
    const date = todayKey();
    setStore((prev) => {
      const history = recordInsightView(prev.history, date);
      return history === prev.history ? prev : { ...prev, history };
    });
  }, []);

  const openGaps = useCallback((noteId?: string | null) => {
    const t = Date.now();
    const note = findNudgeNote(reconcileNudgeHistory(storeRef.current.history, t), noteId ?? null);
    if (noteId) {
      setStore((prev) => ({ ...prev, history: recordNudgeAppOpen(prev.history, t, noteId) }));
    }
    noteInsightView();
    setGaps({ open: true, note });
  }, [noteInsightView]);
  const closeGaps = useCallback(() => setGaps((prev) => ({ ...prev, open: false })), []);

  useEffect(() => {
    if (native || access !== "on" || !plan.request) return;
    return scheduleBrowserNudge(plan.request, openGaps, () => {
      // A sleeping tab can run a timer before it receives a storage or
      // visibility event. Check consent and the current local day again.
      const latest = loadNudges();
      return latest.settings.enabled && latest.settings.showNutrientNames === store.settings.showNutrientNames
        && JSON.stringify(latest.history.planned) === JSON.stringify(plan.note)
        && todayKey() === daily.todayDate && deviceTimeZone() === timeZone;
    });
  }, [native, access, plan, openGaps, store.settings.showNutrientNames, daily.todayDate, timeZone]);

  const loggedDays = evaluation.loggedDays;
  // Today and Charts ask on open; the answer waits until iOS has reported its access state.
  const [offerPending, setOfferPending] = useState(false);
  const offerExplainer = useCallback(() => setOfferPending(true), []);
  const accessKnown = !native || reminders?.nativeNotificationAccess.supported === true;
  useEffect(() => {
    if (!offerPending || !accessKnown) return;
    setOfferPending(false);
    // Opening Today behind a meal deep link must leave Add Food on top.
    if (appState.search.open) return;
    if (!native || access === "denied" || access === "unsupported") return;
    const t = Date.now();
    const { settings, history } = storeRef.current;
    if (!shouldOfferNudgeExplainer({ loggedDays, enabled: settings.enabled, shownAt: history.explainerShownAt, nowMs: t })) return;
    setExplainerOpen(true);
    setStore((prev) => ({ ...prev, history: { ...prev.history, explainerShownAt: [...prev.history.explainerShownAt, t] } }));
  }, [offerPending, accessKnown, native, access, loggedDays, appState.search.open]);
  const openExplainer = useCallback(() => setExplainerOpen(true), []);
  const closeExplainer = useCallback(() => setExplainerOpen(false), []);
  const recordOnboardingOffer = useCallback(() => {
    // Respect Not now just like the later Today explainer.
    const t = Date.now();
    setStore(prev => ({ ...prev, history: { ...prev.history, explainerShownAt: [...prev.history.explainerShownAt, t] } }));
  }, []);

  const setQuietHours = useCallback(
    (quiet: { quietFrom: string; quietUntil: string }) => reminders?.setQuietHours(quiet),
    [reminders],
  );

  const value = useMemo<NutrientNudgeContextValue>(() => ({
    settings: store.settings,
    updateSettings,
    effectiveEnabled,
    access,
    dailyCadenceRequired: glp1On,
    backedOff: !glp1On && store.history.backedOffAt != null,
    quietHours,
    setQuietHours,
    turnOn,
    turnOff,
    openSystemSettings,
    evaluation,
    daily,
    preview,
    plan,
    gaps,
    openGaps,
    closeGaps,
    explainerOpen,
    offerExplainer,
    openExplainer,
    closeExplainer,
    recordOnboardingOffer,
    noteInsightView,
  }), [
    store.settings, updateSettings, effectiveEnabled, access, glp1On, store.history.backedOffAt, quietHours, setQuietHours,
    turnOn, turnOff, openSystemSettings, evaluation, daily, preview, plan, gaps, openGaps, closeGaps, explainerOpen,
    offerExplainer, openExplainer, closeExplainer, recordOnboardingOffer, noteInsightView,
  ]);

  return <NutrientNudgeContext.Provider value={value}>{children}</NutrientNudgeContext.Provider>;
}

/** Nudge state, or null outside the provider (standalone component tests). */
export function useNutrientNudgesOptional(): NutrientNudgeContextValue | null {
  return useContext(NutrientNudgeContext);
}

export function useNutrientNudges(): NutrientNudgeContextValue {
  const ctx = useContext(NutrientNudgeContext);
  if (!ctx) throw new Error("useNutrientNudges outside provider");
  return ctx;
}
