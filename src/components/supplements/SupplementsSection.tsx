/* Today (phone): the day's supplements, a group of their own under the meals. Rows are the same swipe-to-delete
 * food rows as a meal's, so delete and undo behave the same; a tap opens the Log Supplement sheet to edit.
 * The group stays out of the way until something is logged, and opens with the S-curve reveal. */

import { useState } from "react";
import { useT } from "../../i18n";
import { formatLogTime } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import type { DiaryEntry } from "../../lib/storage";
import { supplementDefForFoodId, supplementRowDetail, supplementRowDose } from "../../lib/supplements";
import { openSupplementSheet } from "../../lib/supplements/sheetStore";
import { useAppState } from "../../state/AppStateContext";
import { InlineReveal } from "../motion/InlineReveal";
import { SwipeableFoodRow } from "../SwipeableFoodRow";
import { Icon } from "../ui/Icon";
import "../../styles/log-supplement.css";

export function SupplementsSection({
  entries,
  landed,
  tabHidden = false,
}: {
  /** This day's supplement rows, in log order. */
  entries: readonly DiaryEntry[];
  /** Rows Today is highlighting after a log (the same highlight as a meal row). */
  landed?: ReadonlySet<string>;
  tabHidden?: boolean;
}) {
  return (
    <div className="supp-today">
      <InlineReveal>
        {entries.length > 0 ? <SupplementsGroup entries={entries} landed={landed} tabHidden={tabHidden} /> : null}
      </InlineReveal>
    </div>
  );
}

function SupplementsGroup({ entries, landed, tabHidden }: { entries: readonly DiaryEntry[]; landed?: ReadonlySet<string>; tabHidden: boolean }) {
  const t = useT();
  const { dispatch } = useAppState();
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const label = t("Supplements");
  const open = () => {
    haptic("light");
    openSupplementSheet({ source: "today" });
  };
  return (
    <div className="diary-meals">
      <section className="mike-meal" aria-label={label} data-testid="today-supplements">
        <div className="mike-meal-head">
          <button type="button" className="mike-meal-lead" onClick={open} aria-label={t("Log supplement")}>
            <span className="meal-icon mike-meal-tile" data-slot="extra" aria-hidden="true">
              <Icon name="pill" size={16} />
            </span>
            <span className="mike-meal-name">
              <span className="mike-meal-title-wrap">
                <span className="mike-meal-title">{label}</span>
              </span>
              <span className="mike-meal-sub" data-testid="today-supplements-count">
                {t("{count} logged", { count: entries.length })}
              </span>
            </span>
          </button>
          <button type="button" className="mike-meal-add mike-icon-button" aria-label={t("Log supplement")} data-testid="today-supplements-add" onClick={open}>
            <Icon name="plus" size={16} />
          </button>
        </div>
        <div className="mike-meal-rows">
          {entries.map((entry, i) => {
            const def = supplementDefForFoodId(entry.foodId);
            const dose = supplementRowDose(entry);
            const detail = supplementRowDetail(entry);
            const time = formatLogTime(entry.addedAt);
            return (
              <div key={entry.id} data-entry-id={entry.id} data-landed={landed?.has(entry.id) ? "true" : undefined}>
                <SwipeableFoodRow
                  entryId={entry.id}
                  entryName={entry.name}
                  isOpen={openRowId === entry.id}
                  onOpenChange={(next) => setOpenRowId(next ? entry.id : openRowId === entry.id ? null : openRowId)}
                  onDelete={() => {
                    setOpenRowId((cur) => (cur === entry.id ? null : cur));
                    dispatch({ type: "removeEntry", entryId: entry.id });
                  }}
                  tabHidden={tabHidden}
                  ruleAbove={i > 0}
                >
                  <div className="mike-food-row-wrap">
                    <button
                      type="button"
                      className="mike-food-row"
                      tabIndex={tabHidden ? -1 : undefined}
                      aria-label={time
                        ? t("{name}, {dose}, logged at {time}. Edit", { name: entry.name, dose, time })
                        : t("{name}, {dose}. Edit", { name: entry.name, dose })}
                      data-testid={`supplement-row-${entry.id}`}
                      onClick={() => {
                        haptic("light");
                        openSupplementSheet({ source: "today", entryId: entry.id });
                      }}
                    >
                      <span className="v7 mike-food-thumb supp-tile" data-group={def?.group ?? "other"} aria-hidden="true">
                        <Icon name="pill" size={20} />
                      </span>
                      <span className="mike-food-identity">
                        <span className="mike-food-name-line">
                          <span className="mike-food-name">{entry.name}</span>
                          {time ? <span className="mike-food-time">{time}</span> : null}
                        </span>
                        <span className="mike-food-amount-line supp-today-sub">
                          <span className="mike-food-grams">{dose}</span>
                          <span className="mike-sub-dot" aria-hidden="true">·</span>
                          <span className="mike-food-kcal">{detail}</span>
                        </span>
                        <span className="mike-food-portion-sub supp-today-sub">
                          <span>{dose}</span>
                          <span className="mike-sub-dot" aria-hidden="true">·</span>
                          <span>{detail}</span>
                        </span>
                      </span>
                    </button>
                  </div>
                </SwipeableFoodRow>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
