import { NUTRIENTS } from "../../data/nutrients";
import { headsUpLine } from "./copy";
import type { BubbleData } from "./useMascotController";
import type { NutrientId } from "../../data/nutrients";
import { useT } from "../../i18n";

/** A short neutral pill in the fixed message lane above the tab pill. It never sits on Today's content. */
export function Bubble({ data, openNutrient }: { data: BubbleData; openNutrient: (id: NutrientId) => void }) {
  const t = useT();
  const nutrient = NUTRIENTS.find((n) => n.id === data.nutrient);
  return (
    <div className="mk-message mk-bubble">
      <div role="status">
        {nutrient ? headsUpLine(t(nutrient.label)) : data.text}
      </div>
      {nutrient && <button type="button" data-haptic="off" aria-label={t("See details for {name}", { name: t(nutrient.label) })}
        onClick={() => openNutrient(nutrient.id)} className="mk-message-link" />}
    </div>
  );
}
