import { loggedAmountOf, formatRowAmount } from "../lib/loggedAmount";
import { useEffect, useMemo, useState } from "react";
import { formatDate, isEnglish, lowerInSentence, useT } from "../i18n";
import { displayMealName } from "../lib/mealDisplay";
import { relativeLabel } from "../lib/dates";
import { useFoodResolver } from "../lib/foods";
import { formatNumber } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useDismissOverlays } from "../lib/dismissOverlays";
import { computeTotals, scaleFood } from "../lib/nutrition";
import { allMeals, type MealId } from "../lib/diaryMeals";
import { useDiaryMeals } from "../state/useDiaryMeals";
import type { DiaryEntry } from "../lib/storage";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { Icon } from "./ui/Icon";
import { WhenControl } from "./v7/WhenControl";
import { whenTimestamp, type LogWhen } from "../lib/logWhen";
import { useExitGhost } from "./motion/exitGhost";
import { isAgentSnapshot } from "../lib/agentSource";
import { isSupplementEntry } from "../lib/supplements/foods";

export interface CopyMealSheetProps {
  open: boolean;
  targetDate: string;
  targetMeal: MealId;
  onClose: () => void;
  /** Leave Log Supplement rows out of the sources (the phone shows them apart from Snacks). Off by default. */
  excludeSupplements?: boolean;
}

interface MealBatchGroup {
  key: string;
  date: string;
  meal: MealId;
  entries: DiaryEntry[];
  totalKcal: number | null;
}

function formatDayGroupHeader(dateKey: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!parts) return dateKey;
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  const options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
  return isEnglish() ? date.toLocaleDateString(undefined, options) : formatDate(date, options);
}

/** How many logged days the sheet offers. */
const RECENT_DAY_LIMIT = 14;

/** Bottom sheet for copying logged meals from any prior day (same meal or any meal)
 *  with per-item checkboxes into the selected day and meal slot. */
