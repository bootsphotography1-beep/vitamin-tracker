import { useMemo } from "react";
import { useAppState } from "../../state/AppStateContext";
import { isValidKey, todayKey } from "../../lib/dates";
import { evaluateDay, emptyDayRecord, type DayInputs, type MomentPlan } from "./evaluateCompletion";
import { loggingDays } from "./loggingDays";
import { applyMoment, getLedger, grantLoggingItems, pruneLedger, setLedger, useLedger, type ApplyResult, type Award } from "./rewardLedger";
import { trackMascot } from "./mascotAnalytics";
import { useMascotDay } from "./mascotDay";

/**
 * The reward loop, split so the animation can sit in the middle (see qa/mascot-v1/motion-handoff.md):
 *
 *   1. useMascotPlan()   evaluates today's gates. Pure and read-only: it NEVER marks anything as played.
 *   2. The controller plays the eligible moment.
 *   3. commitMoment(plan) records it: counters, stickers, the one daily item, and the day record that stops a replay.
 *
 * Committing is separate on purpose: if the moment was never shown, it must not be spent.
 */
export function useLoggingDays(dayKey = todayKey()): number {
  const { state } = useAppState();
  return useMemo(() => {
    const days = new Set<string>();
    for (const e of state.diary) {
      if (e.id.startsWith("demo-") || !isValidKey(e.date)) continue; // the sample diary never counts
      days.add(e.date);
    }
    return loggingDays(days, dayKey).days;
  }, [state.diary, dayKey]);
}

export function useMascotPlan(now: number = Date.now()): MomentPlan | null {
  const day = useMascotDay();
  const ledger = useLedger();
  return useMemo(() => {
    if (!day) return null;
    return evaluateDay(day, ledger.celebrated[day.dayKey] ?? emptyDayRecord(), now);
    // `now` is read when the day or ledger changes; the 90 s gap is re-checked by the caller on a timer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, ledger]);
}

/** Record a moment that was actually played. Sends the one allowed analytics event per award, ids only. */
export function commitMoment(plan: MomentPlan, day: Pick<DayInputs, "dayKey">, logging: number, now: number = Date.now()): ApplyResult {
  const result = applyMoment(pruneLedger(getLedger(), day.dayKey), plan, { dayKey: day.dayKey, now, logging });
  setLedger(result.ledger);
  result.awards.forEach(trackAward);
  return result;
}

/** Days-logged milestones grant their item quietly, under the same caps. Call after a save or on launch. */
export function commitLoggingItems(dayKey: string, logging: number, now: number = Date.now()): ApplyResult {
  const result = grantLoggingItems(getLedger(), { dayKey, now, logging });
  if (result.awards.length) setLedger(result.ledger);
  result.awards.forEach(trackAward);
  return result;
}

function trackAward(a: Award): void {
  trackMascot("mascot_reward_earned", { reward_kind: a.kind, reward_id: a.id });
}
