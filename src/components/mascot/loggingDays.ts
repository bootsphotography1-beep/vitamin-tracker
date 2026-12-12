import { addDays, isValidKey } from "../../lib/dates";

/**
 * "Days logged" with an automatic grace day: one missed day in any rolling 7 days is bridged when the days on both
 * sides were logged. A pure projection of the saved diary: nothing is stored, nothing can be bought or restored,
 * and a break is never announced. Local day keys only, so a DST day cannot shift or drop a day.
 */
export interface LoggingDays {
  /** Logged days in the current run (bridged gap days are not counted). */
  days: number;
  /** Day keys bridged by a grace day. */
  bridged: string[];
}

export function loggingDays(loggedDays: ReadonlySet<string>, today: string): LoggingDays {
  // The run ends today, or yesterday while today has nothing logged yet.
  let cursor = loggedDays.has(today) ? today : addDays(today, -1);
  if (!isValidKey(cursor) || !loggedDays.has(cursor)) return { days: 0, bridged: [] };
  let days = 0;
  const bridged: string[] = [];
  let sinceBridge = Infinity;
  // Walk back one calendar day at a time.
  for (let guard = 0; guard < 4000; guard++) {
    if (loggedDays.has(cursor)) {
      days++;
      sinceBridge++;
      cursor = addDays(cursor, -1);
      continue;
    }
    // One missing day: bridge it only if the day before it was logged and no bridge was used in the last 7 days.
    const before = addDays(cursor, -1);
    if (loggedDays.has(before) && sinceBridge >= 7) {
      bridged.push(cursor);
      sinceBridge = 0;
      cursor = before;
      continue;
    }
    break;
  }
  return { days, bridged };
}
