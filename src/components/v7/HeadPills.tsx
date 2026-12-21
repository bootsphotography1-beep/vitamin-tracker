import { useMemo, type ReactNode } from "react";
import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { Num } from "./Num";
import { useAppState } from "../../state/AppStateContext";
import { computeTotals } from "../../lib/nutrition";
import { buildMicronutrientScore } from "../diaryNutrientPreviewModel";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import type { Food } from "../../data/foodTypes";
import { useT } from "../../i18n";

/** The v7 top rows: close and how many micronutrients the day has covered, then (when given) the When
 *  control: the meal and the time this log goes in. */
export function HeadPills({
  date,
  getFood,
  onClose,
  when,
  hideMicros = false,
  title,
}: {
  date: string;
  getFood: (id: string) => Food | undefined;
  onClose: () => void;
  /** The When control. Every log screen passes one, so the meal and the time can be changed before Log Foods. */
  when?: ReactNode;
  /** The v9.1 food detail and Edit entry carry no micronutrient count in the header. */
  hideMicros?: boolean;
  /** A centred title beside the close button ("Edit entry"). */
  title?: string;
}) {
  const t = useT();
  const { state } = useAppState();
  const { profile } = useNutritionProfile();
  // The same score as Today: one source for the micronutrient count on every screen.
  const dayEntries = useMemo(() => state.diary.filter((entry) => entry.date === date), [state.diary, date]);
  const score = useMemo(
    () => buildMicronutrientScore(computeTotals(dayEntries, getFood).totals, profile, dayEntries.length > 0),
    [dayEntries, getFood, profile],
  );
  const reached = score.covered;
  const of = score.total;
  return (
    <>
      <div className="v7-log-head">
        <button type="button" className="v7-pill v7-pill-icon" aria-label={t("Close")} onClick={onClose}>
          <Icon name="close" size={20} />
        </button>
        {title ? <h2 className="v7-portion-title" data-testid="portion-title">{title}</h2> : null}
        {hideMicros ? null : (
          <span className="v7-micros-line" data-testid="ql-micros" aria-label={t("{reached} of {of} micronutrients at their daily value", { reached, of })}>
            <i className="v7-micros-dot" aria-hidden="true" />
            <span aria-hidden="true">{t.rich("<reached>{reached}</reached> of <total>{of}</total> micros", { reached: (s) => <Num>{s}</Num>, total: (s) => <Num>{s}</Num> }, { reached, of })}</span>
          </span>
        )}
      </div>
      {when ? <div className="v7-log-when">{when}</div> : null}
    </>
  );
}
