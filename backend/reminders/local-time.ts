// Local wall-clock <-> UTC resolution, DST handling, quiet hours, bedtime.
//
// PURE. No clock reads, no I/O, no environment access. The planner takes the
// target date as an explicit input, so planning yesterday produces the same
// result as the original run.
//
// ── Binding DST policy (docs/design/v5/README.md) ────────────────────────────
// • A local time that DOES NOT EXIST (spring-forward gap) is SKIPPED. The
//   occurrence produces no reminder. The alternative "shift to the first
//   valid instant after the gap" appears in the earlier architecture plan
//   (docs/backend/meal-reminder-system-plan.md §6.4); it is implemented here
//   as an explicit, opt-in policy but is NOT the default, because the v5
//   handoff is the binding decision.
// • A local time that occurs TWICE (fall-back overlap) uses the EARLIER
//   instant, once. Never twice.
// • An unresolvable time is never guessed.

export type DstResolution = "exact" | "ambiguous_first_occurrence" | "nonexistent_skipped" | "nonexistent_shifted_forward";

export type NonexistentLocalTimePolicy = "skip" | "shift_forward";

export interface ResolvedLocalTime {
  status: "resolved";
  localDate: string;
  localTime: string;
  timezone: string;
  /** ISO-8601 UTC instant. */
  utcInstant: string;
  resolution: "exact" | "ambiguous_first_occurrence" | "nonexistent_shifted_forward";
  /** The other instant(s), when the local time was ambiguous. The earlier one is used. */
  ambiguousAlternatives: string[];
}

export interface NonexistentLocalTime {
  status: "nonexistent";
  localDate: string;
  localTime: string;
  timezone: string;
  resolution: "nonexistent_skipped";
  message: string;
}

export interface InvalidLocalTime {
  status: "invalid";
  reason: "invalid_local_date" | "invalid_local_time" | "invalid_timezone";
  message: string;
}

export type LocalTimeResult = ResolvedLocalTime | NonexistentLocalTime | InvalidLocalTime;

export interface ResolveLocalTimeOptions {
  /** Defaults to "skip" (the v5 binding). */
  nonexistentPolicy?: NonexistentLocalTimePolicy;
}

const MS_PER_HOUR = 3600000;

/** Format an instant as its local wall clock "YYYY-MM-DDTHH:mm:ss" in a zone. */
export function formatWallClock(instant: Date, timeZone: string): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  let year = "";
  let month = "";
  let day = "";
  let hour = "";
  let minute = "";
  let second = "";
  for (const part of formatter.formatToParts(instant)) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
    else if (part.type === "hour") hour = part.value;
    else if (part.type === "minute") minute = part.value;
    else if (part.type === "second") second = part.value;
  }
  // Some ICU builds emit hour "24" for midnight even with h23; normalise.
  if (hour === "24") hour = "00";
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`;
}

/** The zone's UTC offset, in milliseconds, at the given instant. */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const wall = formatWallClock(instant, timeZone);
  return Date.parse(`${wall}Z`) - instant.getTime();
}

/** True when the IANA zone id is one this runtime can resolve. */
export function isSupportedTimezone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string" || timeZone.trim().length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function isValidLocalDateString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const asUtc = Date.UTC(y, m - 1, d);
  const date = new Date(asUtc);
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function isValidLocalTimeString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [h, m] = value.split(":").map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

/** Minutes since local midnight for an "HH:mm" string. */
export function minutesOfDay(value: string): number | null {
  if (!isValidLocalTimeString(value)) return null;
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

/** Add whole days to a "YYYY-MM-DD" string without touching a timezone. */
export function addLocalDays(localDate: string, days: number): string {
  const [y, m, d] = localDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate(),
  ).padStart(2, "0")}`;
}

/**
 * Quiet window test on local minutes since midnight. The window MAY cross
 * midnight. An empty window, or a start equal to the end, means "no quiet
 * hours configured".
 */
export function isWithinQuietHours(
  localMinutes: number,
  quietStart: string | undefined,
  quietEnd: string | undefined,
): boolean {
  if (!quietStart || !quietEnd) return false;
  const start = minutesOfDay(quietStart);
  const end = minutesOfDay(quietEnd);
  if (start === null || end === null) return false;
  if (start === end) return false;
  if (start < end) return localMinutes >= start && localMinutes < end;
  return localMinutes >= start || localMinutes < end;
}

/** True when the planned local time is AFTER the bedtime boundary. */
export function isAfterBedtime(plannedLocalMinutes: number, bedtimeLocalMinutes: number | null): boolean {
  if (bedtimeLocalMinutes === null) return false;
  return plannedLocalMinutes > bedtimeLocalMinutes;
}

