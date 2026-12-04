import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { NutrientMap } from "./NutrientMap";
import { computeWeeklyWeightSummary, formatSleepDuration, type MergedWeightPoint } from "../lib/bodyMetrics";
import { TodaySleepStages } from "./TodaySleepStages";
import { MikeFigure, type MikeFigureExpression } from "./motion/MikeFigure";
import { formatWeight, kgToLb, loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
import {
  applySegmentCoverage,
  type CaloriesLeftModel,
  MICRONUTRIENT_RING_SEGMENTS,
  type MacroColumnModel,
  type MicronutrientScore,
  type MicronutrientSegment,
} from "./diaryNutrientPreviewModel";
import { ScoreRing3D, useScoreRing3D, type ScoreRing3DHandle } from "./ScoreRing3D";
import type { NutrientId } from "../data/nutrients";
import { EM_DASH } from "./macroTotalsModel";
import { TrendChart } from "./charts/TrendChart";
import { Icon } from "./ui/Icon";
import "../styles/score-ring-3d.css";
import "../styles/phone-trends.css";
import "../styles/today-health-and-macro.css";

export { segmentTargetPoint } from "./ScoreRing3D";
import { segmentTopColor } from "./ScoreRing3D";

/** Today v3: the micronutrient hero, calories-left with three macro columns,
 *  the pinned summary, Mike's tip and the body-data tiles. Presentational:
 *  every number arrives already computed from the diary model, and an unknown
 *  amount is always the em dash. */

const RING_SIZE = 174;
const RING_CENTER = RING_SIZE / 2;
const RING_RADIUS = 76;
const SEGMENT_GAP_DEG = 3;

function polar(degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: RING_CENTER + RING_RADIUS * Math.cos(radians),
    y: RING_CENTER + RING_RADIUS * Math.sin(radians),
  };
}

