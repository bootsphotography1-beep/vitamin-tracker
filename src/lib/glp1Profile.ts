/** The GLP-1 profile: the one place that says what the stored answers mean.
 *
 *  Storage stays in buddyStore (`mike.v7.buddy`, on this device only). Every
 *  reader and writer goes through the helpers here, so onboarding, Settings
 *  and the reminder scheduler cannot disagree about what "Yes, weekly" or
 *  "No" means.
 *
 *  Nothing in this file, and nothing that reads it, goes to analytics,
 *  RevenueCat, crash reports, the AI services or the account. tests/glp1-privacy.test.tsx
 *  enforces that. */

export type Glp1Frequency = "weekly" | "daily" | "unsure";

export interface Glp1Profile {
  /** true = Yes, false = No, null = not answered yet. */
  onGlp1: boolean | null;
  /** Only meaningful with onGlp1 === true. Null = Yes, but no frequency chosen yet. */
  frequency: Glp1Frequency | null;
}

/** The raw fields buddyStore keeps. */
export interface StoredGlp1Answers {
  glp1: "yes" | "no" | null;
  glp1Schedule: Glp1Frequency | null;
}

export const UNANSWERED_GLP1: Glp1Profile = { onGlp1: null, frequency: null };

export function glp1ProfileFromStored(stored: StoredGlp1Answers): Glp1Profile {
  if (stored.glp1 === "yes") return { onGlp1: true, frequency: stored.glp1Schedule ?? null };
  if (stored.glp1 === "no") return { onGlp1: false, frequency: null };
  return UNANSWERED_GLP1;
}

/** The only way the answers are written. No drops the frequency; clearing drops both. */
export function storedFromGlp1Profile(profile: Glp1Profile): StoredGlp1Answers {
  if (profile.onGlp1 === true) return { glp1: "yes", glp1Schedule: profile.frequency };
  if (profile.onGlp1 === false) return { glp1: "no", glp1Schedule: null };
  return { glp1: null, glp1Schedule: null };
}

/** Yes tailors the reminder copy. Unanswered and No keep today's copy and timing exactly. */
export function tailorsReminders(profile: Glp1Profile | null | undefined): boolean {
  return profile?.onGlp1 === true;
}

export type ReminderCadence = "meal-check-ins" | "weekly-check-in";

/** Frequency changes the cadence only. Weekly swaps the daily meal check-ins for one
 *  weekly check-in. Daily, Not sure and an unset frequency keep the meal check-ins. */
export function reminderCadence(profile: Glp1Profile | null | undefined): ReminderCadence {
  return tailorsReminders(profile) && profile?.frequency === "weekly" ? "weekly-check-in" : "meal-check-ins";
}