export function CopyMealSheet({ open, targetDate: openedDate, targetMeal: openedMeal, onClose, excludeSupplements = false }: CopyMealSheetProps) {
  const t = useT();

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-add-sheet" });
  const { state, dispatch } = useAppState();
  // Where and when the copies are logged: the meal and day the sheet opened for, "now" for the time.
  const [when, setWhen] = useState<LogWhen>({ meal: openedMeal, date: openedDate, time: "" });
  const targetDate = when.date;
  const targetMeal = when.meal;
  useEffect(() => {
    if (open) setWhen({ meal: openedMeal, date: openedDate, time: "" });
  }, [open, openedMeal, openedDate]);
  const getFood = useFoodResolver(state.customFoods);
  const { config } = useDiaryMeals();
  const [filterMode, setFilterMode] = useState<"same" | "all">("same");
  // null = the default pick: just the most recent meal in the list. Copying
  // every past breakfast at once is never what someone means.
  const [pickedIds, setPickedIds] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (!open) return;
    setFilterMode("same");
    setPickedIds(null);
  }, [open, targetDate, targetMeal]);

  useEffect(() => {
    setPickedIds(null);
  }, [filterMode]);

  useDismissOverlays(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const groupsByDay = useMemo(() => {
    const bucket = new Map<string, MealBatchGroup>();
    for (const entry of state.diary) {
      if (entry.date === targetDate && entry.meal === targetMeal) continue;
      if (filterMode === "same" && entry.meal !== targetMeal) continue;
      if (isAgentSnapshot(entry.foodId)) continue;
      if (excludeSupplements && isSupplementEntry(entry)) continue;
      const key = `${entry.date}|${entry.meal}`;
      const existing = bucket.get(key);
      if (existing) {
        existing.entries.push(entry);
      } else {
        bucket.set(key, { key, date: entry.date, meal: entry.meal, entries: [entry], totalKcal: null });
      }
    }

    const groups = [...bucket.values()].map((g) => ({
      ...g,
      totalKcal: computeTotals(g.entries, getFood).totals.energy.sum,
    }));

    groups.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      // Sources follow the person's order: visible meals, then archived ones with entries (a hidden meal can still be a
      // source), then meals this device does not know. The TARGET meal is picked in the When control (visible meals only).
      const order = (id: MealId) => {
        const index = allMeals(config).findIndex((m) => m.id === id);
        return index < 0 ? Number.MAX_SAFE_INTEGER : index;
      };
      return order(a.meal) - order(b.meal);
    });

    const days: Array<{ date: string; label: string; meals: MealBatchGroup[] }> = [];
    for (const g of groups) {
      const last = days[days.length - 1];
      if (last && last.date === g.date) {
        last.meals.push(g);
      } else {
        days.push({ date: g.date, label: formatDayGroupHeader(g.date), meals: [g] });
      }
    }
    // Recent days only: the sheet is for "the same as the other day", not an archive.
    return days.slice(0, RECENT_DAY_LIMIT);
  }, [state.diary, targetDate, targetMeal, filterMode, getFood, config, excludeSupplements, t]);

  const visibleEntries = useMemo(
    () => groupsByDay.flatMap((d) => d.meals.flatMap((m) => m.entries)),
    [groupsByDay],
  );

  const defaultIds = useMemo(
    () => new Set(groupsByDay[0]?.meals[0]?.entries.map((e) => e.id) ?? []),
    [groupsByDay],
  );
  const activeIds = pickedIds ?? defaultIds;

  const selectedEntries = useMemo(
    () => visibleEntries.filter((e) => activeIds.has(e.id)),
    [visibleEntries, activeIds],
  );

  if (!open) return null;

  const toggleItem = (id: string) => {
    haptic("selection");
    setPickedIds((prev) => {
      const next = new Set(prev ?? defaultIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopy = () => {
    if (selectedEntries.length === 0) return;
    haptic("light");
    const now = whenTimestamp(when.date, when.time);
    const copied: DiaryEntry[] = selectedEntries.map((src, idx) => ({
      id: `entry-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      date: targetDate,
      foodId: src.foodId,
      grams: src.grams,
      ...loggedAmountOf(src),
      name: src.name,
      qualifier: src.qualifier,
      meal: targetMeal,
      addedAt: now + idx,
    }));
    dispatch({
      type: "saveEntries",
      entries: copied,
      land: true,
    });
    onClose();
  };

  const destDateLabel = relativeLabel(targetDate) || targetDate;
  const count = selectedEntries.length;

  return (
    <div
      ref={exitRef}
      className="mike-add-sheet-backdrop is-open"
      role="presentation"
      data-testid="copy-meal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="mike-add-sheet mike-copy-meal-sheet is-entering"
        role="dialog"
        aria-modal="true"
        aria-label={t("Copy items to {meal}", { meal: displayMealName(labelMeal(targetMeal)) })}
        data-testid="copy-meal-sheet"
      >
        <div className="mike-add-sheet-grab-bar" aria-hidden="true" />
        <div className="mike-sheet-head">
          <h2 className="mike-sheet-title">{t("Copy to {meal}", { meal: displayMealName(labelMeal(targetMeal)) })}</h2>
          <button type="button" className="mike-close-btn" aria-label={t("Close")} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>

        <div className="mike-copy-when">
          <WhenControl testId="copy-meal-when" value={when} onChange={(next) => setWhen((current) => ({ ...current, ...next }))} />
        </div>

        <div className="mike-segmented" role="tablist" aria-label={t("Filter meals")}>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "same"}
            className={`mike-segmented-btn${filterMode === "same" ? " is-active" : ""}`}
            data-testid="copy-meal-filter-same"
            onClick={() => setFilterMode("same")}
          >
            {t("Same meal")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "all"}
            className={`mike-segmented-btn${filterMode === "all" ? " is-active" : ""}`}
            data-testid="copy-meal-filter-all"
            onClick={() => setFilterMode("all")}
          >
            {t("All meals")}
          </button>
        </div>

        <div className="mike-add-sheet-scroll mike-copy-meal-scroll">
          {groupsByDay.length === 0 ? (
            <p className="mike-sheet-empty">
              {filterMode === "same"
                ? t("No previous {meal} logs yet. Switch to All meals to copy from another meal.", { meal: lowerInSentence(displayMealName(labelMeal(targetMeal))) })
                : t("No other meals logged yet.")}
            </p>
          ) : (
            groupsByDay.map((day) => (
              <div key={day.date} className="mike-copy-day-group">
                <p className="mike-copy-day-label">{day.label}</p>
                {day.meals.map((batch) => (
                  <section key={batch.key} className="mike-copy-meal-card">
                    <div className="mike-copy-meal-card-head">
                      <strong>{displayMealName(labelMeal(batch.meal))}</strong>
                      <span>
                        {batch.totalKcal != null ? `${formatNumber(batch.totalKcal, "kcal")} kcal` : "— kcal"}
                      </span>
                    </div>
                    <div className="mike-copy-meal-items">
                      {batch.entries.map((item) => {
                        const checked = activeIds.has(item.id);
                        const food = getFood(item.foodId);
                        const kcal = food ? scaleFood(food, item.grams).energy : null;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            className={`mike-copy-item-row${checked ? " is-checked" : ""}`}
                            data-testid={`copy-item-${item.id}`}
                            onClick={() => toggleItem(item.id)}
                          >
                            <span className={`mike-checkbox${checked ? " is-checked" : ""}`} aria-hidden="true">
                              {checked ? <Icon name="check" size={16} /> : null}
                            </span>
                            <span className="mike-copy-item-info">
                              <span className="mike-copy-item-name">{item.name}</span>
                              <span className="mike-copy-item-sub">{formatRowAmount(item)}</span>
                            </span>
                            <span className="mike-copy-item-kcal">
                              {kcal != null ? `${formatNumber(kcal, "kcal")} kcal` : "—"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            ))
          )}
        </div>

        <div className="mike-add-sheet-footer">
          <button
            type="button"
            className="mike-button mike-button-full"
            data-testid="copy-meal-confirm"
            disabled={count === 0}
            onClick={handleCopy}
          >
            {t("{count, plural, one {Copy # item to {meal} · {date}} other {Copy # items to {meal} · {date}}}", {
              count,
              meal: displayMealName(labelMeal(targetMeal)),
              date: destDateLabel,
            })}
          </button>
        </div>
      </div>
    </div>
  );
}
