import { formatRowAmount } from "../lib/loggedAmount";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useT } from "../i18n";
import { useDisclosureState } from "../lib/disclosureState";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";
import { NUTRIENT_MAP } from "../data/nutrients";
import { MICRONUTRIENT_EDUCATION } from "../data/micronutrientEducation";
import type { Food } from "../data/foodTypes";
import { formatShort } from "../lib/dates";
import { getNutrientReference, type NutritionProfile } from "../lib/nutrientReference";
import { scaleFood, type NutrientTotal } from "../lib/nutrition";
import type { DiaryEntry } from "../lib/storage";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { buildReferenceRow, usesDriTable } from "./reference/referenceState";
import { TrendChart, type TrendPoint } from "./charts/TrendChart";
import { Icon } from "./ui/Icon";

interface NutrientDetailProps {
  date: string;
  total: NutrientTotal;
  entries: DiaryEntry[];
  getFood: (id: string) => Food | undefined;
  profile: NutritionProfile;
  trendPoints?: readonly TrendPoint[];
  onBack: () => void;
  onSelectEntry?: (entry: DiaryEntry) => void;
}

/** One detail template, backed by the registry and the selected day's entries. */
export function NutrientDetail({ date, total, entries, getFood, profile, trendPoints = [], onBack, onSelectEntry }: NutrientDetailProps) {
  const t = useT();
  const [sourcesOpen, setSourcesOpen] = useDisclosureState<boolean>("nutrient-sources", false);
  const { id, label, unit } = total;
  const definition = NUTRIENT_MAP[id];
  const education = MICRONUTRIENT_EDUCATION[id];
  const reference = buildReferenceRow(id, total.sum, total.complete, profile);
  const details = getNutrientReference(id, profile);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [id]);

  // Opening a nutrient detail skips today's nudge.
  const noteInsightView = useNutrientNudgesOptional()?.noteInsightView;
  useEffect(() => {
    noteInsightView?.();
  }, [id, noteInsightView]);

  const reported = useMemo(() => entries.flatMap((entry) => {
    const food = getFood(entry.foodId);
    const value = food ? scaleFood(food, entry.grams)[id] : null;
    return value === null ? [] : [{ entry, value }];
  }).sort((a, b) => b.value - a.value), [entries, getFood, id]);

  const coverage = entries.length === 0
    ? t("No foods logged on this day.")
    : reported.length === 0
      ? t("None of the logged foods report a value for this nutrient.")
      : t("{reported} of {total} logged {total, plural, one {food reports} other {foods report}} a value.", { reported: reported.length, total: entries.length });
  const referenceLabel = reference.kind === "DV"
    ? t("Daily Value (DV)")
    : reference.kind
      ? t("Daily target ({kind})", { kind: reference.kind })
      : t("Daily target");

  return (
    <article className="nutrient-detail" data-testid="nutrient-detail" data-nutrient={id}>
      <button type="button" className="mike-row-action nutrient-detail-back" onClick={onBack}><Icon name="chevronLeft" size={16} /> {t("Daily nutrients")}</button>
      <header className="nutrient-detail-title">
        <h1 ref={heading} className="mike-page-title" tabIndex={-1}>{t(label)}</h1>
        <p className="mike-note">{formatShort(date)}</p>
      </header>

      <dl className="nutrient-detail-totals">
        <div><dt>{t("Logged amount")}</dt><dd>{reference.amountText}</dd></div>
        <div><dt>{referenceLabel}</dt><dd>{reference.referenceText}</dd></div>
      </dl>
      <p className="mike-note">{coverage}</p>
      <section className="phone-trend-charts" aria-label={t("{label} history", { label: t(label) })}>
        <TrendChart dither label={t(label)} unit={unit} points={trendPoints} target={reference.reference ?? undefined} smoothing="none" />
      </section>
      {reference.note ? <p className="mike-note">{t(reference.note)}</p> : null}
      {definition.referenceFormNote ? <p className="mike-note">{t(definition.referenceFormNote)}</p> : null}
      {usesDriTable(profile) && details.driCaveat ? <p className="mike-note">{t(details.driCaveat)}</p> : null}

      <hr className="mike-rule" />
      <section>
        <h2>{t("What it does")}</h2>
        <p>{education?.role != null ? t(education.role) : t(definition.definition)}</p>
      </section>
      {education ? (
        <>
          <section>
            <h2>{t("When intake stays low")}</h2>
            <p>{t(education.lowIntake)}</p>
            <p className="mike-note">{t("A food log shows reported intake. It cannot diagnose a deficiency.")}</p>
          </section>
          <section>
            <h2>{t("Food sources")}</h2>
            <p>{t(education.foodSources)}</p>
          </section>
        </>
      ) : null}

      <hr className="mike-rule" />
      <section>
        <h2>{t("Foods that contribute")}</h2>
        {reported.length ? (
          <ul className="nutrient-detail-foods">
            {reported.map(({ entry, value }) => (
              <li key={entry.id}>
                {onSelectEntry ? (
                  <button
                    type="button"
                    className="nutrient-detail-food-btn"
                    onClick={() => onSelectEntry(entry)}
                  >
                    <span className="nutrient-detail-food-name">
                      {entry.name}
                      <small>{formatRowAmount(entry)}</small>
                    </span>
                    <span className="nutrient-detail-food-val">
                      {formatAmountWithUnit(value, unit)}
                      <span className="nutrient-detail-chevron" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
                    </span>
                  </button>
                ) : (
                  <>
                    <span>{entry.name}<small>{formatRowAmount(entry)}</small></span>
                    <span>{formatAmountWithUnit(value, unit)}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="mike-note">{t("No reported food amounts for this day.")}</p>}
      </section>
      {education ? (
        <section>
          <details className="nutrient-sources-details" open={sourcesOpen} onToggle={(event) => {
            if (event.currentTarget.open !== sourcesOpen) setSourcesOpen(event.currentTarget.open);
          }}>
            <summary>{t("Where these numbers come from ({count} sources)", { count: education.sources.length })}</summary>
            <ul className="nutrient-detail-sources">
              {education.sources.map(({ url, label: sourceLabel }) => (
                <li key={url}><a href={url} target="_blank" rel="noreferrer">{sourceLabel}</a></li>
              ))}
            </ul>
          </details>
        </section>
      ) : null}
    </article>
  );
}
