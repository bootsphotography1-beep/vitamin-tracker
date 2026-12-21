/** Coach mode · Mike's coaching lines (SCAFFOLD ONLY, not wired into the app).
 *
 *  Voice: Mike, direct and warm. Pushes heavier, safe, steady progress. Rules every line follows
 *  (tests/coach-scaffold.test.ts checks the word bans):
 *   - Sentence case. No all-caps labels.
 *   - No medical claims, no injury promises, no talk of any medication or dosing.
 *   - Never "tone"/"toning" as a goal, never "deficient", never "burn fat", never "guaranteed".
 *   - Numbers come from the person's own log; Coach never invents a figure.
 *  {placeholders} are filled from CoachFeedback.params. */

import { msg } from "../../i18n";
import type { CoachSuggestionReason, FeedbackKind } from "./types";

export const COACH_COPY: Record<FeedbackKind, string> = {
  pr: msg("New best on {exercise}: {load} × {reps}. That beats your last top set by {delta}."),
  "add-load": msg("Every set of {exercise} hit {reps}. Next time, go up to {nextLoad}."),
  "add-reps": msg("Same weight next time on {exercise}. Aim for one more rep on set {set}."),
  "too-light": msg("{reps} reps on {exercise} is past the range. Add weight next set; heavier sets build more."),
  "stall-reset":
    msg("{exercise} has held at {load} for {count} sessions. Drop to {resetLoad} and build back up over the next few sessions."),
  "plateau-swap":
    msg("{exercise} hasn't moved in {count} sessions, even after a reset. Try {swap} for the next four weeks, then come back to it."),
  "regression-check":
    msg("{exercise} is down a little from your best. Sleep, food and stress all show up in the bar. Keep the weight steady this week."),
  "protein-nudge": msg("Protein was under your target on {days} of the last 7 days. Muscle is built from it: aim for {grams} g today."),
  consistency: msg("That's {count} sessions this week. Showing up is the part that compounds."),
  "pain-swap":
    msg("You flagged {exercise}. Skip it today and try {swap} instead. If pain keeps coming back, check in with a professional."),
};

/** Second line of a meal suggestion row: "Suggested by Mike · <reason>". Targets and training
 *  only. Never a health outcome, a deficiency, a portion or an instruction to eat an amount. */
export const COACH_SUGGESTION_SOURCE = msg("Suggested by Mike");

export const COACH_SUGGESTION_REASON_COPY: Record<CoachSuggestionReason, string> = {
  "training-day-protein": msg("protein for training day"),
  "remaining-protein": msg("fits your remaining protein"),
  "remaining-carbs": msg("fits your remaining carbs"),
};

/** What free users see in place of Coach (spec §2a). One quiet line per surface, never on Today. */
export const COACH_LOCKED_COPY = {
  loggerTarget: msg("Mike's call is part of Coach"),
  summaryCard: msg("Want Mike to plan your next session? Coach sets your targets and spots plateaus."),
  summaryButton: msg("See Coach"),
  progressState: msg("Coach tracks plateaus for you"),
  swapPicks: msg("Coach picks the best swaps for you"),
  paywallLine: msg("Mike plans every session, spots plateaus and suggests meals for training days."),
} as const;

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
  "lacking",
  "supplement",
  "supplements",
] as const;
