// Installation-local markers. No account, action details or activity dates leave this module.
export type Milestone = "first_meal_logged" | "first_workout_logged" | "first_custom_food_created" | "apple_watch_connected";
const memory = new Map<string, string>();
function read(key: string) {
  try { return localStorage.getItem("mike.analytics." + key) ?? memory.get(key) ?? null; }
  catch { return memory.get(key) ?? null; }
}
function write(key: string, value: string) {
  try { localStorage.setItem("mike.analytics." + key, value); } catch { memory.set(key, value); }
}

export function markFirst(event: Milestone) {
  if (read(event)) return false;
  write(event, "1");
  return true;
}

export function recordOnboarding() {
  if (!read("cohort")) write("cohort", new Date().toISOString().slice(0, 7));
}

export function subscriberAttributes(id: string, version: string): Record<string, string> | null {
  if (!/^(?:\$device:)?[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return null;
  const cohort = read("cohort");
  return {
    $posthogUserId: id,
    platform: "ios",
    ...(/^\d{1,4}(?:\.\d{1,4}){1,3}$/.test(version) ? { app_version: version } : {}),
    ...(cohort && /^20\d\d-(0[1-9]|1[012])$/.test(cohort) ? { onboarding_month: cohort } : {}),
    watch_adopted: String(read("apple_watch_connected") === "1"),
  };
}

export const buckets = ["0", "1", "2-6", "7-13", "14-29", "30+"] as const;
function bucket(days: number) {
  return buckets[days <= 0 ? 0 : days === 1 ? 1 : days < 7 ? 2 : days < 14 ? 3 : days < 30 ? 4 : 5];
}
function localDay(ms: number) {
  const date = new Date(ms);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function sessionBuckets(now: number, first: number) {
  const day = localDay(now);
  const gap = day - Number(read("day"));
  const prior = Number(read("streak")) || 1;
  const streak = gap === 0 ? prior : gap === 1 ? prior + 1 : 1;
  write("day", String(day));
  write("streak", String(streak));
  return { days_since_install_bucket: bucket(day - localDay(first)), active_streak_bucket: bucket(streak) };
}

export const states = ["free", "trial", "pro", "billing_issue", "expired"] as const;
export type SubscriptionState = typeof states[number];
export function transition(id: string, next: SubscriptionState) {
  const key = "subscription." + id;
  const previous = read(key) as SubscriptionState;
  write(key, next);
  if (!states.includes(previous) || previous === next) return null;
  return { from_state: previous, to_state: next };
}
