import { formatNumber, msg, t, useT } from "../i18n";
import { Icon } from "./ui/Icon";
import { RingMeter, type RingMeterPart } from "./RingMeter";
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
  const t = useT();
  const percents = macroLegendPercents(model);
  return (
    <span className="charts-macro-legend">
      {model.rows.map((row) => {
        const pct = percents[row.id];
        return (
          <span key={row.id} className="charts-macro-legend-row" data-macro={macroSlug(row.id)}>
            <span className={`charts-macro-dot ${LEGEND_CLASS[row.id]}`} aria-hidden="true" />
            <span className="charts-macro-name">{t(row.label)}</span>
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
    .map((row) => t("{label} {percent}%", { label: t(row.label), percent: percents[row.id] }));
  if (parts.length === 0) return t("Share of macro calories: nothing logged yet");
  return t("Share of macro calories: {parts}", { parts: parts.join(", ") });
}

interface RingCardProps {
  /** The button that opened the detail page; focus returns to it on pop. */
  onOpen: (card: HTMLButtonElement) => void;
}

export function MacrosRingCard({ split, hasEntries, onOpen }: RingCardProps & {
  split: MacroSplitModel;
  hasEntries: boolean;
}) {
  const t = useT();
  const hasData = hasEntries && split.energyLogged != null;
  const caption = hasData ? t("{energy} kcal", { energy: split.energyLoggedText }) : t("Log food to see macros");
  return (
    <button
      type="button"
      className="chart-bento-card charts-ring-card"
      data-testid="charts-card-macros"
      aria-haspopup="dialog"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="chart-bento-kick">
        <span className="chart-bento-title">{t("Macros")}</span>
        <span className="chart-bento-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
      </span>
      <span className="charts-ring-art">
        <MacroRing model={split} />
      </span>
      <MacroLegend model={split} />
      <span className="chart-bento-foot">
        <span className="chart-bento-foot-target">{caption}</span>
      </span>
      <span className="sr-only">{t("{summary} Opens your macros for today.", { summary: srSummary(split, hasData) })}</span>
    </button>
  );
}

function srSummary(split: MacroSplitModel, hasData: boolean): string {
  if (!hasData) return t("No macros logged today.");
  const percents = macroLegendPercents(split);
  const parts = split.rows
    .filter((row) => percents[row.id] != null)
    .map((row) => t("{label} {percent}%", { label: t(row.label), percent: percents[row.id] }));
  return t("Today: {energy} kcal{parts}.", { energy: split.energyLoggedText, parts: parts.length ? `, ${parts.join(", ")}` : "" });
}

/* ---- Pass 1: the macro and micronutrient circles as RingMeters ----
 * Tapping a circle now opens it in place with the ContextMeter motion; the
 * breakdown's last row still pushes the detail page. */

const MACRO_KCAL_PER_GRAM: Record<MacroId, number> = { protein: 4, carbohydrates: 4, totalFat: 9 };
const MACRO_TOKEN: Record<MacroId, string> = {
  protein: "var(--mike-protein)",
  carbohydrates: "var(--mike-carbs)",
  totalFat: "var(--mike-fat)",
};

export function macroMeterParts(split: MacroSplitModel): RingMeterPart[] {
  return split.rows.map((row) => {
    const grams = row.loggedGrams ?? 0;
    const target = row.suggestedGrams;
    return {
      id: macroSlug(row.id),
      label: t(row.label),
      amount: grams * MACRO_KCAL_PER_GRAM[row.id],
      color: MACRO_TOKEN[row.id],
      valueText: target != null && row.loggedGrams != null ? t("{logged} / {suggested}", { logged: row.loggedText, suggested: row.suggestedText }) : row.loggedText,
      fill: target != null && target > 0 ? grams / target : (row.sharePercent ?? 0) / 100,
      caption: row.sharePercent != null ? t("{logged} · {share} of calories", { logged: row.loggedText, share: row.shareText }) : row.loggedText,
    };
  });
}

export function MacrosMeter({ split, hasEntries, onOpen }: RingCardProps & { split: MacroSplitModel; hasEntries: boolean }) {
  const t = useT();
  const hasData = hasEntries && split.energyLogged != null;
  const parts = macroMeterParts(split);
  const total = parts.reduce((sum, p) => sum + p.amount, 0);
  const target = split.energySuggested;
  const limit = target != null && target > 0 ? target : Math.max(total, 1);
  const left = target != null && split.energyLogged != null ? Math.round(target - split.energyLogged) : null;
  return (
    <RingMeter
      testId="charts-card-macros"
      title={t("Macros")}
      parts={parts}
      limit={limit}
      /* No calorie target: the ring shows the macro split, so the centre reads kcal, not a fake 100%. */
      centerText={target != null && target > 0 ? undefined : hasData ? split.energyLoggedText : "—"}
      summary={hasData ? (target ? t("{logged} of {suggested}", { logged: split.energyLoggedText, suggested: split.energySuggestedText }) : t("{logged} kcal", { logged: split.energyLoggedText })) : t("Log food to see macros")}
      caption={hasData ? (target ? t("{logged} of {suggested}", { logged: split.energyLoggedText, suggested: split.energySuggestedText }) : t("{logged} kcal logged", { logged: split.energyLoggedText })) : t("Nothing logged yet")}
      footLabel={left == null ? undefined : left >= 0 ? t("Left today") : t("Over today")}
      footValue={left == null ? undefined : t("{value} kcal", { value: formatNumber(Math.abs(left)) })}
      detailsLabel={t("See macros over time")}
      onOpenDetails={onOpen}
    />
  );
}

const MICRO_FAMILIES = [
  { key: "vitamins", label: msg("Vitamins"), color: "var(--mike-accent)" },
  { key: "minerals", label: msg("Minerals"), color: "color-mix(in srgb, var(--mike-accent) 62%, var(--mike-ink))" },
  { key: "electrolytes", label: msg("Electrolytes"), color: "color-mix(in srgb, var(--mike-accent) 38%, var(--mike-ink-3))" },
] as const;

export function microMeterParts(score: MicronutrientScore): RingMeterPart[] {
  return MICRO_FAMILIES.map(({ key, label, color }) => {
    const { covered, total } = score[key];
    return {
      id: key,
      label: t(label),
      amount: covered,
      color,
      valueText: t("{covered} of {total}", { covered, total }),
      fill: total > 0 ? covered / total : 0,
      caption: t("{covered} of {total} covered", { covered, total }),
    };
  });
}

export function MicrosMeter({ score, hasEntries, onOpen }: RingCardProps & { score: MicronutrientScore; hasEntries: boolean }) {
  const t = useT();
  const left = Math.max(0, score.total - score.covered);
  return (
    <RingMeter
      testId="charts-card-micros"
      title={t("Micros")}
      parts={microMeterParts(score)}
      limit={Math.max(1, score.total)}
      summary={hasEntries ? t("{covered} of {total} covered", { covered: score.covered, total: score.total }) : t("Log food to see vitamins")}
      caption={hasEntries ? t("{covered} of {total} nutrients covered", { covered: score.covered, total: score.total }) : t("Nothing logged yet")}
      footLabel={hasEntries ? t("Still to cover") : undefined}
      footValue={hasEntries ? String(left) : undefined}
      detailsLabel={t("See every nutrient")}
      onOpenDetails={onOpen}
    />
  );
}
