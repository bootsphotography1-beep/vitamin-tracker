import { useState } from "react";
import { formatNumber, msg, t, useT } from "../i18n";
import { RingDial, RingFoot, RingRows, ringPercentText, type RingMeterPart } from "./RingMeter";
import { TrendTile, TrendTileLink } from "./trends/TrendTile";
import { MACRO_IDS, macroSlug, normalizedShares, type MacroId, type MacroSplitModel } from "./macroTotalsModel";
import type { MicronutrientScore } from "./diaryNutrientPreviewModel";
import "../styles/phone-trends.css";

/* The Macros and Micros squares of Trends: the 48-tick ring with its number in the middle, and the card
 * each one grows into with the ring large, the breakdown rows and the way to the full page. */

/** Each macro's share of calories as a whole percent, for the Macros square's
 *  accessible label. The exact shares are normalized to 100 and rounded
 *  by largest remainder, so the three whole numbers always add up to 100.
 *  null for a macro whose share is unknown. */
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

function macroSummary(split: MacroSplitModel): string {
  const percents = macroLegendPercents(split);
  const parts = split.rows
    .filter((row) => percents[row.id] != null)
    .map((row) => t("{label} {percent}%", { label: t(row.label), percent: percents[row.id] }));
  return t("Today: {energy} kcal{parts}.", { energy: split.energyLoggedText, parts: parts.length ? `, ${parts.join(", ")}` : "" });
}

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

/** The open card: the ring large, what it says, the rows that light it up, and the link to the full page. */
function RingDetail({ testId, parts, limit, center, caption, footLabel, footValue, detailsLabel, onOpenDetails }: {
  testId: string;
  parts: RingMeterPart[];
  limit: number;
  center: string;
  /** The line under the ring while no part is picked. */
  caption: string;
  footLabel?: string;
  footValue?: string;
  detailsLabel: string;
  onOpenDetails: (from: HTMLButtonElement) => void;
}) {
  const [picked, setPicked] = useState(-1);
  const chosen = parts[picked];
  return (
    <div className="tt-stack rm-detail" data-picked={chosen ? "true" : undefined}>
      <div className="rm-hero">
        <RingDial parts={parts} limit={limit} picked={picked} center={chosen ? ringPercentText(chosen.amount, limit) : center} />
        <p key={picked} className="rm-words" aria-live="polite">
          {chosen ? <><b>{chosen.label}</b> · {chosen.caption}</> : caption}
        </p>
      </div>
      <RingRows parts={parts} picked={picked} onPick={setPicked} testId={testId} />
      <RingFoot label={footLabel} value={footValue} />
      <TrendTileLink testId={`${testId}-details`} onClick={onOpenDetails}>{detailsLabel}</TrendTileLink>
    </div>
  );
}

interface RingTileProps {
  /** Opens the full page; the button that asked gets focus back when it closes. */
  onOpen: (from: HTMLButtonElement) => void;
  /** The square was tapped open. */
  onExpand?: () => void;
  /** Three squares across: the line under the ring says less. */
  compact?: boolean;
}

export function MacrosMeter({ split, hasEntries, onOpen, onExpand, compact }: RingTileProps & { split: MacroSplitModel; hasEntries: boolean }) {
  const t = useT();
  const hasData = hasEntries && split.energyLogged != null;
  const parts = macroMeterParts(split);
  const total = parts.reduce((sum, p) => sum + p.amount, 0);
  const target = split.energySuggested;
  const hasTarget = target != null && target > 0;
  const limit = hasTarget ? target : Math.max(total, 1);
  const left = target != null && split.energyLogged != null ? Math.round(target - split.energyLogged) : null;
  /* No calorie target: the ring shows the macro split, so the centre reads kcal, not a fake 100%. */
  const center = !hasData ? "—" : hasTarget ? ringPercentText(total, limit) : split.energyLoggedText;
  const logged = hasTarget
    ? t("{logged} of {suggested}", { logged: split.energyLoggedText, suggested: split.energySuggestedText })
    : t("{logged} kcal logged", { logged: split.energyLoggedText });
  const line = !hasData ? t("Nothing logged yet")
    : !hasTarget ? t("kcal logged") : compact ? t("{energy} kcal", { energy: split.energyLoggedText }) : logged;
  const label = !hasData ? `${t("Macros")}. ${t("Log food to see macros")}`
    : `${t("Macros")}. ${hasTarget ? `${center}. ${logged}. ` : ""}${macroSummary(split)}`;
  return (
    <TrendTile
      id="macros"
      testId="charts-card-macros"
      title={t("Macros")}
      label={label}
      onOpen={onExpand}
      expanded={() => (
        <RingDetail
          testId="charts-card-macros"
          parts={parts}
          limit={limit}
          center={center}
          caption={hasData ? logged : t("Nothing logged yet")}
          footLabel={left == null ? undefined : left >= 0 ? t("Left today") : t("Over today")}
          footValue={left == null ? undefined : t("{value} kcal", { value: formatNumber(Math.abs(left)) })}
          detailsLabel={t("See macros over time")}
          onOpenDetails={onOpen}
        />
      )}
    >
      <RingDial parts={parts} limit={limit} center={center} />
      <span className="tt-note rm-line">{line}</span>
    </TrendTile>
  );
}

export function MicrosMeter({ score, hasEntries, onOpen, onExpand, compact }: RingTileProps & { score: MicronutrientScore; hasEntries: boolean }) {
  const t = useT();
  const left = Math.max(0, score.total - score.covered);
  const parts = microMeterParts(score);
  const limit = Math.max(1, score.total);
  const center = hasEntries ? ringPercentText(score.covered, limit) : "—";
  const covered = t("{covered} of {total} nutrients covered", { covered: score.covered, total: score.total });
  const line = !hasEntries ? t("Nothing logged yet")
    : compact ? t("{covered} of {total}", { covered: score.covered, total: score.total })
      : t("{covered} of {total} covered", { covered: score.covered, total: score.total });
  const label = hasEntries ? `${t("Micros")}. ${center}. ${covered}` : `${t("Micros")}. ${t("Log food to see vitamins")}`;
  return (
    <TrendTile
      id="micros"
      testId="charts-card-micros"
      title={t("Micros")}
      label={label}
      onOpen={onExpand}
      expanded={() => (
        <RingDetail
          testId="charts-card-micros"
          parts={parts}
          limit={limit}
          center={center}
          caption={hasEntries ? covered : t("Nothing logged yet")}
          footLabel={hasEntries ? t("Still to cover") : undefined}
          footValue={hasEntries ? String(left) : undefined}
          detailsLabel={t("See every nutrient")}
          onOpenDetails={onOpen}
        />
      )}
    >
      <RingDial parts={parts} limit={limit} center={center} />
      <span className="tt-note rm-line">{line}</span>
    </TrendTile>
  );
}
