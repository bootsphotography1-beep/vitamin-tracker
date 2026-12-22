import { formatDate } from "../../i18n";
import { addDays } from "../../lib/dates";

function shortDate(day: string) {
  return formatDate(new Date(day + "T12:00"), { month: "short", day: "numeric" });
}
/** "Dec 7 – 13" or "Nov 30 – Dec 6". */
export function weekRange(start: string) {
  const end = addDays(start, 6);
  const a = new Date(start + "T12:00"), b = new Date(end + "T12:00");
  return shortDate(start) + " – " + (a.getMonth() === b.getMonth() ? String(b.getDate()) : shortDate(end));
}
