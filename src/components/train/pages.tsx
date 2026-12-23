import type { ComponentType } from "react";
import type { TrainRoute } from "./nav";
import { PastLiftsPage, SessionPage } from "./PastLifts";
import { EditSessionPage } from "./EditSession";
import { MusclesPage } from "./MuscleMap";
import { WorkoutImportPage } from "./WorkoutImport";
import { WeeklyStatsPage } from "./WeeklyStats";
import { PlansPage, PlanEditorPage } from "./Plans";
import { ExerciseDetailPage } from "./ExerciseDetail";
import { TrainSettingsPage } from "./TrainSettings";
import { AcknowledgementsPage } from "./Acknowledgements";

/**
 * Page registry for Train's pushed routes. Each page module is built by its
 * own ticket; the orchestrator swaps a placeholder for the real import once
 * that page lands, so the tree typechecks while pages are in flight.
 */
export const PAGES: Record<Exclude<TrainRoute["name"], "home">, ComponentType> = {
  plans: PlansPage, plan: PlanEditorPage, stats: WeeklyStatsPage, history: PastLiftsPage, muscles: MusclesPage, import: WorkoutImportPage, session: SessionPage, "edit-session": EditSessionPage,
  exercise: ExerciseDetailPage, settings: TrainSettingsPage, acknowledgements: AcknowledgementsPage,
};
