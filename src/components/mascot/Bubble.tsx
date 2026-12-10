import { NUTRIENTS } from "../../data/nutrients";
import { headsUpLine } from "./copy";
import { getWorld } from "./mascotWorld";
import type { BubbleData } from "./useMascotController";
import type { NutrientId } from "../../data/nutrients";
import type { Point } from "./mascotPaths";

export function messagePosition(point: Point, width: number, offset: number) {
  const { viewport, insets } = getWorld();
  return {
    left: Math.max(12, Math.min(viewport.w - width - 12, point.x - width / 2)),
    top: Math.max(insets.top + 4, Math.min(viewport.h - insets.bottom - 130, point.y + offset)),
    width,
  };
}

export function Bubble({ data, openNutrient }: { data: BubbleData; openNutrient: (id: NutrientId) => void }) {
  const nutrient = NUTRIENTS.find((n) => n.id === data.nutrient);
  return (
    <div className="mk-message mk-bubble" style={messagePosition(data.point, 222, 8)}>
      <div role="status">
        {nutrient ? headsUpLine(nutrient.label) : data.text}
      </div>
      {nutrient && <button type="button" data-haptic="off" aria-label={`See details for ${nutrient.label}`}
        onClick={() => openNutrient(nutrient.id)} className="mk-message-link" />}
    </div>
  );
}
