import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { FOODS } from "../data/foods";
import { CONSENT_VERSION, MAX_LEAD_MINUTES, MIN_LEAD_MINUTES, SNOOZE_MINUTES } from "../data/planVersions";
import { localDateInZone, deviceTimeZone } from "../lib/localTime";
import {
  isInsideQuietWindow,
  isPastBedtime,
  planMealOpportunities,
  type MealOpportunity,
  type MealPlan,
} from "../lib/mealPlan";
import {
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
    case "bumpRevision":
      return { ...state, planRevision: state.planRevision + 1 };
    default:
      return state;
  }
}

export function ReminderProvider({ children }: { children: ReactNode }) {
  const { state: appState } = useAppState();
  const [stored, dispatch] = useReducer(reducer, undefined, () => loadReminders().state);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  // The clock is injected, never read inside the planner.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const timeZone = stored.schedule?.timeZone ?? deviceTimeZone() ?? "UTC";
  const localDate = localDateInZone(now.getTime(), timeZone);
  const deviceDate = localDateInZone(now.getTime(), deviceTimeZone() ?? "UTC");

  const foods = useMemo(() => FOODS, []);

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
        return { ok: false, error: `Use a lead time between ${MIN_LEAD_MINUTES} and ${MAX_LEAD_MINUTES} minutes.` };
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
        return { ok: false, message: "You have already snoozed this one." };
      }
      const planned = opportunity.occurrence.plannedEpochMs;
      if (planned == null) return { ok: false, message: "This idea has no time to snooze." };
      const snoozeUntilMs = now.getTime() + SNOOZE_MINUTES * 60_000;
      const snoozeUntil = new Date(snoozeUntilMs).toISOString();

      if (snoozeUntilMs > planned) {
        return { ok: false, message: "This idea is too close to the meal time to snooze." };
      }
      if (stored.schedule && isInsideQuietWindow(snoozeUntilMs, stored.schedule)) {
        return { ok: false, message: "Snoozing would land inside your quiet hours, so it was not snoozed." };
      }
      if (stored.schedule && isPastBedtime(snoozeUntilMs, opportunity.occurrence.localDate, stored.schedule)) {
        return { ok: false, message: "Snoozing would run past your bedtime, so it was not snoozed." };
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
      return { ok: true, message: `Snoozed for ${SNOOZE_MINUTES} minutes.` };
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
      return { ok: true, message: "Skipped. You can still log the meal in your diary." };
    },
    [stored.ledger, now],
  );

  const nextCandidate = useCallback(
    (opportunity: MealOpportunity) => {
      const key = opportunity.occurrence.occurrenceKey;
      const current = stored.ledger[key]?.candidateIndex ?? opportunity.candidateIndex;
      const next = current + 1;
      if (next >= opportunity.candidates.length) {
        return { ok: false, message: "No other idea fits this meal right now." };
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
      return { ok: true, message: "Here is another idea." };
    },
    [stored.ledger, now],
  );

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
