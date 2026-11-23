import { useEffect, useMemo, useState } from "react";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import { resolveMealContext, type MealContext } from "../lib/mealContext";

/** The diary's meal prompt.
 *
 *  The prompt is a suggestion, never a record of food. It may refresh on a
 *  minute boundary, when the app comes back to the foreground and when the
 *  saved schedule changes — but it never mutates a destination that is
 *  already being edited. */
export function useMealContext(): MealContext {
  const { state } = useAppState();
  const { schedule } = useReminders();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // A schedule change (or its first load) refreshes the prompt immediately.
  const scheduleKey = schedule ? `${schedule.revision}:${schedule.timeZone}` : "none";
  const diary = state.diary;

  return useMemo(
    () => {
      const context = resolveMealContext({
        now,
        selectedDate: state.selectedDate,
        schedule,
        hasHistory: (meal) => !state.demo && meal !== null &&
          new Set(diary.filter((e) => e.meal === meal && e.date < state.selectedDate).map((e) => e.date)).size >= 2,
      });
      if (!context.meal || !diary.some((e) => e.meal === context.meal && e.date === state.selectedDate)) return context;
      const meal = labelMeal(context.meal);
      return {
        ...context,
        heading: `${meal} is logged`,
        actionLabel: `Add to ${meal.toLowerCase()}`,
        body: "Add any other foods you had with this meal.",
      };
    },
    [now, scheduleKey, state.selectedDate, state.demo, diary, schedule],
  );
}
