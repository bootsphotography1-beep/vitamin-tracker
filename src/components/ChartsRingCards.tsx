import { Icon } from "./ui/Icon";
import { MicronutrientRing } from "./DiaryNutrientPreview";
import {
  RING_BAND,
  RING_CENTER_X,
  RING_CENTER_Y,
  RING_RADIUS,
  RING_VIEW_HEIGHT,
  RING_VIEW_WIDTH,
  SECTOR_GAP,
  ringSectors,
} from "./macroRingLayout";
import { MACRO_IDS, macroSlug, normalizedShares, type MacroId, type MacroSplitModel } from "./macroTotalsModel";
import type { MicronutrientScore } from "./diaryNutrientPreviewModel";
import "../styles/phone-trends.css";
import "../styles/charts-macro-legend.css";

/** The two "today" cards of the unified Charts page (owner request 2026-12-07:
 *  "get rid of the overview and make it all into one page that is just labeled
 *  Charts").
 *
 *  Both are the same glass bento card as the over-time charts (.chart-bento-card
 *  and the --cb-* tokens in phone-trends.css / chart-detail.css), and both draw
 *  the rings the app already owns: the macro ring's sectors come from
 *  macroRingLayout/macroTotalsModel, the micronutrient ring is the Today score
 *  ring (DiaryNutrientPreview's MicronutrientRing over micronutrientRingGeometry),
 *  scaled to the card. No new geometry, colours or fonts. */

const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Each macro's share of calories as a whole percent, for the Macros card legend
 *  and its accessible label. The exact shares are normalized to 100 and rounded
 *  by largest remainder, so the three whole numbers always add up to 100.
 *  null for a macro whose share is unknown (the legend shows an em dash). */
export function macroLegendPercents(model: MacroSplitModel): Record<MacroId, number | null> {
  const out = { protein: null, carbohydrates: null, totalFat: null } as Record<MacroId, number | null>;
  const exact = normalizedShares(model);
  if (!exact) return out;
  const floors = MACRO_IDS.map((id) => Math.floor(exact[id]));
  let remaining = 100 - floors.reduce((sum, n) => sum + n, 0);
  const byRemainder = MACRO_IDS
    .map((id, i) => ({ id, i, fraction: exact[id] - floors[i] }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  const whole = [...floors];
  for (const { i } of byRemainder) {
    if (remaining <= 0) break;
    whole[i] += 1;
    remaining -= 1;
  }
  MACRO_IDS.forEach((id, i) => {
    const row = model.rows.find((r) => r.id === id);
    out[id] = row?.sharePercent != null ? whole[i] : null;
  });
  return out;
}

const LEGEND_CLASS: Record<MacroId, string> = {
  protein: "is-protein",
  carbohydrates: "is-carbohydrates",
  totalFat: "is-total-fat",
};

/** The three macros with their donut colour dot and whole-number share. */
function MacroLegend({ model }: { model: MacroSplitModel }) {
  const percents = macroLegendPercents(model);
  return (
    <span className="charts-macro-legend">
      {model.rows.map((row) => {
        const pct = percents[row.id];
        return (
          <span key={row.id} className="charts-macro-legend-row" data-macro={macroSlug(row.id)}>
            <span className={`charts-macro-dot ${LEGEND_CLASS[row.id]}`} aria-hidden="true" />
            <span className="charts-macro-name">{row.label}</span>
            <span className="charts-macro-pct">{pct == null ? "—" : `${pct}%`}</span>
          </span>
        );
      })}
    </span>
  );
}

/** One arc per macro, exactly as the Macro split card draws its ring, with the
 *  hairline gap the board uses between sectors. */
function MacroRing({ model }: { model: MacroSplitModel }) {
  const sectors = ringSectors(normalizedShares(model));
  return (
    <svg
      className="charts-ring"
      viewBox={`0 0 ${RING_VIEW_WIDTH} ${RING_VIEW_HEIGHT}`}
      role="img"
      aria-label={ringAria(model)}
    >
      <g transform={`rotate(-90 ${RING_CENTER_X} ${RING_CENTER_Y})`}>
        <circle
          className="charts-ring-track"
          cx={RING_CENTER_X}
          cy={RING_CENTER_Y}
          r={RING_RADIUS}
          strokeWidth={RING_BAND}
        />
        {sectors.map((sector) => (
          <circle
            key={sector.id}
            className={`charts-ring-arc is-${macroSlug(sector.id)}`}
            cx={RING_CENTER_X}
            cy={RING_CENTER_Y}
            r={RING_RADIUS}
            strokeWidth={RING_BAND}
            strokeDasharray={`${Math.max(sector.length - SECTOR_GAP, 0)} ${CIRCUMFERENCE}`}
            strokeDashoffset={-sector.offset}
          />
        ))}
      </g>
    </svg>
  );
}

function ringAria(model: MacroSplitModel): string {
  const percents = macroLegendPercents(model);
  const parts = model.rows
    .filter((row) => percents[row.id] != null)
    .map((row) => `${row.label} ${percents[row.id]}%`);
  if (parts.length === 0) return "Share of macro calories: nothing logged yet";
  return `Share of macro calories: ${parts.join(", ")}`;
}

interface RingCardProps {
  /** The button that opened the detail page; focus returns to it on pop. */
  onOpen: (card: HTMLButtonElement) => void;
}

export function MacrosRingCard({ split, hasEntries, onOpen }: RingCardProps & {
  split: MacroSplitModel;
  hasEntries: boolean;
}) {
  const hasData = hasEntries && split.energyLogged != null;
  const caption = hasData ? `${split.energyLoggedText} kcal` : "Log food to see macros";
  return (
    <button
      type="button"
      className="chart-bento-card charts-ring-card"
      data-testid="charts-card-macros"
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="chart-bento-kick">
        <span className="chart-bento-title">Macros</span>
        <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
      </span>
      <span className="charts-ring-art">
        <MacroRing model={split} />
      </span>
      <MacroLegend model={split} />
      <span className="chart-bento-foot">
        <span className="chart-bento-foot-target">{caption}</span>
      </span>
      <span className="sr-only">{srSummary(split, hasData)} Opens your macros for today.</span>
    </button>
  );
}

function srSummary(split: MacroSplitModel, hasData: boolean): string {
  if (!hasData) return "No macros logged today.";
  const percents = macroLegendPercents(split);
  const parts = split.rows
    .filter((row) => percents[row.id] != null)
    .map((row) => `${row.label} ${percents[row.id]}%`);
  return `Today: ${split.energyLoggedText} kcal${parts.length ? `, ${parts.join(", ")}` : ""}.`;
}

export function MicrosRingCard({ score, hasEntries, onOpen }: RingCardProps & {
  score: MicronutrientScore;
  hasEntries: boolean;
}) {
  const caption = hasEntries ? `${score.covered} of ${score.total} covered` : "Log food to see vitamins";
  return (
    <button
      type="button"
      className="chart-bento-card charts-ring-card"
      data-testid="charts-card-micros"
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="chart-bento-kick">
        <span className="chart-bento-title">Micros</span>
        <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
      </span>
      <span className="charts-ring-art">
        <MicronutrientRing segments={score.segments} />
      </span>
      <span className="chart-bento-foot">
        <span className="chart-bento-foot-target">{caption}</span>
      </span>
      <span className="sr-only">
        {hasEntries
          ? `Vitamins and minerals today: ${score.covered} of ${score.total} covered.`
          : "No vitamins or minerals logged today."}
        {" "}Opens your vitamins and minerals for today.
      </span>
    </button>
  );
}
