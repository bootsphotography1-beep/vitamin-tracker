import { NUTRIENTS } from "../../data/nutrients";
import { headsUpLine } from "./copy";
import type { BubbleData } from "./useMascotController";
import type { NutrientId } from "../../data/nutrients";

/** A short neutral pill in the fixed message lane above the tab pill. It never sits on Today's content. */
export function Bubble({ data, openNutrient }: { data: BubbleData; openNutrient: (id: NutrientId) => void }) {
  const nutrient = NUTRIENTS.find((n) => n.id === data.nutrient);
  return (
    <div className="mk-message mk-bubble">
      <div role="status">
        {nutrient ? headsUpLine(nutrient.label) : data.text}
      </div>
      {nutrient && <button type="button" data-haptic="off" aria-label={`See details for ${nutrient.label}`}
        onClick={() => openNutrient(nutrient.id)} className="mk-message-link" />}
    </div>
  );
}
