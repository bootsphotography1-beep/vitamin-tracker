/** Wall-clock → UTC resolution for a real IANA time zone.
 *
 *  The planner must never guess a UTC offset, never slice UTC days and never
 *  read the device clock. Every instant is derived from (local date, local
 *  wall-clock time, IANA zone) with an explicit, recorded policy:
 *
 *   - a local time that does not exist (spring-forward gap) is SKIPPED:
 *     the resolver returns null and the occurrence is not planned;
 *   - a local time that exists twice (fall-back overlap) resolves to the
 *     EARLIER instant, once — the same meal never yields two reminders;
 *   - an unsupported zone or a malformed date/time fails CLOSED (null).
 *
 *  Pure functions only: no Date.now(), no device zone, no randomness. */

export type LocalTimeResolution = "exact" | "ambiguous_first_occurrence";

export interface ResolvedLocalTime {
  /** Epoch milliseconds of the chosen instant. */
  epochMs: number;
  /** ISO-8601 UTC instant. */
  utc: string;
  /** How the local time was resolved. */
  resolution: LocalTimeResolution;
}

const TIME_RE = /^(\d{2}):(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True when the runtime knows the zone. Never guesses a fallback zone. */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The device's own zone, or null when the runtime cannot report one. */
export function deviceTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : null;
  } catch {
    return null;
  }
}

/** Resolve a local wall-clock time in an IANA zone.
 *
 *  Returns null when the time does not exist (DST gap), when the zone is
 *  unsupported, or when the date/time is malformed. */
export function resolveLocalTime(
  localDate: string,
  localTime: string,
  timeZone: string,
): ResolvedLocalTime | null {
  if (!isValidTimeZone(timeZone)) return null;

  const dateParts = DATE_RE.exec(localDate);
  const timeParts = TIME_RE.exec(localTime);
  if (!dateParts || !timeParts) return null;

  const year = Number(dateParts[1]);
  const month = Number(dateParts[2]);
  const day = Number(dateParts[3]);
  const hour = Number(timeParts[1]);
  const minute = Number(timeParts[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  // Reject impossible calendar dates (e.g. 2026-02-30).
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  const wallUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const target = `${localDate}T${pad2(hour)}:${pad2(minute)}`;

  // Every distinct offset in force around the target day. Two candidates for
  // the same wall clock mean either a gap (neither round-trips) or an overlap
  // (both round-trip).
  const offsets = new Set<number>();
  for (const dayOffset of [-2, -1, 0, 1, 2]) {
    offsets.add(zoneOffsetMs(wallUtc + dayOffset * 86_400_000, timeZone));
  }

  const valid: number[] = [];
  for (const offset of offsets) {
    const candidate = wallUtc - offset;
    if (wallClockInZone(candidate, timeZone) === target) valid.push(candidate);
  }
  if (valid.length === 0) return null; // non-existent local time → skip

  valid.sort((a, b) => a - b);
  const chosen = valid[0]; // earlier instant wins an overlap, exactly once
  return {
    epochMs: chosen,
    utc: new Date(chosen).toISOString(),
    resolution: valid.length > 1 ? "ambiguous_first_occurrence" : "exact",
  };
}

/** The offset (ms) the zone is using at a given instant: wallClock - utc. */
function zoneOffsetMs(epochMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(epochMs));

  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "0";
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  let hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const second = Number(get("second"));
  if (hour === 24) hour = 0; // some engines report midnight as 24
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** The wall-clock reading of an instant in a zone, as "YYYY-MM-DDTHH:mm". */
export function wallClockInZone(epochMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(epochMs));

  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "0";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  return `${get("year")}-${get("month")}-${get("day")}T${pad2(hour)}:${get("minute")}`;
}

/** The local calendar date ("YYYY-MM-DD") of an instant in a zone. */
export function localDateInZone(epochMs: number, timeZone: string): string {
  return wallClockInZone(epochMs, timeZone).slice(0, 10);
}

/** The local wall-clock time ("HH:mm") of an instant in a zone. */
export function localTimeInZone(epochMs: number, timeZone: string): string {
  return wallClockInZone(epochMs, timeZone).slice(11, 16);
}

/** Add whole days to a "YYYY-MM-DD" key without touching UTC. */
export function addDaysToKey(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + delta);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Format a 24-hour "HH:mm" wall-clock time as a 12-hour display string
 *  ("8:00 AM", "10:30 PM"). Invalid input is passed through unchanged. */
export function formatTime12h(hhmm: string): string {
  const split = splitTime12h(hhmm);
  if (!split) return hhmm;
  const { hour12, minute, period } = split;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

/** Split a 24-hour "HH:mm" time into its 12-hour components. */
export function splitTime12h(
  hhmm: string,
): { hour12: number; minute: number; period: "AM" | "PM" } | null {
  if (typeof hhmm !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  const hour24 = Number(m[1]);
  const minute = Number(m[2]);
  const period: "AM" | "PM" = hour24 >= 12 ? "PM" : "AM";
  let hour12 = hour24 % 12;
  if (hour12 === 0) hour12 = 12;
  return { hour12, minute, period };
}

/** Join 12-hour components back into a canonical 24-hour "HH:mm" string. */
export function joinTime12h(hour12: number, minute: number, period: "AM" | "PM"): string {
  if (!Number.isInteger(hour12) || hour12 < 1 || hour12 > 12) return "";
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return "";
  if (period !== "AM" && period !== "PM") return "";
  let hour24 = hour12 % 12;
  if (period === "PM") hour24 += 12;
  return `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Parse a free-form 12-hour (or canonical 24-hour) time input into "HH:mm".
 *  Accepts case-insensitive AM/PM with optional whitespace. Returns null when
 *  the input cannot be resolved to a valid clock time. */
export function parseTime12hInput(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Canonical 24-hour input.
  const canonical = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (canonical) return `${canonical[1]}:${canonical[2]}`;

  // 12-hour input with AM/PM.
  const m = /^(\d{1,2})(?::?([0-5]\d))?\s*(am|pm)$/i.exec(trimmed);
  if (m) {
    const hour12 = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    const period = m[3].toUpperCase() as "AM" | "PM";
    return joinTime12h(hour12, minute, period) || null;
  }

  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