/** The clockwise arc of segment `index` out of `count`, starting at 12 o'clock. */
export function segmentPath(index: number, count: number): string {
  const step = 360 / count;
  const start = -90 + index * step + SEGMENT_GAP_DEG / 2;
  const end = start + step - SEGMENT_GAP_DEG;
  const from = polar(start);
  const to = polar(end);
  return `M${from.x.toFixed(2)} ${from.y.toFixed(2)} A${RING_RADIUS} ${RING_RADIUS} 0 0 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

const hexCss = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;

export function MicronutrientRing({ segments }: { segments: MicronutrientSegment[] }) {
  return (
    <svg className="mike-score-ring" viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true" focusable="false">
      {segments.map((segment, index) => (
        <path
          key={segment.id}
          d={segmentPath(index, MICRONUTRIENT_RING_SEGMENTS)}
          className={`mike-score-seg is-${segment.state}`}
          data-segment={segment.state}
          style={{
            "--seg-index": index,
            "--seg-c-l": hexCss(segmentTopColor(segment.coverage, false)),
            "--seg-c-d": hexCss(segmentTopColor(segment.coverage, true)),
          } as CSSProperties}
        />
      ))}
    </svg>
  );
}

function SubScore({ label, covered, total }: { label: string; covered: number; total: number }) {
  const fill = total > 0 ? covered / total : 0;
  return (
    <div className="mike-score-sub" data-group={label.toLowerCase()}>
      <div className="mike-score-sub-head">
        <span>{label}</span>
        <strong>{covered} / {total}</strong>
      </div>
      <span className="mike-score-sub-track" aria-hidden="true">
        <span className="mike-score-sub-fill" style={{ transform: `scaleX(${fill})` }} />
      </span>
    </div>
  );
}

const MACRO_COLOR: Record<MacroColumnModel["id"], string> = {
  protein: "var(--mike-protein)",
  carbohydrates: "var(--mike-carbs)",
  totalFat: "var(--mike-fat)",
};

export interface DiaryNutrientPreviewProps {
  score: MicronutrientScore;
  deltaText: string;
  calories: CaloriesLeftModel;
  macros: MacroColumnModel[];
  hasEntries: boolean;
  heroRef?: Ref<HTMLElement>;
  /** Ticket 5 integration hooks: the log animation can temporarily drive the
   *  displayed score, segment height/colour and landing glow without rebuilding
   *  the underlying diary model. */
  /** The score shown in the centre while it counts up. `undefined` shows the
   *  model's own score; `null` shows the em dash. */
  displayScoreOverride?: number | null;
  /** Per-nutrient coverage (0..1) that replaces the model's, in 3D and flat. */
  segmentCoverageOverrides?: Partial<Record<NutrientId, number>> | null;
  /** When a nutrient's timestamp changes its 3D segment plays the landing hit:
   *  it rises to its new height and colour in 260 ms with a 1 → 1.25 → 1 glow. */
  segmentPulseTimestamps?: Partial<Record<NutrientId, number>> | null;
  /** The `.mike-score-stage` element; feed its rect to `segmentTargetPoint`. */
  stageRef?: Ref<HTMLDivElement>;
  /** Tap a tile in the expanded nutrient map: open that nutrient's detail. */
  onOpenNutrient?: (id: NutrientId, map: HTMLDivElement) => void;
  /** More pages swiped to sideways on the score card (Mike's tip, sleep & weight). */
  pages?: { id: string; label: string; node: ReactNode }[];
  /** "web" is the score card on desktop and tablet Today: just the hero (no
   *  calories block, no "Low today" row), and closing the map hands focus back
   *  to the ring. Default "phone" is unchanged. */
  variant?: "phone" | "web";
}

/** The hero score and the calories-left block. */
export function DiaryNutrientPreview({
  score, deltaText, calories, macros, hasEntries, heroRef,
  displayScoreOverride, segmentCoverageOverrides, segmentPulseTimestamps, stageRef, onOpenNutrient, pages = [],
  variant = "phone",
}: DiaryNutrientPreviewProps) {
  const web = variant === "web";
  const ring = useScoreRing3D();
  const [mapOpen, setMapOpen] = useState(false);
  const [heroPage, setHeroPage] = useState(0);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const ringRef = useRef<ScoreRing3DHandle | null>(null);
  const stageElRef = useRef<HTMLDivElement | null>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const returnFocus = useRef(false);
  // Web: closing the map (Escape, ✕) hands focus back to the ring once it is focusable again.
  useEffect(() => {
    if (mapOpen || !returnFocus.current) return;
    returnFocus.current = false;
    stageElRef.current?.focus({ preventScroll: true });
  }, [mapOpen]);
  /** The first `count` ring segments leave (3D mesh and flat arc alike) while the
   *  centre text fades out with them; 0 restores the whole ring and its text. */
  const setHiddenSegments = useCallback((count: number) => {
    ringRef.current?.setHiddenSegments(count);
    const stageNode = stageElRef.current;
    if (!stageNode) return;
    const paths = stageNode.querySelectorAll<SVGPathElement>(".mike-score-seg");
    // `visibility`, not `opacity`: the segments' own entry animation owns their opacity.
    paths.forEach((path, index) => { path.style.visibility = index < count ? "hidden" : ""; });
    const centre = stageNode.querySelector<HTMLElement>(".mike-score-center");
    if (centre) centre.style.opacity = count > 0 && paths.length > 0 ? String(Math.max(0, 1 - count / paths.length)) : "";
  }, []);
  const setStage = useCallback((el: HTMLDivElement | null) => {
    stageElRef.current = el;
    setStageEl(el);
    if (typeof stageRef === "function") stageRef(el);
    else if (stageRef && typeof stageRef === "object") (stageRef as { current: HTMLDivElement | null }).current = el;
  }, [stageRef]);
  const resolvedSegments = useMemo(() => {
    if (!segmentCoverageOverrides) return score.segments;
    return score.segments.map((segment) => {
      const override = segmentCoverageOverrides[segment.id];
      if (typeof override !== "number" || !Number.isFinite(override)) return segment;
      return applySegmentCoverage(segment, override);
    });
  }, [score.segments, segmentCoverageOverrides]);

  const shownScore = displayScoreOverride !== undefined ? displayScoreOverride : score.score;
  const scoreText = shownScore == null || !Number.isFinite(shownScore) ? EM_DASH : String(Math.round(shownScore));
  const covered = segmentCoverageOverrides
    ? resolvedSegments.filter((segment) => segment.coverage >= 1).length
    : score.covered;
  const coverLabel = scoreText === EM_DASH
    ? "Micronutrient score — of 100. Log food to see your score."
    : `Micronutrient score ${scoreText} of 100, ${covered} of ${score.total} nutrients covered`;

  return (
    <>
      <section className={`mike-today-section mike-today-hero${web ? " is-web" : ""}`} data-tour="score-ring" ref={heroRef} aria-labelledby="mike-today-score-title" data-testid="diary-nutrient-preview">
        <div
          className="mike-hero-carousel"
          data-page-swipe-ignore
          data-testid="score-carousel"
          aria-roledescription="carousel"
          onScroll={(event) => {
            const el = event.currentTarget;
            const next = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
            if (next !== heroPage) setHeroPage(next);
          }}
        >
        <div className="mike-hero-page" aria-label="Score" data-testid="score-page-ring">
        <div className="mike-today-row">
          <h2 id="mike-today-score-title" className="mike-today-section-title">Micronutrient score</h2>
          {deltaText === EM_DASH ? null : (
            <span className="mike-today-delta" data-testid="score-delta">{deltaText}</span>
          )}
        </div>
        {/* The flat SVG ring is always in the DOM: it is the fallback (Reduce Motion,
         *  no WebGL, a lost context) and the placeholder while three loads. The
         *  centre text is DOM over the canvas, so VoiceOver reads one label. */}
        <div
          className={`mike-score-stage${ring.enabled ? " is-3d" : ""}${ring.ready ? " is-3d-ready" : ""}${mapOpen ? " is-map-open" : ""}`}
          ref={setStage}
          role="button"
          tabIndex={mapOpen ? -1 : 0}
          aria-hidden={mapOpen || undefined}
          aria-label={coverLabel}
          aria-describedby="mike-score-open-hint"
          aria-haspopup="dialog"
          onPointerDown={(event) => { press.current = { x: event.clientX, y: event.clientY }; }}
          onClick={(event) => {
            const start = press.current;
            press.current = null;
            // A drag that turned the 3D ring is not a tap.
            if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
            setMapOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setMapOpen(true); }
          }}
          data-testid="score-stage"
          data-ring={ring.ready ? "3d" : "flat"}
          data-ring-reason={ring.ready ? undefined : ring.reason ?? undefined}
        >
          <MicronutrientRing segments={resolvedSegments} />
          {ring.enabled ? (
            <ScoreRing3D
              ref={ringRef}
              segments={resolvedSegments}
              pulseTimestamps={segmentPulseTimestamps}
              onReady={ring.onReady}
              onFallback={ring.onFallback}
            />
          ) : null}
          <div className="mike-score-center">
            <span className="mike-score-number" data-testid="score-number">{scoreText}</span>{" "}
            <span className="mike-score-of">of 100</span>
          </div>
        </div>
        <span id="mike-score-open-hint" className="ms-sr-only">Opens every nutrient</span>
        {mapOpen ? (
          <NutrientMap
            segments={resolvedSegments}
            stage={stageEl}
            setHiddenSegments={setHiddenSegments}
            coveredText={hasEntries ? `${covered} of ${score.total} covered · tap one for details` : "Log food to fill these in"}
            onClose={() => { returnFocus.current = web; setMapOpen(false); }}
            onOpenNutrient={(id, map) => {
              if (onOpenNutrient) onOpenNutrient(id, map);
              else setMapOpen(false);
            }}
          />
        ) : null}
        <p className="mike-score-caption">
          {hasEntries
            ? `${score.covered} of ${score.total} covered`
            : "Log food to see your score"}
        </p>
        <div className="mike-score-groups">
          <SubScore label="Vitamins" covered={score.vitamins.covered} total={score.vitamins.total} />
          <SubScore label="Minerals" covered={score.minerals.covered} total={score.minerals.total} />
        </div>
        </div>
        {pages.map((page) => (
          <div key={page.id} className="mike-hero-page mike-hero-page-extra" aria-label={page.label} data-testid={`score-page-${page.id}`}>
            {page.node}
          </div>
        ))}
        </div>
        {pages.length > 0 ? (
          <div className="mike-hero-dots" aria-hidden="true">
            {[{ id: "ring" }, ...pages].map((page, index) => (
              <span key={page.id} className={`mike-hero-dot${index === heroPage ? " is-on" : ""}`} />
            ))}
          </div>
        ) : null}
      </section>

      {web ? null : <section className="mike-today-section mike-today-calories" data-tour="calories-macros" data-testid="calories-macros" aria-label="Calories and macros">
        <div className="mike-today-row">
          <span className="mike-today-kicker">
            {calories.trackOnly ? "Calories today" : calories.isOver ? "Calories over" : "Calories left"}
          </span>
        </div>
        <div className="mike-kcal-row">
          <p className="mike-kcal-left">
            <span className="mike-kcal-number" data-testid="kcal-left">{calories.leftText}</span>
            {calories.trackOnly && calories.leftText !== EM_DASH ? (
              <span className="mike-kcal-today-unit">kcal</span>
            ) : null}
          </p>
          {calories.trackOnly ? null : (
            <p className="mike-today-meta mike-kcal-meta">
              <span>{calories.eatenText}</span>
              <span>{calories.targetText}</span>
            </p>
          )}
        </div>
        {calories.trackOnly ? null : (
          <span className="mike-kcal-track" aria-hidden="true">
            <span className="mike-kcal-fill" style={{ transform: `scaleX(${calories.fill})` }} />
          </span>
        )}
        <div className="mike-macro-columns">
          {macros.map((macro) => (
            <div key={macro.id} className="mike-macro" data-macro={macro.id}>
              <span className="mike-macro-label">{macro.label}</span>
              {macro.trackOnly || calories.trackOnly ? (
                <strong className="mike-macro-value">
                  {macro.valueText === EM_DASH ? EM_DASH : `${macro.valueText} g`}
                </strong>
              ) : (
                <>
                  <strong className="mike-macro-value">{macro.valueText} / {macro.targetText}</strong>
                  <span className="mike-macro-track" aria-hidden="true">
                    <span className="mike-macro-fill" style={{ transform: `scaleX(${macro.fill})`, background: MACRO_COLOR[macro.id] }} />
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      </section>}
    </>
  );
}

/** The solid pinned summary shown once the hero scrolls away. Decorative: the
 *  hero carries the same numbers for assistive tech. */
export function PinnedSummary({
  visible, score, calories, macros,
}: {
  visible: boolean;
  score: MicronutrientScore;
  calories: CaloriesLeftModel;
  macros: MacroColumnModel[];
}) {
  const arc = score.score == null ? 0 : score.score / 100;
  return (
    <div className="mike-today-pin" aria-hidden="true">
      <div className={`mike-today-pin-bar${visible ? " is-visible" : ""}`} data-testid="pinned-summary">
        <svg className="mike-pin-ring" viewBox="0 0 36 36" focusable="false">
          <circle className="mike-pin-ring-track" cx="18" cy="18" r="15" />
          <circle
            className="mike-pin-ring-fill"
            cx="18"
            cy="18"
            r="15"
            pathLength={100}
            strokeDasharray={`${Math.round(arc * 100)} 100`}
          />
        </svg>
        <span className="mike-pin-micros">{score.score ?? EM_DASH}</span>
        <span className="mike-pin-kcal">
          {calories.trackOnly
            ? `${calories.leftText} kcal`
            : `${calories.leftText} ${calories.isOver ? "kcal over" : "kcal left"}`}
        </span>
        {calories.trackOnly ? null : (
          <span className="mike-pin-macros">
            {macros.map((macro) => (
              <span key={macro.id} className="mike-pin-macro">
                <span className="mike-pin-macro-track">
                  <span className="mike-pin-macro-fill" style={{ transform: `scaleX(${macro.fill})`, background: MACRO_COLOR[macro.id] }} />
                </span>
              </span>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

/** Mike's one line for Today. Only says what the measured numbers support. */
export function mikeTipText(score: MicronutrientScore, hasEntries: boolean): string {
  if (!hasEntries) return "Log a meal and I’ll show what’s missing.";
  if (score.lowLabels.length > 0) {
    return `Still low on ${score.lowLabels.slice(0, 2).join(" and ")}.`;
  }
  return "Nothing measured is low. Nice.";
}

export function MikeTip({ text, expression, size = 66 }: { text: string; expression: MikeFigureExpression; size?: number }) {
  return (
    <section className="mike-today-section mike-today-tip" aria-label="Mike tip">
      <MikeFigure expression={expression} size={size} />
      <div className="mike-tip-body">
        <p className="mike-tip-name">Mike</p>
        <p className="mike-tip-text">{text}</p>
      </div>
    </section>
  );
}

export interface BodyTilesProps {
  appleHealthConnected: boolean;
  onConnect: () => void;
  sleepMinutes?: number | null;
  latestWeightKg?: number | null;
  weightAvg7dKg?: number | null;
  unitSystem?: UnitSystem;
  onOpenWeightLog?: () => void;
  /** The selected local day. With it, connected Health shows the night's sleep
   *  stages as a graph and the week-end weight summary on the week's last day. */
  date?: string;
  /** Every weigh-in (Health and manual), one per day, for the week-end summary. */
  weightSeries?: readonly MergedWeightPoint[];
}

/** "−0.4 lb" / "+0.4 lb" / "no change", in the person's unit. */
function weekDeltaText(deltaKg: number, units: UnitSystem): string {
  const amount = units === "imperial" ? kgToLb(Math.abs(deltaKg)) : Math.round(Math.abs(deltaKg) * 10) / 10;
  if (amount === 0) return "no change vs last week";
  const unit = units === "imperial" ? "lb" : "kg";
  return `${deltaKg < 0 ? "−" : "+"}${amount} ${unit} vs last week`;
}

/** Sleep and weight tiles on Today. When HealthKit is disconnected and no manual
 *  weight is logged yet, offers one quiet Connect Health row; once connected (or
 *  with live data), shows formatted Sleep & Weight values or honest "—" dashes. */
export function BodyTiles({
  appleHealthConnected,
  onConnect,
  sleepMinutes = null,
  latestWeightKg = null,
  weightAvg7dKg = null,
  weightSeries = [],
  unitSystem,
  onOpenWeightLog,
  date,
}: BodyTilesProps) {
  const units = unitSystem ?? loadUnitSystem();

  if (!appleHealthConnected && latestWeightKg == null) {
    return (
      <section className="mike-today-section mike-today-health" aria-label="Sleep and weight" data-testid="body-tiles-disconnected">
        <span className="mike-health-copy">
          <span className="mike-today-section-title">Sleep &amp; weight</span>
          <span className="mike-today-kicker">Tunes your targets</span>
        </span>
        <p className="mike-health-lead">Connect Apple Health for last night’s sleep and your weight, or log your weight yourself.</p>
        <div className="mike-health-actions">
          <button type="button" className="mike-tile-connect" data-testid="connect-health-disconnected" onClick={onConnect}>
            Connect Health
          </button>
          {onOpenWeightLog ? (
            <button
              type="button"
              className="mike-tile-log-weight"
              data-testid="open-weight-log-disconnected"
              onClick={onOpenWeightLog}
            >
              Log weight
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const sleepValue = formatSleepDuration(sleepMinutes);
  const sleepCaption = sleepMinutes != null && sleepMinutes > 0 ? "Apple Health" : "No sleep data";

  const weightValue = latestWeightKg != null ? formatWeight(latestWeightKg, units) : EM_DASH;
  const weightCaption =
    weightAvg7dKg != null ? `7-day avg ${formatWeight(weightAvg7dKg, units)}` : "Tap to log";
  // Week-end only (Sunday), and only from real readings.
  const weekSummary = date && weightSeries ? computeWeeklyWeightSummary(weightSeries, date) : null;
  const weekSummaryNode = weekSummary ? (
    <div className="mike-weight-week" data-testid="weight-week-summary">
      <span className="mike-weight-week-title">Week summary</span>
      <span className="mike-weight-week-body">
        {`Avg ${formatWeight(weekSummary.avgKg, units)} from ${weekSummary.readings} ${weekSummary.readings === 1 ? "weigh-in" : "weigh-ins"}`}
        {weekSummary.deltaVsPriorWeekKg != null ? ` · ${weekDeltaText(weekSummary.deltaVsPriorWeekKg, units)}` : ""}
      </span>
    </div>
  ) : null;

  return (
    <section className={`mike-today-tiles${date ? " mike-today-tiles--rich" : ""}`} aria-label="Sleep and weight">
      <div className="mike-today-tile" data-tile="sleep">
        <span className="mike-today-kicker">Sleep</span>
        <strong className={`mike-tile-value${sleepValue === EM_DASH ? "" : " has-value"}`}>{sleepValue}</strong>
        <span className="mike-tile-caption">{sleepCaption}</span>
        {date ? <TodaySleepStages date={date} connected={appleHealthConnected} /> : null}
      </div>
      <div className="mike-weight-group">
        {onOpenWeightLog ? (
          <div className="mike-today-tile mike-weight-tile" data-tile="weight">
            <span className="mike-today-kicker">Weight</span>
            <strong className={`mike-tile-value${weightValue === EM_DASH ? "" : " has-value"}`}>{weightValue}</strong>
            <span className="mike-tile-caption">{weightCaption}</span>
            <TrendChart label="Weight" unit={units === "imperial" ? "lb" : "kg"} points={[...weightSeries].sort((a, b) => a.date.localeCompare(b.date)).map((point) => ({ date: point.date, value: units === "imperial" ? point.kg * 2.2046226218 : point.kg }))} compact showRange={false} showInsights={false} showLegend={false} className="mike-weight-tile-chart" />
            <button type="button" className="mike-weight-log-action" data-testid="body-tile-weight" onClick={onOpenWeightLog}><Icon name="edit" size={16} /> Log weight</button>
          </div>
        ) : (
          <div className="mike-today-tile" data-tile="weight">
            <span className="mike-today-kicker">Weight</span>
            <strong className={`mike-tile-value${weightValue === EM_DASH ? "" : " has-value"}`}>{weightValue}</strong>
            <span className="mike-tile-caption">{weightCaption}</span>
          </div>
        )}
        {weekSummaryNode}
      </div>
    </section>
  );
}