/**
 * Resolve a local wall-clock date/time in an IANA zone to a UTC instant.
 *
 * The algorithm:
 *   1. Treat the local wall clock as if it were UTC ("base").
 *   2. Collect every UTC offset the zone uses around that moment.
 *   3. For each offset, compute the candidate instant and keep it only if the
 *      zone actually renders that instant as the requested wall clock.
 *   4. Zero candidates → the local time does not exist (a DST gap).
 *      One candidate → exact. Two candidates → ambiguous; use the earlier one.
 */
export function resolveLocalTime(
  localDate: string,
  localTime: string,
  timeZone: string,
  options: ResolveLocalTimeOptions = {},
): LocalTimeResult {
  if (!isValidLocalDateString(localDate)) {
    return { status: "invalid", reason: "invalid_local_date", message: `invalid local date "${localDate}"` };
  }
  if (!isValidLocalTimeString(localTime)) {
    return { status: "invalid", reason: "invalid_local_time", message: `invalid local time "${localTime}"` };
  }
  if (!isSupportedTimezone(timeZone)) {
    return { status: "invalid", reason: "invalid_timezone", message: `unsupported timezone "${timeZone}"` };
  }

  const target = `${localDate}T${localTime}:00`;
  const base = Date.parse(`${target}Z`);
  if (Number.isNaN(base)) {
    return { status: "invalid", reason: "invalid_local_date", message: `invalid local date "${localDate}"` };
  }

  const offsets = new Set<number>();
  for (let k = -26; k <= 26; k++) {
    offsets.add(zoneOffsetMs(new Date(base + k * MS_PER_HOUR), timeZone));
  }

  const candidates: number[] = [];
  for (const offset of offsets) {
    const candidate = base - offset;
    if (formatWallClock(new Date(candidate), timeZone) === target) candidates.push(candidate);
  }
  candidates.sort((a, b) => a - b);

  if (candidates.length === 1) {
    return {
      status: "resolved",
      localDate,
      localTime,
      timezone: timeZone,
      utcInstant: new Date(candidates[0]).toISOString(),
      resolution: "exact",
      ambiguousAlternatives: [],
    };
  }

  if (candidates.length > 1) {
    const [earliest, ...rest] = candidates;
    return {
      status: "resolved",
      localDate,
      localTime,
      timezone: timeZone,
      utcInstant: new Date(earliest).toISOString(),
      resolution: "ambiguous_first_occurrence",
      ambiguousAlternatives: rest.map((ms) => new Date(ms).toISOString()),
    };
  }

  // The local time does not exist in this zone on this date.
  const policy = options.nonexistentPolicy ?? "skip";
  if (policy === "shift_forward") {
    const transition = findTransitionInstant(base, timeZone);
    if (transition !== null) {
      return {
        status: "resolved",
        localDate,
        localTime,
        timezone: timeZone,
        utcInstant: new Date(transition).toISOString(),
        resolution: "nonexistent_shifted_forward",
        ambiguousAlternatives: [],
      };
    }
  }
  return {
    status: "nonexistent",
    localDate,
    localTime,
    timezone: timeZone,
    resolution: "nonexistent_skipped",
    message: `local time ${localDate} ${localTime} does not exist in ${timeZone} (daylight-saving gap); the occurrence is skipped`,
  };
}

/**
 * The instant at which the zone's offset changes, closest to `baseMs`.
 * Used only by the opt-in "shift_forward" policy.
 */
export function findTransitionInstant(baseMs: number, timeZone: string): number | null {
  const samples: Array<{ t: number; offset: number }> = [];
  for (let k = -26; k <= 26; k++) {
    const t = baseMs + k * MS_PER_HOUR;
    samples.push({ t, offset: zoneOffsetMs(new Date(t), timeZone) });
  }
  const transitions: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1];
    const after = samples[i];
    if (before.offset === after.offset) continue;
    let lo = before.t;
    let hi = after.t;
    for (let iteration = 0; iteration < 48 && hi - lo > 1000; iteration++) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (zoneOffsetMs(new Date(mid), timeZone) === before.offset) lo = mid;
      else hi = mid;
    }
    transitions.push(hi);
  }
  if (transitions.length === 0) return null;
  transitions.sort((a, b) => Math.abs(a - baseMs) - Math.abs(b - baseMs));
  return transitions[0];
}

/** Local "HH:mm" of an instant in a zone. */
export function localTimeOfInstant(instant: Date, timeZone: string): string {
  const wall = formatWallClock(instant, timeZone);
  return wall.slice(11, 16);
}

/** Local "YYYY-MM-DD" of an instant in a zone. */
export function localDateOfInstant(instant: Date, timeZone: string): string {
  return formatWallClock(instant, timeZone).slice(0, 10);
}
