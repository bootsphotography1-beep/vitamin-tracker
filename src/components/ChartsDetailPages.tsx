import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n";
import { NUTRITION_ESTIMATE_NOTICE } from "../lib/nutritionTargets";
import type { NutrientId } from "../data/nutrients";
import type { NutritionProfile } from "../lib/nutrientReference";
import type { NutrientTotal } from "../lib/nutrition";
import type { MergedWeightPoint } from "../lib/bodyMetrics";
import { AppleHealthEnergy } from "./nutrition-setup/AppleHealthEnergy";
import { MacroChart } from "./MacroChart";
import { MacroTotals } from "./MacroTotals";
import type { MacroSplitModel, MacroTargets } from "./macroTotalsModel";
import { NutrientTable } from "./NutrientTable";
import { WeeklySupplementSection } from "./WeeklySupplementSection";
import { WeightLogScreen } from "./WeightLogScreen";
import { TrendChart } from "./charts/TrendChart";
import { Icon } from "./ui/Icon";
import { PushedPage, usePushedPageClose } from "./ui/PushedPage";
import { loadUnitSystem } from "./nutrition-setup/units";
import { weightTrendPoints } from "./ChartsBodyCards";
import "../styles/chart-detail.css";

/** The pushed detail pages of the unified Charts page. Every page uses the
 *  ChartDetailPage chrome (.chart-detail-page header with back chevron and a
 *  centred title in chart-detail.css) inside the shared PushedPage, which owns
 *  the push, the pop, the edge swipe and Escape. */

export interface ChartsDetailShellProps {
  readonly title: string;
  readonly testId: string;
  /** Used only when the page is rendered outside a PushedPage. */
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** The header (back chevron + centred title) and the scrolling body every
 *  Charts detail page shares. */
export function ChartsDetailShell({ title, testId, onClose, children }: ChartsDetailShellProps) {
  const t = useT();
  const pushedClose = usePushedPageClose();
  const close = pushedClose ?? onClose;
  const backRef = useRef<HTMLButtonElement>(null);

  // Move focus into the pushed page; Charts returns it to the card on exit. When nothing had focus the page opened by a touch or
  // from a home-screen widget, and a browser without a touch to go by would draw the keyboard's focus ring around Back.
  useEffect(() => {
    const fromCard = document.activeElement !== document.body;
    backRef.current?.focus({ preventScroll: true, ...(fromCard ? {} : { focusVisible: false }) } as FocusOptions);
  }, []);

  return (
    <div className="chart-detail-page" data-testid={testId} data-title={title} role="dialog" aria-modal="true" aria-label={t(title)}>
      <header className="chart-detail-head">
        <button ref={backRef} type="button" className="chart-detail-back" aria-label={t("Back")} onClick={() => close()}>
          <Icon name="back" size={20} />
        </button>
        <h2 className="chart-detail-title">{t(title)}</h2>
      </header>
      <div className="chart-detail-body">{children}</div>
    </div>
  );
}

/** The Macros detail page: what the old Summary tab showed. */
export function MacrosDetailPage({ date, totals, split, targets, onClose }: {
  readonly date: string;
  readonly totals: Record<NutrientId, NutrientTotal>;
  readonly split: MacroSplitModel;
  readonly targets: MacroTargets | null;
  readonly onClose: () => void;
}) {
  const t = useT();
  return (
    <ChartsDetailShell title={t("Macros")} testId="macros-detail-page" onClose={onClose}>
      <MacroTotals totals={totals} variant="headline" suggested={targets} />
      <AppleHealthEnergy date={date} />
      <MacroChart model={split} />
      {targets && !targets.manual ? <p className="mike-note">{t(NUTRITION_ESTIMATE_NOTICE)}</p> : null}
    </ChartsDetailShell>
  );
}

/** The Micros detail page: the nutrient rings and the 7-day vitamin check, plus
 *  the nutrient drill-down pushed over it. The targets follow the age and sex in
 *  the person's profile. */
export function MicrosDetailPage({
  summary,
  profile,
  totals,
  hasEntries,
  onOpenNutrient,
  nutrientOpen,
  nutrientPane,
  onCloseNutrient,
  onClose,
}: {
  /** Above the nutrient rings. */
  readonly summary?: ReactNode;
  readonly profile: NutritionProfile;
  readonly totals: Record<NutrientId, NutrientTotal>;
  readonly hasEntries: boolean;
  readonly onOpenNutrient: (nutrientId: NutrientId) => void;
  /** A nutrient's own page was opened: it pushes over this page. */
  readonly nutrientOpen: boolean;
  readonly nutrientPane: ReactNode;
  readonly onCloseNutrient: () => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  return (
    <ChartsDetailShell title={t("Micros")} testId="micros-detail-page" onClose={onClose}>
      <div className="mike-stats-stack">
        {summary}
        {!hasEntries ? (
          <p className="mike-note">{t("Add food to see your vitamins and minerals.")}</p>
        ) : null}

        <NutrientTable totals={totals} profile={profile} onOpen={onOpenNutrient} />

        {/* Moved here from the old Trends bottom, unchanged. */}
        <WeeklySupplementSection />
      </div>

      {/* The nutrient drill-down: its own pushed page, so the list (and its
       * scroll) stays underneath while the detail is open. */}
      <PushedPage open={nutrientOpen} onClose={onCloseNutrient}>
        {nutrientPane ? (
          <div className="chart-detail-page charts-nutrient-page" data-testid="nutrient-detail-page" role="dialog" aria-modal="true">
            <div className="chart-detail-body charts-nutrient-body">{nutrientPane}</div>
          </div>
        ) : null}
      </PushedPage>
    </ChartsDetailShell>
  );
}

/** The Weight detail page: the merged trend plus the Log weight action. */
export function WeightDetailPage({ series, onClose }: {
  readonly series: readonly MergedWeightPoint[];
  readonly onClose: () => void;
}) {
  const t = useT();
  const [logOpen, setLogOpen] = useState(false);
  const units = loadUnitSystem();
  const unitLabel = units === "imperial" ? "lb" : "kg";
  const points = weightTrendPoints(series, units);

  return (
    <ChartsDetailShell title={t("Weight")} testId="weight-detail-page" onClose={onClose}>
      <div className="chart-detail-card weight-detail-chart">
        <TrendChart
          dither
          label={t("Weight")}
          unit={unitLabel}
          points={points}
          smoothing="ema"
          decimals={1}
          showInsights={false}
          headingLevel={3}
        />
      </div>
      <button type="button" className="chart-detail-action" onClick={() => setLogOpen(true)}>
        {t("Log weight")}
      </button>

      <PushedPage open={logOpen} onClose={() => setLogOpen(false)}>
        {logOpen ? (
          <WeightLogScreen
            series={series}
            onClose={() => setLogOpen(false)}
            onSaved={() => undefined}
          />
        ) : null}
      </PushedPage>
    </ChartsDetailShell>
  );
}
