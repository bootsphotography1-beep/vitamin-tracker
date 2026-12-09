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
import {
  EM_DASH,
  MACRO_IDS,
  macroLabel,
  macroSlug,
  normalizedShares,
  type MacroId,
  type MacroSplitModel,
} from "./macroTotalsModel";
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

/** One legend row of the Macros card. */
export interface MacroLegendRow {
  id: MacroId;
  /** The CSS-safe macro name the donut arc and the legend dot share. */
  slug: "protein" | "carbohydrates" | "total-fat";
  label: string;
  /** Whole-number share of macro calories; null = not computable. */
  percent: number | null;
  /** "22%", or an em dash when nothing is logged. */
  text: string;
}

/** The three macro shares as WHOLE percentages that add up to exactly 100.
 *
 *  Shares are the exact 4/4/9 calorie split the donut is drawn from
 *  (normalizedShares), rounded with the largest-remainder method so the
 *  legend never reads 33 + 33 + 33. When the split is not computable every
 *  row keeps an em dash — a guess is never shown. */
export function macroLegendRows(model: MacroSplitModel): MacroLegendRow[] {
  const shares = normalizedShares(model);
  let whole: number[] | null = null;
  if (shares) {
    const exact = MACRO_IDS.map((id) => Math.max(shares[id] ?? 0, 0));
    const total = exact.reduce((sum, value) => sum + value, 0);
    if (Number.isFinite(total) && total > 0) {
      const scaled = exact.map((value) => (value / total) * 100);
      whole = scaled.map((value) => Math.floor(value + 1e-9));
      let left = 100 - whole.reduce((sum, value) => sum + value, 0);
      // Hand the leftover points to the largest fractions, in macro order.
      const order = scaled
        .map((value, index) => ({ index, fraction: value - Math.floor(value + 1e-9) }))
        .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
      for (let step = 0; left > 0 && step < order.length; step += 1, left -= 1) {
        whole[order[step].index] += 1;
      }
    }
  }
  return MACRO_IDS.map((id, index) => {
    const percent = whole ? whole[index] : null;
    return {
      id,
      slug: macroSlug(id),
      label: model.rows.find((row) => row.id === id)?.label ?? macroLabel(id),
      percent,
      text: percent == null ? EM_DASH : `${percent}%`,
    };
  });
}

/** The percentages beside the donut, one row per macro, each dot the same
 *  colour as that macro's arc (the --mike-protein/carbs/fat tokens). */
function MacroLegend({ model }: { model: MacroSplitModel }) {
  return (
    <span className="charts-macro-legend" data-testid="charts-macro-legend" aria-hidden="true">
      {macroLegendRows(model).map((row) => (
        <span key={row.id} className="charts-macro-legend-row" data-macro={row.slug}>
          <i className={`charts-macro-legend-dot is-${row.slug}`} />
          <span className="charts-macro-legend-label">{row.label}</span>
          <span className="charts-macro-legend-value">{row.text}</span>
        </span>
      ))}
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
  const parts = macroLegendRows(model).filter((row) => row.percent != null).map((row) => `${row.label} ${row.text}`);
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
      className="chart-bento-card charts-ring-card charts-ring-card--macros"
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
  const parts = macroLegendRows(split)
    .filter((row) => row.percent != null)
    .map((row) => `${row.label} ${row.text}`);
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
