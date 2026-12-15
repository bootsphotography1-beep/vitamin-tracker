/** Coach mode · Mike's coaching lines (SCAFFOLD ONLY, not wired into the app).
 *
 *  Voice: Mike, direct and warm. Pushes heavier, safe, steady progress. Rules every line follows
 *  (tests/coach-scaffold.test.ts checks the word bans):
 *   - Sentence case. No all-caps labels.
 *   - No medical claims, no injury promises, no talk of any medication or dosing.
 *   - Never "tone"/"toning" as a goal, never "deficient", never "burn fat", never "guaranteed".
 *   - Numbers come from the person's own log; Coach never invents a figure.
 *  {placeholders} are filled from CoachFeedback.params. */

import type { FeedbackKind } from "./types";

export const COACH_COPY: Record<FeedbackKind, string> = {
  pr: "New best on {exercise}: {load} × {reps}. That beats your last top set by {delta}.",
  "add-load": "Every set of {exercise} hit {reps}. Next time, go up to {nextLoad}.",
  "add-reps": "Same weight next time on {exercise}. Aim for one more rep on set {set}.",
  "too-light": "{reps} reps on {exercise} is past the range. Add weight next set; heavier sets build more.",
  "stall-reset":
    "{exercise} has held at {load} for {count} sessions. Drop to {resetLoad} and build back up over the next few sessions.",
  "plateau-swap":
    "{exercise} hasn't moved in {count} sessions, even after a reset. Try {swap} for the next four weeks, then come back to it.",
  "regression-check":
    "{exercise} is down a little from your best. Sleep, food and stress all show up in the bar. Keep the weight steady this week.",
  "protein-nudge": "Protein was under your target on {days} of the last 7 days. Muscle is built from it: aim for {grams} g today.",
  consistency: "That's {count} sessions this week. Showing up is the part that compounds.",
  "pain-swap":
    "You flagged {exercise}. Skip it today and try {swap} instead. If pain keeps coming back, check in with a professional.",
};

/** Words Coach copy must never contain (case-insensitive, whole words). */
export const BANNED_COACH_WORDS = [
  "tone",
  "toning",
  "toned",
  "deficient",
  "deficiency",
  "guarantee",
  "guaranteed",
  "cure",
  "dose",
  "dosing",
  "injection",
] as const;
