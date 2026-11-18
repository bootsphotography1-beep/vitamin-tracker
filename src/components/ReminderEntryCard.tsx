import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";

/** The preferences entry card (v5 context: entry.md).
 *
 *  It sits after Account & sync on You/preferences and opens the meal
 *  rhythm editor. Reminder delivery stays opt-in and is unavailable in the
 *  local preview, so the wording never promises a reminder. */
export function ReminderEntryCard() {
  const { dispatch } = useAppState();
  return (
    <section className="entry-card" aria-label="Meal rhythm and reminders">
      <p className="entry-card-title">Meal rhythm &amp; reminders</p>
      <p className="entry-card-body">
        Choose your meal times, protect quiet hours, and preview private food reminders.
      </p>
      <Button onClick={() => dispatch({ type: "navigate", view: "rhythm" })}>Set your rhythm</Button>
    </section>
  );
}
