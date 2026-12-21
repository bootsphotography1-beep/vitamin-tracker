import { t } from "../../i18n";
import { formatShort, todayKey } from "../../lib/dates";

/**
 * The date of an Apple Health reading, written the way the design writes
 * it: "Today" for the current local day, the short date for every other
 * day. The formatting itself comes from the shared date helpers, so the
 * readout and the step always say the same thing about the same day.
 */
export function healthDateLabel(date: string): string {
  if (date === todayKey()) return t("Today");
  return formatShort(date);
}
