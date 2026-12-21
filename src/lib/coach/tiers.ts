/** Coach mode · free Train vs premium Coach (SCAFFOLD ONLY, not wired into the app).
 *
 *  Fin, 2026-12-15: workout tracking and the preloaded workouts and programs are free for everyone.
 *  Coach, the part that thinks for you, is premium. Spec: docs/coach-mode/SPEC.md §2a.
 *
 *  The build adds "coach" to PremiumFeature in premiumGate.ts with no free daily allowance. That
 *  file is app code and is not touched by this scaffold. */

import { msg } from "../../i18n";

export type TrainCapability =
  | "train-tab"
  | "programs"
  | "free-logging"
  | "session-logger"
  | "rest-timer"
  | "exercise-demos"
  | "last-time-values"
  | "personal-records"
  | "history"
  | "progress-chart"
  | "manual-replace"
  | "pain-swap"
  | "export"
  | "mikes-call"
  | "session-review"
  | "plateau-detection"
  | "nutrition-check"
  | "ranked-swaps"
  | "protein-floor"
  | "meal-suggestions";

/** Free for everyone, guests included. Safety ("pain-swap") is always free. */
export const FREE_TRAIN_CAPABILITIES: readonly TrainCapability[] = [
  "train-tab",
  "programs",
  "free-logging",
  "session-logger",
  "rest-timer",
  "exercise-demos",
  "last-time-values",
  "personal-records",
  "history",
  "progress-chart",
  "manual-replace",
  "pain-swap",
  "export",
];

/** Premium Coach: needs Premium and the Coach switch on (CoachSettings.enabled). */
export const COACH_PREMIUM_CAPABILITIES: readonly TrainCapability[] = [
  "mikes-call",
  "session-review",
  "plateau-detection",
  "nutrition-check",
  "ranked-swaps",
  "protein-floor",
  "meal-suggestions",
];

/** premiumGate.ts feature id (also the upgrade paywall's `trigger`). The id only: no
 *  training data, weights, exercise names, targets or profile flags are ever sent with it. */
export const COACH_PREMIUM_FEATURE = "coach" as const;

/** Free users get no daily allowance of Coach: it is all or nothing. */
export const COACH_FREE_DAILY_LIMIT = 0;

/** Web has no paywall surface. */
export const COACH_WEB_PREMIUM_MESSAGE = msg("Coach is part of Premium in the iOS app.");
