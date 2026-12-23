import { useEffect, useId, useMemo, useRef } from "react";
import { getFoodResolver } from "../../lib/foods";
import { isDeletedFood } from "../../lib/deletedFoods";
import { deviceTimeZone, formatTime12h, localTimeInZone } from "../../lib/localTime";
import type { NudgeNote } from "../../lib/nutrientNudges";
import type { DailyNutrients, SevenDayLowNutrientsResult } from "../../lib/lowNutrients";
import type { NutrientId } from "../../data/nutrients";
import { useAppState } from "../../state/AppStateContext";
import { mealSlotForNow } from "../firstmeal/quickPicks";
import { FoodRowIcon } from "../ui/FoodRowIcon";
import { buildDailyGapsView, buildGapsView, easyIdeasFromHistory, type GapRow } from "./gapsModel";
import { PlusIcon } from "./NudgeParts";
import { useExitGhost } from "../motion/exitGhost";
import { msg, t, useT } from "../../i18n";

export const GAPS_COPY = {
  title: msg("Gaps this week"),
  intro: msg("Average of the last 7 days, from what you logged."),
  lowThisWeek: msg("Low this week"),
  alsoLow: msg("Also low this week"),
  ideas: msg("Easy ideas"),
  ideasSub: msg("From foods you’ve logged before."),
  logFood: msg("Log food"),
  settings: msg("Nudge settings"),
  nothingLow: msg("Nothing measured is low. Nice."),
  nothingLowSub: msg("Mike looks at the last 7 full days. Today can only help."),
  notEnough: msg("Not enough logged days yet"),
} as const;

export function nudgeSectionLabel(note: NudgeNote, timeZone: string): string {
  return t("In your {time} nudge", { time: formatTime12h(localTimeInZone(note.fireAt, timeZone)) });
}

function GapRowButton({ row, onOpen }: { row: GapRow; onOpen: (id: NutrientId) => void }) {
  const t = useT();
  const width = Math.max(2, Math.min(100, row.pct));
  return (
    <button
      type="button"
      className="nn-gap-row"
      data-tone={row.tone}
      data-testid={`gap-row-${row.id}`}
      aria-label={t("{label}, {pct}% of target, {detail}", { label: t(row.label), pct: row.pct, detail: row.detail })}
      onClick={() => onOpen(row.id)}
    >
      <span className="nn-gap-head">
        <span className="nn-gap-text">
          <span className="nn-gap-name">{t(row.label)}</span>
          <span className="nn-gap-detail">{row.detail}</span>
        </span>
        <span className="nn-gap-pct">{row.pct}%</span>
      </span>
      <span className="nn-bar" aria-hidden="true"><span style={{ width: `${width}%` }} /></span>
    </button>
  );
}

/** 08 · Gaps this week: opened from a nutrient nudge (mike://gaps), Charts or Settings.
 *  Nothing here reaches analytics: the sheet is not a route, and a row opens the
 *  nutrient detail privately (no nutrient id in the URL). */
