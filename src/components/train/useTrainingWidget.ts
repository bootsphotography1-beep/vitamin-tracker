import { useEffect, useMemo, useState } from "react";
import { useT } from "../../i18n";
import { DAY_CUTOFF_EVENT, getDayCutoffHour, todayKey } from "../../lib/dates";
import { isNativeNotificationsAvailable, syncTrainingWidget } from "../../lib/nativeNotifications";
import { countedSets } from "../../lib/train/suggestions";
import type { Training } from "../../lib/train/workout";
import { buildTrainingWidgetSnapshot } from "../../lib/trainingWidgetSnapshot";
import { setVisibleInterval } from "../../lib/visibleInterval";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { figureBodyFor } from "./muscleFigure";

const clock = () => `${todayKey()} ${getDayCutoffHour()}`;

/** Keeps the home-screen Training widgets on this week. They hear about it only when something they show changed: a workout, the unit, the figure,
 *  the language, the day (also when the app comes back after a night), or everything erased, which is a week with nothing in it. */
export function useTrainingWidget(data: Training): void {
  const t = useT();
  const native = isNativeNotificationsAvailable();
  const body = figureBodyFor(useNutritionProfile().profile.sex);
  const [day, setDay] = useState(clock);
  useEffect(() => {
    if (!native) return;
    const tick = () => setDay(clock());
    const stop = setVisibleInterval(tick, 30_000);
    window.addEventListener(DAY_CUTOFF_EVENT, tick);
    return () => { stop(); window.removeEventListener(DAY_CUTOFF_EVENT, tick); };
  }, [native]);

  const { draft, sessions, settings: { unit } } = data;
  // Typing a weight changes the draft but nothing the widgets show, and the week is work to add up.
  const running = draft ? JSON.stringify([draft.name, countedSets(draft), draft.lifts.reduce((n, l) => n + l.rows.length, 0)]) : "";
  const shown = useMemo(
    () => native ? JSON.stringify({ ...buildTrainingWidgetSnapshot(data, body, new Date(), getDayCutoffHour()), updatedAt: 0 }) : "",
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [native, sessions, unit, running, body, day, t],
  );
  useEffect(() => {
    if (shown) void syncTrainingWidget({ ...JSON.parse(shown), updatedAt: Date.now() });
  }, [shown]);
}
