import { useEffect, useMemo } from "react";
import { computeTotals } from "../../lib/nutrition";
import { useFoodResolver } from "../../lib/foods";
import { addDays } from "../../lib/dates";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import {
  averageScore,
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  scoreDeltaText,
  selectDiaryTargets,
  hasPersonalMacroTargets,
} from "../diaryNutrientPreviewModel";
import { DiaryNutrientPreview } from "../DiaryNutrientPreview";
import { useLogRingMotion } from "../useLogRingMotion";
import "../../styles/desktop-score-card.css";

/** The web's Today leads with the same Micronutrient score card the phone shows:
 *  the same 3D ring (drag, scroll spin, pointer follow, segment pulses, score
 *  roll), the same nutrient map unwind, and the same log-to-ring motion. It is
 *  `DiaryNutrientPreview` in its "web" variant plus `useLogRingMotion`, so the
 *  animations are the phone's code paths, not copies. Sits under the date
 *  header and week strip, above the meal table, at every width from 768 up. */
export function DesktopTodayScoreCard() {
  const { state, dispatch } = useAppState();
  const { profile, targets: profileTargets } = useNutritionProfile();
  const getFood = useFoodResolver(state.customFoods);
  const date = state.selectedDate;
  const { ring, motion, stageRef, node: logMotionNode } = useLogRingMotion(date, false);

  // A log for another day has no ring here to land on: release it.
  const pending = state.pendingLogMotion;
  useEffect(() => {
    if (pending && !motion) dispatch({ type: "dismissLogMotion", id: pending.id });
  }, [pending, motion, dispatch]);

  const entries = useMemo(() => state.diary.filter((entry) => entry.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  const hasEntries = entries.length > 0;
  const targets = selectDiaryTargets(profile, profileTargets);
  const trackOnly = profile.goal === "track-only";
  const score = useMemo(() => buildMicronutrientScore(totals, profile, hasEntries), [totals, profile, hasEntries]);
  const calories = buildCaloriesLeft(totals, targets.energy, hasEntries, trackOnly);
  const macros = buildMacroColumns(totals, targets, hasEntries, trackOnly, hasPersonalMacroTargets(profile, profileTargets));
  const weekEntries = useMemo(() => {
    const keys = new Set(Array.from({ length: 7 }, (_, index) => addDays(date, -(index + 1))));
    return state.diary.filter((entry) => keys.has(entry.date));
  }, [state.diary, date]);
  const previousWeekScore = useMemo(() => {
    const scoreOn = (key: string) => {
      const dayEntries = weekEntries.filter((entry) => entry.date === key);
      if (dayEntries.length === 0) return null;
      return buildMicronutrientScore(computeTotals(dayEntries, getFood).totals, profile, true).score;
    };
    return averageScore(Array.from({ length: 7 }, (_, index) => scoreOn(addDays(date, -(index + 1)))));
  }, [weekEntries, getFood, profile, date]);

  return (
    <div className="desktop-score-card" data-testid="today-score-card">
      {logMotionNode}
      <DiaryNutrientPreview
        variant="web"
        score={score}
        deltaText={scoreDeltaText(score.score, previousWeekScore)}
        calories={calories}
        macros={macros}
        hasEntries={hasEntries}
        displayScoreOverride={ring?.displayScoreOverride}
        segmentCoverageOverrides={ring?.segmentCoverageOverrides ?? null}
        segmentPulseTimestamps={ring?.segmentPulseTimestamps ?? null}
        stageRef={stageRef}
        onOpenNutrient={(nutrientId) => dispatch({ type: "openNutrient", nutrientId, fromMap: true })}
      />
    </div>
  );
}