export function GapsSheet({
  evaluation,
  daily,
  picked,
  note,
  onClose,
  onOpenSettings,
}: {
  evaluation: SevenDayLowNutrientsResult;
  daily: DailyNutrients;
  picked: readonly NutrientId[];
  note: NudgeNote | null;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isDaily = note?.kind === "daily";
  const view = useMemo(() => isDaily
    ? buildDailyGapsView(daily, picked, note)
    : buildGapsView(evaluation, picked, note), [isDaily, daily, evaluation, picked, note, t]);
  const getFood = useMemo(() => getFoodResolver(state.customFoods), [state.customFoods]);
  const ideas = useMemo(
    () => easyIdeasFromHistory({
      diary: state.diary.filter((entry) => !isDeletedFood(entry.foodId, state.customFoods)),
      todayDate: daily.todayDate,
      getFood,
      rows: (view.named.length ? view.named : view.others).slice(0, 3),
    }),
    [state.diary, state.customFoods, daily.todayDate, getFood, view],
  );

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openNutrient = (nutrientId: NutrientId) => {
    onClose();
    dispatch({ type: "openNutrient", nutrientId, privateSource: true });
  };
  const logFood = () => {
    onClose();
    dispatch({ type: "openSearch", meal: mealSlotForNow() });
  };
  const addIdea = (foodId: string, grams: number) => {
    onClose();
    dispatch({ type: "openPortion", target: { foodId, meal: mealSlotForNow(), presetGrams: grams } });
  };

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".nn-sheet" });
  const timeZone = deviceTimeZone() ?? "UTC";
  const enough = isDaily || evaluation.enoughLoggedDays;
  const nothing = enough && view.named.length === 0 && view.others.length === 0;

  return (
    <div ref={exitRef} className="v7 nn nn-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="nn-sheet nn-gaps" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="gaps-sheet">
        <div className="nn-grab" aria-hidden="true" />
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="nn-title">{isDaily ? t("Today’s targets") : t(GAPS_COPY.title)}</h2>
        <p className="nn-sub">{isDaily ? t("Amounts left based on the meals logged today.") : t(GAPS_COPY.intro)}</p>

        {view.named.length > 0 && note ? (
          <>
            <p className="nn-label">{nudgeSectionLabel(note, timeZone)}</p>
            <div className="nn-gap-card" data-named="true" data-testid="gaps-named">
              {view.named.map((row) => <GapRowButton key={row.id} row={row} onOpen={openNutrient} />)}
            </div>
          </>
        ) : null}

        {view.others.length > 0 ? (
          <>
            <p className="nn-label" style={view.named.length ? { marginTop: 26 } : undefined}>
              {isDaily ? t("Still open today") : view.named.length ? t(GAPS_COPY.alsoLow) : t(GAPS_COPY.lowThisWeek)}
            </p>
            <div className="nn-gap-card" data-testid="gaps-others">
              {view.others.map((row) => <GapRowButton key={row.id} row={row} onOpen={openNutrient} />)}
            </div>
          </>
        ) : null}

        {!enough ? (
          <div className="nn-gap-card nn-gap-empty" data-testid="gaps-not-enough">
            <p className="nn-row-title">{t(GAPS_COPY.notEnough)}</p>
            <p className="nn-sub">
              {t("Log food in 2 or more meals on 4 of the last 7 days. You have {count} of 4 so far.", { count: evaluation.loggedDays })}
            </p>
          </div>
        ) : nothing ? (
          <div className="nn-gap-card nn-gap-empty" data-testid="gaps-nothing-low">
            <p className="nn-row-title">{isDaily ? t("No gaps to show right now") : t(GAPS_COPY.nothingLow)}</p>
            <p className="nn-sub">{isDaily ? t("Only nutrients with data for every logged food are included.") : t(GAPS_COPY.nothingLowSub)}</p>
          </div>
        ) : null}

        {ideas.length > 0 ? (
          <section className="nn-section" aria-label={t(GAPS_COPY.ideas)}>
            <p className="nn-label">{t(GAPS_COPY.ideas)}</p>
            <p className="nn-sub">{t(GAPS_COPY.ideasSub)}</p>
            <div className="nn-gap-card">
              {ideas.map((idea) => (
                <div key={idea.foodId} className="nn-idea" data-testid="gaps-idea">
                  <FoodRowIcon name={idea.name} id={idea.foodId} size={40} />
                  <span className="nn-idea-text">
                    <span className="nn-idea-name">{idea.name}</span>
                    <span className="nn-idea-sub">{idea.goodFor}</span>
                  </span>
                  <button type="button" className="nn-add" aria-label={t("Log {name}", { name: idea.name })} onClick={() => addIdea(idea.foodId, idea.grams)}>
                    <PlusIcon />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <div className="nn-gaps-actions">
          <button type="button" className="nn-primary" data-testid="gaps-log-food" onClick={logFood}>{t(GAPS_COPY.logFood)}</button>
          <button type="button" className="nn-text-btn" data-testid="gaps-settings" onClick={onOpenSettings}>{t(GAPS_COPY.settings)}</button>
        </div>
      </div>
    </div>
  );
}
