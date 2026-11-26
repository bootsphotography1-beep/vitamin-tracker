import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { computeTotals } from "../lib/nutrition";
import { macroEnergyShares, NUTRITION_ESTIMATE_NOTICE } from "../lib/nutritionTargets";
import type { NutrientId } from "../data/nutrients";
import { DateNav } from "./DateNav";
import { MacroTotals } from "./MacroTotals";
import { MacroChart } from "./MacroChart";
import { buildMacroSplit } from "./macroTotalsModel";
import { NutrientTable } from "./NutrientTable";
import { NutrientDetail } from "./NutrientDetail";
import { AppleHealthEnergy } from "./nutrition-setup/AppleHealthEnergy";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import {
  EssentialNutrientsTutorial,
  hasSeenNutrientsTutorial,
} from "./EssentialNutrientsTutorial";
import { SlideStackView } from "./motion/SlideStackView";

/** Daily nutrients (design: Daily nutrients / Daily nutrients · pie,
 *  Daily nutrients · bars, Micronutrient progress).
 *
 *  The screen is ONE scroll:
 *    1. the day's energy and the suggested daily intake;
 *    2. the Macro split card — a pie or bars view of the same numbers,
 *       with Logged, Share and Suggested for each macro;
 *    3. the micronutrient progress list — every tracked micronutrient with
 *       a 100% reference track, plus the separate fiber row, and a link
 *       into each nutrient's detail page.
 *
 *  Nothing here is invented: an amount no logged food reported is an em
 *  dash, a reference the active table does not publish says so, and the
 *  macro share is computed from the reported grams only. */
export function NutrientsScreen() {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { profile, targets, update } = useNutritionProfile();
  const [showReference, setShowReference] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((e) => e.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);

  // First visit to this tab opens the guide once. Closing it (Skip, Escape,
  // Explore my nutrients) is what marks it seen, so it can always be replayed.
  useEffect(() => {
    if (hasSeenNutrientsTutorial()) return;
    setTutorialOpen(true);
  }, []);

  /** The share of macro calories each macro carries, or null when the day
   *  does not report a complete split. */
  const shares = useMemo(() => macroEnergyShares(totals.totals), [totals]);
  const split = useMemo(() => buildMacroSplit(totals.totals, shares, targets), [totals, shares, targets]);

  const lastListScroll = useRef<number | null>(null);
  const lastRow = useRef<NutrientId | null>(null);
  const openNutrient = (nutrientId: NutrientId) => {
    lastRow.current = nutrientId;
    lastListScroll.current = document.querySelector(".scroll-viewport, .desktop-main-inner")?.scrollTop ?? 0;
    dispatch({ type: "openNutrient", nutrientId });
  };

  useLayoutEffect(() => {
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    if (!scroller) return;
    if (state.nutrientDetail) {
      scroller.scrollTop = 0;
    } else if (lastListScroll.current != null) {
      scroller.scrollTop = lastListScroll.current;
      scroller.querySelector<HTMLElement>(`button[data-nutrient="${lastRow.current}"]`)?.focus({ preventScroll: true });
      lastListScroll.current = null;
      lastRow.current = null;
    }
  }, [state.nutrientDetail]);

  if (state.nutrientDetail) {
    return <NutrientDetail
      date={date}
      total={totals.totals[state.nutrientDetail]}
      entries={entries}
      getFood={getFood}
      profile={profile}
      onBack={() => dispatch({ type: "closeNutrient" })}
      onSelectEntry={(entry) => dispatch({
        type: "openPortion",
        target: { entryId: entry.id, foodId: entry.foodId, meal: entry.meal },
      })}
    />;
  }

  const hasEntries = entries.length > 0;

  return (
    <SlideStackView
      viewKey={showReference ? "reference" : "root"}
      isChild={showReference}
      onBack={() => setShowReference(false)}
    >
      {showReference ? (
        <ReferenceSettings
          profile={profile}
          onSave={update}
          onClose={() => setShowReference(false)}
        />
      ) : (
        <>
          <h1 ref={headingRef} className="mike-page-title mike-nutrients-title" tabIndex={-1}>Daily nutrients</h1>
          <DateNav />

          <button
            type="button"
            className="mike-nt-open"
            data-testid="open-nutrients-tutorial"
            onClick={() => setTutorialOpen(true)}
          >
            Essential nutrients guide
          </button>

          <MacroTotals totals={totals.totals} variant="headline" suggested={targets} />

          {/* The wearable's active energy, read for the same day. It is its own
              read-only readout: it never changes the intake figures above. */}
          <AppleHealthEnergy date={date} />

          <MacroChart model={split} />

          {targets ? <p className="mike-note">{NUTRITION_ESTIMATE_NOTICE}</p> : null}

          <h2 className="mike-page-title mike-progress-title">Micronutrient progress</h2>

          <div className="mike-row-link" role="group">
            <span className="mike-row-link-label" data-testid="active-reference-table">
              {activeTableLabel(profile)}
            </span>
            <button type="button" className="mike-row-action" onClick={() => setShowReference(true)}>
              Edit
            </button>
          </div>

          <p className="mike-progress-hint">Progress uses amounts reported by your logged foods. A dash means no foods reported an amount.</p>

          <details className="mike-jargon-help">
            <summary>What do mcg, RDA, and AI mean?</summary>
            <p>
              <strong>mg</strong> is milligrams and <strong>mcg</strong> is micrograms (1/1,000 of a mg).{" "}
              <strong>RDA</strong> is the official recommended daily target for most adults, <strong>AI</strong> is an
              estimated daily target when an exact RDA isn’t set, and <strong>DV</strong> is the standard food-label Daily
              Value. <strong>RAE</strong>, <strong>DFE</strong>, and <strong>NE</strong> simply adjust for how well your
              body absorbs different food forms.
            </p>
          </details>

          {!hasEntries ? <p className="mike-note">Log food to see the nutrients it reports.</p> : null}

          <NutrientTable totals={totals.totals} profile={profile} onOpen={openNutrient} />

          <EssentialNutrientsTutorial
            open={tutorialOpen}
            onClose={() => setTutorialOpen(false)}
            totals={totals.totals}
            profile={profile}
            returnFocusRef={headingRef}
          />
        </>
      )}
    </SlideStackView>
  );
}
