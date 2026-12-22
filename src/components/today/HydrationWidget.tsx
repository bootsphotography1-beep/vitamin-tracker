/** The Water widget on Today: one-tap logging against a daily goal, in the
 *  person's unit. Amounts are stored in whole millilitres by
 *  src/lib/hydration.ts, so switching between oz and mL never changes what
 *  was logged. The card is a div, not a button: it holds buttons. Edit mode
 *  makes the grid inert, and `disabled` also blocks adding on a future day.
 *
 *  Privacy: water amounts are never sent to analytics. */

import { useEffect, useState, type CSSProperties } from "react";
import {
  addWater,
  fromMl,
  hydrationDay,
  loadHydration,
  quickAmounts,
  removeWater,
  setWaterUnit,
  stepWaterGoal,
  toMl,
  useHydration,
  type WaterEntry,
  type WaterUnit,
} from "../../lib/hydration";
import { formatLogTime } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import type { WidgetSize } from "../../lib/todayWidgets";
import { formatNumber, useT } from "../../i18n";
import { WaterHealthToggle } from "../more/WaterHealthToggle";
import { MotionSheet } from "../motion/MotionSheet";
import { useUndoToastOptional } from "../motion/UndoToast";
import { RollingNumber } from "../RollingNumber";
import { Icon } from "../ui/Icon";
import "./hydrationWidget.css";

/** Unit symbols stay the same in every language. */
function unitLabel(unit: WaterUnit): string {
  return unit === "oz" ? "oz" : "mL";
}

