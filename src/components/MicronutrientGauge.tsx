import type { CSSProperties } from "react";
import type { MicronutrientSegment } from "./diaryNutrientPreviewModel";
import {
  GAUGE_SIZE,
  GAUGE_STROKE,
  gaugeArcPath,
  gaugeLayout,
} from "./micronutrientGaugeGeometry";

/** The Today score gauge: 270 degrees open at the bottom, one flat arc per group.
 *  Each arc fills by that group's covered count out of its total (the legend's own numbers);
 *  the rest of the arc stays grey. Group colours come from the CSS
 *  variables `--gauge-vitamin`, `--gauge-mineral` and `--gauge-electrolyte`. */
export function MicronutrientGauge({ segments }: { segments: MicronutrientSegment[] }) {
  const groups = segments.map((s) => s.group);
  const arcs = gaugeLayout(groups);
  return (
    <svg className="mike-score-ring mike-gauge" viewBox={`0 0 ${GAUGE_SIZE} ${GAUGE_SIZE}`} aria-hidden="true" focusable="false" data-testid="score-gauge">
      {arcs.map((arc) => {
        // The arc shows the same numbers as the legend: covered nutrients out of the group's total.
        const fill = arc.members.length === 0 ? 0 : arc.members.filter((i) => segments[i]?.state === "covered").length / arc.members.length;
        const length = ((arc.endDeg - arc.startDeg) * Math.PI * ((GAUGE_SIZE - GAUGE_STROKE) / 2)) / 180;
        return (
          <g key={arc.group} data-group={arc.group} data-fill={fill.toFixed(3)}>
            <path className="mike-gauge-rest" d={gaugeArcPath(arc.startDeg, arc.endDeg)} style={{ strokeWidth: GAUGE_STROKE }} />
            <path
              className="mike-gauge-fill"
              d={gaugeArcPath(arc.startDeg, arc.endDeg)}
              style={{
                strokeWidth: GAUGE_STROKE,
                stroke: `var(--gauge-${arc.group})`,
                strokeDasharray: `${(length * fill).toFixed(2)} ${length.toFixed(2)}`,
                opacity: fill > 0 ? 1 : 0,
              } as CSSProperties}
            />
          </g>
        );
      })}
    </svg>
  );
}
