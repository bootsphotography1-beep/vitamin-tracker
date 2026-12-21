/** What Mike reads from Apple Health, one switch per kind (Profile › Apple Health, "Mike reads").
 *
 *  These sit under the connection itself (`isAppleHealthEnabled`): a kind is read only while the
 *  connection is on AND its own switch is on. Every switch defaults to on, so a person who connected
 *  before these switches existed keeps reading exactly what they did. Device preference only: no health
 *  value is stored here and nothing here is ever sent to analytics. */

export type AppleHealthReadKind = "weight" | "height" | "activeEnergy" | "sleep" | "workouts";

export const APPLE_HEALTH_READS_KEY = "mike:apple-health-reads:v1";
export const APPLE_HEALTH_READS_EVENT = "mike:apple-health-reads";

export const APPLE_HEALTH_READ_KINDS: readonly AppleHealthReadKind[] = ["weight", "height", "activeEnergy", "sleep", "workouts"];

export type AppleHealthReadPrefs = Record<AppleHealthReadKind, boolean>;

const DEFAULTS: AppleHealthReadPrefs = { weight: true, height: true, activeEnergy: true, sleep: true, workouts: true };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The stored switches; anything missing or unreadable is on. */
export function loadAppleHealthReadPrefs(): AppleHealthReadPrefs {
  const prefs = { ...DEFAULTS };
  try {
    const raw = storage()?.getItem(APPLE_HEALTH_READS_KEY);
    if (!raw) return prefs;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>> | null;
    if (!parsed || typeof parsed !== "object") return prefs;
    for (const kind of APPLE_HEALTH_READ_KINDS) {
      if (parsed[kind] === false) prefs[kind] = false;
    }
  } catch {
    // Unreadable: every kind stays on.
  }
  return prefs;
}

export function isAppleHealthReadOn(kind: AppleHealthReadKind): boolean {
  return loadAppleHealthReadPrefs()[kind];
}

/** Store one switch. Returns false (and changes nothing) when it could not be saved. */
export function setAppleHealthReadOn(kind: AppleHealthReadKind, on: boolean): boolean {
  const store = storage();
  if (!store) return false;
  const next = { ...loadAppleHealthReadPrefs(), [kind]: on };
  try {
    store.setItem(APPLE_HEALTH_READS_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  try {
    window.dispatchEvent(new Event(APPLE_HEALTH_READS_EVENT));
  } catch {
    // No window events (tests): the value is still stored.
  }
  return true;
}

/** "weight and sleep", "weight, height, active energy and sleep", or null when nothing is read. */
export function appleHealthReadsSummary(prefs: AppleHealthReadPrefs): string | null {
  const names: Record<AppleHealthReadKind, string> = { weight: "weight", height: "height", activeEnergy: "active energy", sleep: "sleep", workouts: "workouts" };
  const on = APPLE_HEALTH_READ_KINDS.filter((kind) => prefs[kind]).map((kind) => names[kind]);
  if (on.length === 0) return null;
  if (on.length === 1) return on[0];
  return `${on.slice(0, -1).join(", ")} and ${on[on.length - 1]}`;
}