export function HydrationWidget({ size, date, disabled = false }: { size: WidgetSize; date: string; disabled?: boolean }) {
  const t = useT();
  const state = useHydration();
  const day = hydrationDay(state, date);
  const unit = unitLabel(day.unit);
  const [open, setOpen] = useState(false);
  // The fill and the check render at their value on mount and animate only on
  // change, so a card that is already part-full never pops when Today opens.
  const [animated, setAnimated] = useState(false);
  useEffect(() => setAnimated(true), []);
  const undoToast = useUndoToastOptional();

  const amounts = quickAmounts(day.unit);
  const shown = size === "small" ? amounts.slice(1, 2) : amounts;
  const complete = day.complete;

  const add = (amount: number) => {
    if (disabled) return;
    const ml = toMl(amount, day.unit);
    const before = hydrationDay(loadHydration(), date);
    const entry = addWater(ml, date);
    if (!entry) return;
    // One tap, one haptic: success for the one that reaches the goal.
    haptic(!before.complete && hydrationDay(loadHydration(), date).complete ? "success" : "light");
    undoToast?.showUndoToast({
      message: t("{amount} {unit} of water added", { amount: formatNumber(amount), unit }),
      variant: "compact",
      onUndo: () => {
        removeWater(entry.id);
      },
    });
  };

  const remove = (entry: WaterEntry) => {
    haptic("light");
    const removed = removeWater(entry.id);
    if (!removed) return;
    undoToast?.showUndoToast({
      message: t("{amount} {unit} of water removed", { amount: formatNumber(fromMl(removed.ml, day.unit)), unit }),
      variant: "compact",
      onUndo: () => {
        // The same log back, with its own id and time.
        addWater(removed.ml, date, { id: removed.id, at: removed.at });
      },
    });
  };

  return (
    <>
      <div
        className="tw-card tw-water"
        data-size={size}
        data-widget-card="hydration"
        data-testid="widget-card-hydration"
        data-complete={complete ? "true" : "false"}
        data-animated={animated ? "true" : undefined}
        style={{ "--tw-tone": "var(--water)" } as CSSProperties}
      >
        <span className="tw-card-head">
          <span className="tw-card-icon" aria-hidden="true"><Icon name="water" size={16} /></span>
          <span className="tw-card-label">{t("Water")}</span>
          <button
            type="button"
            className="tw-water-settings"
            aria-label={t("Water settings")}
            data-testid="water-settings"
            onClick={() => {
              haptic("light");
              setOpen(true);
            }}
          >
            <Icon name="more" size={16} />
          </button>
        </span>
        <span className="tw-big tw-water-main">
          <span className="tw-water-lead">
            <RollingNumber value={day.total} className="tw-big-num" data-testid="widget-water-total" />
            <span className="tw-water-check" data-complete={complete ? "true" : "false"} data-testid="widget-water-check" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="20" height="20" focusable="false">
                <circle className="tw-water-check-disc" cx="10" cy="10" r="10" />
                <path className="tw-water-check-mark" d="M5.8 10.4 8.6 13.2 14.4 7.2" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
              </svg>
            </span>
          </span>
          <span className="tw-water-goal">
            <span className="tw-water-goal-text" data-testid="water-goal-text" aria-hidden={complete || undefined} data-hidden={complete ? "true" : undefined}>
              {size === "small" ? unit : t("of {goal} {unit}", { goal: formatNumber(day.goal), unit })}
            </span>
            <span className="tw-water-goal-text" data-testid="water-goal-met" aria-hidden={!complete || undefined} data-hidden={complete ? undefined : "true"}>
              {t("Goal met")}
            </span>
          </span>
        </span>
        <span className="tw-water-track" aria-hidden="true">
          <span className="tw-water-fill" data-testid="widget-water-fill" style={{ transform: `translateX(${(day.fill - 1) * 100}%)` }} />
        </span>
        <span className="tw-water-adds">
          {shown.map((amount) => (
            <button
              key={amount}
              type="button"
              className="tw-water-add"
              data-testid={`water-add-${amount}`}
              disabled={disabled}
              aria-label={t("Add {amount} {unit} of water", { amount: formatNumber(amount), unit })}
              onClick={() => add(amount)}
            >
              {t("+ {amount} {unit}", { amount: formatNumber(amount), unit })}
            </button>
          ))}
        </span>
      </div>
      <MotionSheet open={open} onClose={() => setOpen(false)} aria-label={t("Water")} data-testid="widget-water-sheet" className="v7" stagger>
        <div className="tw-sheet-head">
          <h2 className="tw-sheet-title">{t("Water")}</h2>
          <button type="button" className="tw-sheet-close" aria-label={t("Close")} onClick={() => setOpen(false)}><Icon name="close" size={16} /></button>
        </div>
        <div className="tw-water-goal-row">
          <span className="tw-water-goal-label">{t("Daily goal")}</span>
          <span className="tw-water-stepper">
            <button
              type="button"
              className="tw-water-step"
              aria-label={t("Lower goal")}
              data-testid="water-goal-lower"
              onClick={() => {
                haptic("light");
                stepWaterGoal(-1);
              }}
            >
              <Icon name="minus" size={16} />
            </button>
            <span className="tw-water-goal-value" data-testid="water-goal-value">{formatNumber(day.goal)} {unit}</span>
            <button
              type="button"
              className="tw-water-step"
              aria-label={t("Raise goal")}
              data-testid="water-goal-raise"
              onClick={() => {
                haptic("light");
                stepWaterGoal(1);
              }}
            >
              <Icon name="plus" size={16} />
            </button>
          </span>
        </div>
        <div className="tw-water-units" role="group" aria-label={t("Units")}>
          {(["oz", "ml"] as const).map((u) => (
            <button
              key={u}
              type="button"
              className="tw-water-unit"
              data-testid={`water-unit-${u}`}
              aria-pressed={day.unit === u}
              onClick={() => {
                if (day.unit === u) return;
                haptic("selection");
                setWaterUnit(u);
              }}
            >
              {unitLabel(u)}
            </button>
          ))}
        </div>
        <div className="tw-water-health"><WaterHealthToggle testId="water-sheet-health" /></div>
        {day.entries.length === 0 ? (
          <p className="tw-water-empty">{t("No water logged yet")}</p>
        ) : (
          <ul className="tw-water-logs">
            {[...day.entries].reverse().map((entry) => {
              const amount = fromMl(entry.ml, day.unit);
              return (
                <li key={entry.id} className="tw-water-log" data-testid={`water-log-${entry.id}`}>
                  <span className="tw-water-log-time">{formatLogTime(entry.at)}</span>
                  <span className="tw-water-log-amount">{formatNumber(amount)} {unit}</span>
                  <button
                    type="button"
                    className="tw-water-log-remove"
                    data-testid={`water-log-remove-${entry.id}`}
                    aria-label={t("Remove {amount} {unit}", { amount: formatNumber(amount), unit })}
                    onClick={() => remove(entry)}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </MotionSheet>
    </>
  );
}
