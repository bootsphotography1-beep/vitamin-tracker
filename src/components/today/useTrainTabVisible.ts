import { useAppModuleVisible } from "../../lib/todayWidgets";
import { useTrainingOptional } from "../train/TrainingContext";

/** The Train tab follows the Workout widget (Pass 2: a removed widget's module
 *  leaves the app). A workout in progress keeps the tab, so it can always be
 *  finished. */
export function useTrainTabVisible(): boolean {
  const visible = useAppModuleVisible("training");
  const training = useTrainingOptional();
  return visible || Boolean(training?.data.draft);
}
