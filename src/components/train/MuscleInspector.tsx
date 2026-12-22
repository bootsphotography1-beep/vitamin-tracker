import type { CSSProperties } from "react";
import { formatNumber, useT } from "../../i18n";
import { muscleName, type MuscleMapData } from "../../lib/train/muscleMap";
import type { MuscleGroup } from "../../lib/train/types";
import { formatFocusSets } from "../../lib/train/muscleFocus";
import { Icon } from "../ui/Icon";

/** Each muscle gets its own credit, including half credit for secondary work.
 * Divide by all credits in this period, independent of the workout on display. */
export function muscleShare(data: MuscleMapData, muscle: MuscleGroup) {
  const sets = data.muscles[muscle]?.sets ?? 0;
  const total = data.ranking.reduce((sum, group) => sum + (data.muscles[group]?.sets ?? 0), 0);
  return { sets, share: total ? sets / total : 0 };
}

export function MuscleInspector({ muscle, week, month, onClose }: {
  muscle: MuscleGroup | null;
  week: MuscleMapData;
  month: MuscleMapData;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <div className="tr-inspector" aria-live="polite" aria-atomic="true">
      {muscle ? (
        <div className="tr-inspector-panel" key={muscle}>
          <div className="tr-inspector-head">
            <strong>{muscleName(muscle)}</strong>
            <span>{t("Share of weighted sets")}</span>
            <button type="button" aria-label={t("Close")} onClick={onClose}><Icon name="close" size={16} /></button>
          </div>
          <div className="tr-inspector-periods">
            {[week, month].map((period) => {
              const { sets, share } = muscleShare(period, muscle);
              return (
                <div className="tr-inspector-period" key={period.scope} style={{ "--share": share } as CSSProperties}>
                  <span>{period.scope === "week" ? t("This week") : t("This month")}</span>
                  <b>{formatNumber(share, { style: "percent", maximumFractionDigits: share < 0.01 ? 1 : 0 })}</b>
                  <small>{formatFocusSets(sets)}</small>
                  <i aria-hidden="true"><i /></i>
                </div>
              );
            })}
          </div>
        </div>
      ) : <span className="tr-inspector-hint">{t("Tap a muscle to compare this week and month.")}</span>}
    </div>
  );
}
