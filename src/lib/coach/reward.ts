/**
 * Coach reward week — pure progress calculation (SPEC §2a, follow-up item 9).
 *
 * Earn a repeatable free week of Premium by completing 8 workouts and
 * logging food on 10 distinct days within the same rolling, inclusive
 * 14-local-day window ending on `today`. Days spent on the 7-day trial
 * never count, and a current trial or subscription never unlocks a reward
 * week (subscribers keep their plan). The earned week runs from `earnedOn`
 * through `earnedOn + 6` days; `until` is that week end, exclusive.
 *
 * Repetition uses fresh events only: once a week was earned on `earnedOn`,
 * events on or before that date never count again, so the same events cannot
 * loop into another week. Everything here is computed on-device from the
 * caller's local dates; nothing leaves the device.
 *
 * All dates are local `YYYY-MM-DD` strings. Calendar arithmetic is done on
 * parsed year/month/day components (via UTC midnights) so DST and timezone
 * offsets never shift a day. Invalid or future-dated entries are ignored.
 */

export const REWARD_REQUIRED_WORKOUTS = 8;
export const REWARD_REQUIRED_FOOD_DAYS = 10;
export const REWARD_WINDOW_DAYS = 14;
export const REWARD_WEEK_DAYS = 7;

export interface RewardProgressInput {
  /** Local today, `YYYY-MM-DD` — the inclusive end of the rolling window. */
  today: string;
  /** Dates of completed workouts (one entry per workout; repeats count). */
  workouts: string[];
  /** Dates with at least one logged food (duplicates count once). */
  foodDays: string[];
  /** Dates on which the 7-day trial was active; events these days are excluded. */
  trialDays: string[];
  /** Whether the person currently has a paid subscription. */
  subscriber: boolean;
  /** Whether the person is currently inside the 7-day trial. */
  trial: boolean;
  /** Date the last reward week was earned, if any. */
  earnedOn?: string;
}

export interface RewardProgress {
  /** Completed workouts counted in the current fresh rolling window. */
  workouts: number;
  /** Distinct food-logged days counted in the current fresh rolling window. */
  foodDays: number;
  /** True when the thresholds are met and a new reward week should be granted now. */
  unlock: boolean;
  /** True when a reward week covers `today` (or is being unlocked by this call). */
  active: boolean;
  /** Exclusive end date of the reward week (`earnedOn + 7`), or null when inactive. */
  until: string | null;
}

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a strict `YYYY-MM-DD` calendar date to a whole-day number, or null. */
function parseDay(value: string): number | null {
  const match = DATE_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return ms / DAY_MS;
}

/** Format a whole-day number back to `YYYY-MM-DD`. */
function formatDay(dayNumber: number): string {
  const date = new Date(dayNumber * DAY_MS);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const EMPTY: RewardProgress = { workouts: 0, foodDays: 0, unlock: false, active: false, until: null };

export function rewardProgress(input: RewardProgressInput): RewardProgress {
  const today = parseDay(input.today);
  if (today === null) return { ...EMPTY };

  const windowStart = today - (REWARD_WINDOW_DAYS - 1);
  const earnedOn = input.earnedOn ? parseDay(input.earnedOn) : null;

  const trialDays = new Set<number>();
  for (const value of input.trialDays ?? []) {
    const day = parseDay(value);
    if (day !== null) trialDays.add(day);
  }

  // An event counts only inside the rolling window, not on a trial day, and
  // strictly after the last unlock — the events that earned the previous
  // week (on or before `earnedOn`) can never earn another one.
  const counts = (day: number): boolean =>
    day >= windowStart && day <= today && !trialDays.has(day) && (earnedOn === null || day > earnedOn);

  let workouts = 0;
  for (const value of input.workouts ?? []) {
    const day = parseDay(value);
    if (day !== null && counts(day)) workouts += 1;
  }

  const foodDays = new Set<number>();
  for (const value of input.foodDays ?? []) {
    const day = parseDay(value);
    if (day !== null && counts(day)) foodDays.add(day);
  }

  const earnedActive = earnedOn !== null && today >= earnedOn && today < earnedOn + REWARD_WEEK_DAYS;
  const qualifies =
    workouts >= REWARD_REQUIRED_WORKOUTS && foodDays.size >= REWARD_REQUIRED_FOOD_DAYS;
  // Trial and subscribers never unlock, and an already-active week is not
  // re-unlocked (fresh food days alone cannot reach 10 during an active
  // week, so this is a guard rather than the repeat mechanism).
  const unlock = qualifies && !earnedActive && !input.subscriber && !input.trial;

  // A fresh unlock earns its week from today; an active earned week keeps
  // its own `earnedOn`-derived end. `active` reflects the earned week by
  // date — subscriber/trial only suppress `unlock` above.
  const effectiveEarnedOn = earnedActive ? earnedOn : unlock ? today : null;

  return {
    workouts,
    foodDays: foodDays.size,
    unlock,
    active: effectiveEarnedOn !== null,
    until: effectiveEarnedOn !== null ? formatDay(effectiveEarnedOn + REWARD_WEEK_DAYS) : null,
  };
}
