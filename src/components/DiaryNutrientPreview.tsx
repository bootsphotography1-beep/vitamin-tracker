import { MACRO_COLORS } from "../lib/macroColors";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { MOTION_S_CURVE } from "./motion/motionTokens";
import { useReducedMotion } from "./motion/useReducedMotion";
import { NutrientMap } from "./NutrientMap";
import { formatSleepDuration, type MergedWeightPoint } from "../lib/bodyMetrics";
import { TodaySleepStages } from "./TodaySleepStages";
import { MikeFigure, type MikeFigureExpression } from "./motion/MikeFigure";
import { formatWeight, loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
import {
  applySegmentCoverage,
  type CaloriesLeftModel,
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_RING_CENTRE,
  type MacroColumnModel,
  type MicronutrientScore,
  type MicronutrientSegment,
} from "./diaryNutrientPreviewModel";
import { ScoreRing3D, useScoreRing3D, type ScoreRing3DHandle } from "./ScoreRing3D";
import { MicronutrientGauge } from "./MicronutrientGauge";
import type { NutrientId } from "../data/nutrients";
import { EM_DASH } from "./macroTotalsModel";
import { RollingNumber } from "./RollingNumber";
import { TODAY_SUMMARY_ORDER } from "./todaySummaryOrder";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { TodayPremiumBanner } from "./premium/TodayPremiumBanner";
import "../styles/score-ring-3d.css";
import "../styles/phone-trends.css";
import "../styles/today-health-and-macro.css";
import "../styles/today-bento.css";
import "../styles/today-summary.css";

export { segmentTargetPoint, ringTargetPoint } from "./ScoreRing3D";
import { segmentTopColor } from "./ScoreRing3D";
import { RING_SIZE, segmentPath } from "./micronutrientRingGeometry";
import { GAUGE_SHAPE, RING_SHAPE } from "./micronutrientGaugeGeometry";
import { glanceFamilyRows, proteinCueText } from "./todayGlanceModel";
import { formatList, formatNumber, t, useT } from "../i18n";

/** Today v3: the micronutrient hero (with calories and macros inside it), Mike's tip and the body-data tiles. Presentational:
 *  every number arrives already computed from the diary model, and an unknown
 *  amount is always the em dash. */

export { segmentPath };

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
            "--seg-c-l": hexCss(segmentTopColor(segment.coverage, false, segment.group)),
            "--seg-c-d": hexCss(segmentTopColor(segment.coverage, true, segment.group)),
          } as CSSProperties}
        />
      ))}
    </svg>
  );
}

function SubScore({ label, group, covered, total }: { label: string; group?: string; covered: number; total: number }) {
  const fill = total > 0 ? covered / total : 0;
  return (
    <div className="mike-score-sub" data-group={group ?? label.toLowerCase()}>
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

/** The v9.1 macro colours, shared with Daily targets and the Trends donut (src/lib/macroColors.ts). */
const MACRO_COLOR: Record<MacroColumnModel["id"], string> = MACRO_COLORS;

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
  /** Cards for the bento's right column (Sleep & Weight). A page with id "mike"
   *  is ignored: Today no longer shows Mike's tip (owner 2026-12-05). */
  pages?: { id: string; label: string; node: ReactNode }[];
  /** "web" is the score card on desktop and tablet Today: just the hero (no
   *  calories block, no "Low today" row), and closing the map hands focus back
   *  to the ring. Default "phone" is unchanged. */
  variant?: "phone" | "web";
  /** Optional Today reminder banner rendered directly above the Today bento. */
  premiumBanner?: ReactNode;
  /** Phone only, for the configurable Today (src/lib/todayWidgets.ts). Each
   *  defaults to true. With the score off, the side cards fill the row; with no
   *  side cards, the score does. */
  showScore?: boolean;
  showCalories?: boolean;
  showBanner?: boolean;
  /** Phone diary supplies ranked contributions for the selected day. */
  macroSources?: (id: MacroColumnModel["id"]) => [string, number][];
  /** Phone: calories read as "kcal logged" (no target, no left), the Protein label is
   *  ink, and a protein line sits under the macros. On-device setting only. */
  proteinFocus?: boolean;
}

/** The hero score and the calories-left block. */
export function DiaryNutrientPreview({
  score, deltaText, calories, macros, hasEntries, heroRef,
  displayScoreOverride, segmentCoverageOverrides, segmentPulseTimestamps, stageRef, onOpenNutrient, pages = [],
  variant = "phone",
  premiumBanner,
  showScore = true,
  showCalories = true,
  showBanner = true,
  macroSources,
  proteinFocus = false,
}: DiaryNutrientPreviewProps) {
  const t = useT();
  const web = variant === "web";
  /** Phone Today is the "one glance" card (Figma 308:7070): a 78 pt full ring. */
  const glance = !web;
  const gaugeShape = glance ? RING_SHAPE : GAUGE_SHAPE;
  const expandable = glance && !!macroSources;
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<MacroColumnModel["id"]>();
  const sources = selected && macroSources
    ? macroSources(selected)
      .map(([name, grams]) => [name, Number.isFinite(grams) ? Math.max(0, grams) : 0] as [string, number])
      .sort((a, b) => b[1] - a[1])
    : null;
  const largestSource = sources?.[0]?.[1] ?? 0;
  const card = useRef<HTMLDivElement>(null);
  const heightBefore = useRef<number>();
  const previousExpansion = useRef(false);
  const resize = useRef<Animation>();
  const reduced = useReducedMotion();
  const measure = () => { heightBefore.current = card.current?.getBoundingClientRect().height; };
  useLayoutEffect(() => {
    const node = card.current;
    const layoutChanged = previousExpansion.current !== expanded;
    previousExpansion.current = expanded;
    const before = heightBefore.current;
    heightBefore.current = undefined;
    resize.current?.cancel();
    if (!node?.animate || !before || reduced) return;
    const after = node.getBoundingClientRect().height;
    // Only animate the column/row swap. Selecting another macro keeps the
    // controls stationary while the ranked foods and card height transition.
    if (layoutChanged) node.querySelector<HTMLElement>(".today-macros")?.animate(
      [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: 260, easing: MOTION_S_CURVE });
    if (before !== after) resize.current = node.animate(
      [{ height: before + "px" }, { height: after + "px" }], { duration: 260, easing: MOTION_S_CURVE });
  }, [expanded, selected, reduced]);
  const openFromRing = () => {
    if (expandable) {
      measure();
      setExpanded(value => !value);
      select(undefined);
    }
    else setMapOpen(true);
  };
  const ring = useScoreRing3D();
  const [mapOpen, setMapOpen] = useState(false);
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
    // The v7 gauge is three arcs, not one path per nutrient: it fades out as the segments leave.
    const gauge = stageNode.querySelector<SVGElement>(".mike-gauge");
    const total = score.segments.length || MICRONUTRIENT_RING_SEGMENTS;
    if (gauge) gauge.style.opacity = count > 0 ? String(Math.max(0, 1 - count / total)) : "";
    const centre = stageNode.querySelector<HTMLElement>(".mike-score-center");
    if (centre) centre.style.opacity = count > 0 ? String(Math.max(0, 1 - count / (paths.length || total))) : "";
  }, [score.segments.length]);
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
    ? t("Micronutrient score — of 100. Log food to see your score.")
    : t("Micronutrient score {score} of 100, {covered} of {total} nutrients covered", { score: scoreText, covered, total: score.total });
  // One number in the middle (SCORE_RING_CENTRE); the other is the small line beside the gauge.
  const centreCovered = SCORE_RING_CENTRE === "covered";
  const centreNumber = centreCovered ? (scoreText === EM_DASH ? EM_DASH : String(covered)) : scoreText;
  const centreOf = centreCovered ? t("of {total}", { total: score.total }) : t("of 100");

  const titleRow = (
    <div className="mike-today-row">
      <h2 id="mike-today-score-title" className="mike-today-section-title">{t("Micronutrient score")}</h2>
      {deltaText === EM_DASH ? null : (
        <span className="mike-today-delta" data-testid="score-delta">{deltaText}</span>
      )}
    </div>
  );
  /* The flat SVG ring is always in the DOM: it is the fallback (Reduce Motion,
   * no WebGL, a lost context) and the placeholder while three loads. The
   * centre text is DOM over the canvas, so VoiceOver reads one label. */
  const stageNode = (
    <>
      <div
        className={`mike-score-stage${ring.enabled ? " is-3d" : ""}${ring.ready ? " is-3d-ready" : ""}${mapOpen ? " is-map-open" : ""}`}
        ref={setStage}
        role="button"
        tabIndex={mapOpen ? -1 : 0}
        aria-hidden={mapOpen || undefined}
        aria-label={coverLabel}
        aria-describedby="mike-score-open-hint"
        aria-expanded={expandable ? expanded : undefined}
        aria-haspopup={expandable ? undefined : "dialog"}
        onPointerDown={(event) => { press.current = { x: event.clientX, y: event.clientY }; }}
        onClick={(event) => {
          const start = press.current;
          press.current = null;
          // A drag that turned the 3D ring is not a tap.
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
          openFromRing();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openFromRing(); }
        }}
        data-testid="score-stage"
        data-gauge-shape={gaugeShape.id}
        data-ring={ring.ready ? "3d" : "flat"}
        data-ring-reason={ring.ready ? undefined : ring.reason ?? undefined}
      >
        <MicronutrientGauge segments={resolvedSegments} shape={gaugeShape} />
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
          <span className="mike-score-number" data-testid="score-number">{centreNumber}</span>{" "}
          <span className="mike-score-of">{centreOf}</span>
        </div>
      </div>
      <span id="mike-score-open-hint" className="ms-sr-only">{expandable ? t("Show or hide macro details") : t("Opens every nutrient")}</span>
      {mapOpen ? (
        <NutrientMap
          segments={resolvedSegments}
          stage={stageEl}
          setHiddenSegments={setHiddenSegments}
          coveredText={hasEntries ? t("{covered} of {total} covered · tap one for details", { covered, total: score.total }) : t("Log food to fill these in")}
          onClose={() => { returnFocus.current = web; setMapOpen(false); }}
          onOpenNutrient={(id, map) => {
            if (onOpenNutrient) onOpenNutrient(id, map);
            else setMapOpen(false);
          }}
        />
      ) : null}
    </>
  );
  const secondary = centreCovered ? t("Score out of 100") : t("{covered} of {total} covered", { covered: score.covered, total: score.total });
  const captionNode = (
    <p className="mike-score-caption">
      {hasEntries ? secondary : t("Log food to see your score")}
    </p>
  );
  const sidePages = pages.filter((page) => page.id !== "mike");
  const paywall = usePremiumPaywallOptional();
  const resolvedPremiumBanner = !showBanner
    ? null
    : premiumBanner ??
      (paywall?.showTodayBanner ? (
        <TodayPremiumBanner onClaim={() => paywall.openPaywall("banner")} />
      ) : null);
  const heroLayout = !showScore ? " is-side-only" : sidePages.length === 0 ? " is-score-only" : "";
  const familyRows = glanceFamilyRows(score);
  const proteinCue = proteinFocus ? proteinCueText(macros) : null;

  return (
    <>
      {resolvedPremiumBanner}
      {web ? (
        <section className="mike-today-section mike-today-hero is-web" ref={heroRef} aria-labelledby="mike-today-score-title" data-testid="diary-nutrient-preview">
          <div className="mike-hero-carousel">
            <div className="mike-hero-page" aria-label={t("Score")} data-testid="score-page-ring">
              {titleRow}
              {stageNode}
              {captionNode}
              <div className="mike-score-groups">
                <SubScore label={t("Vitamins")} group="vitamins" covered={score.vitamins.covered} total={score.vitamins.total} />
                <SubScore label={t("Minerals")} group="minerals" covered={score.minerals.covered} total={score.minerals.total} />
                <SubScore label={t("Electrolytes")} group="electrolytes" covered={score.electrolytes.covered} total={score.electrolytes.total} />
              </div>
            </div>
          </div>
        </section>
      ) : !showScore && sidePages.length === 0 ? null : (
        /* Today bento (owner 2026-12-05): the micronutrient score card on the left,
         * Sleep and Weight stacked on the right. No swipe pages, no dots, no Mike card. */
        <section
          className={`mike-today-section mike-today-hero is-bento${heroLayout}`}
          ref={showScore ? heroRef : undefined}
          aria-labelledby={showScore ? "mike-today-score-title" : undefined}
          aria-label={showScore ? undefined : t("Sleep and weight")}
          data-testid={showScore ? "diary-nutrient-preview" : "today-body-row"}
        >
          {showScore ? <div
            className={"mike-bento-card mike-bento-score" + (glance ? " is-glance" : "")}
            aria-label={t("Score")}
            data-page-swipe-ignore
            data-protein-focus={proteinFocus ? "true" : undefined}
            data-testid="score-page-ring"
            ref={card}
            data-tap-haptic=""
            data-expanded={expandable ? expanded : undefined}
            onClick={(event) => {
              // The ring handles its own tap. Ignore clicks from the portalled map.
              const target = event.target as Node;
              if (mapOpen || !event.currentTarget.contains(target) || stageElRef.current?.contains(target)) return;
              openFromRing();
            }}
          >
            {titleRow}
            <div className="mike-score-body" data-order={TODAY_SUMMARY_ORDER.join(" ")}>
              {TODAY_SUMMARY_ORDER.map((slot) => {
                if (slot === "score") return <Fragment key={slot}>{stageNode}</Fragment>;
                if (slot === "calories") {
                  return showCalories ? <SummaryCalories key={slot} calories={calories} logged={proteinFocus} /> : null;
                }
                return (
                  <div key={slot} className="mike-score-side glance-targets" data-slot="micros">
                    {captionNode}
                    <ul className="mike-bento-groups glance-families" data-testid="score-groups" aria-label={t("Targets met")}>
                      {familyRows.map((row) => (
                        <li key={row.key} data-group={row.key} aria-label={t("{label}, {met} of {total} targets met", { label: row.label, met: row.met, total: row.total })}>
                          <span className="glance-family-head" aria-hidden="true">
                            <span className="mike-group-label">{row.label}</span>
                            <span className="glance-count"><strong>{row.met}</strong>/{row.total}</span>
                          </span>
                          <span className="glance-segments" aria-hidden="true">
                            {row.segments.map((met, index) => (
                              <i key={index} className={met ? "is-met" : undefined} />
                            ))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
            {showCalories ? <SummaryMacros macros={macros} proteinFocus={proteinFocus}
              selected={selected} onSelect={expanded ? id => { measure(); select(selected === id ? undefined : id); } : undefined} /> : null}
            {expanded && !selected && <p className="today-sources-hint">{t("Tap a macro to see your top foods")}</p>}
            {selected && sources && <div
              className="today-sources"
              key={selected}
              aria-live="polite"
              style={{ "--macro-color": MACRO_COLOR[selected] } as CSSProperties}
            >
              <strong>{t("Top foods for {macro}", { macro: macros.find(m => m.id === selected)?.label ?? "" })}</strong>
              {sources.length ? sources.map(([name, grams]) => {
                const share = largestSource > 0 ? Math.min(1, grams / largestSource) : 0;
                return <div className="today-source" key={name}>
                  <div className="today-source-heading">
                    <span>{name}</span><b>{grams > 0 && grams < .1 ? "<" + formatNumber(.1) : formatNumber(grams, { maximumFractionDigits: 1 })} g</b>
                  </div>
                  <span className="today-source-track" aria-hidden="true">
                    <span
                      className="today-source-fill"
                      style={{
                        "--source-share": share,
                        background: MACRO_COLOR[selected],
                      } as CSSProperties}
                    />
                  </span>
                </div>;
              }) : <p>{t("No foods logged for this macro")}</p>}
            </div>}
            {showCalories && proteinCue ? (
              <p className="today-protein-cue" data-testid="today-protein-cue">
                <i className="today-protein-cue-dot" aria-hidden="true" />
                {proteinCue}
              </p>
            ) : null}
          </div> : null}
          {sidePages.length > 0 ? (
            <div className="mike-bento-side" data-testid="score-bento-side">
              {sidePages.map((page) => (
                <div key={page.id} className="mike-bento-slot" aria-label={page.label} data-testid={`score-page-${page.id}`}>
                  {page.node}
                </div>
              ))}
            </div>
          ) : null}
        </section>
      )}
    </>
  );
}

/** The whole number at the start of a model string ("1,640 eaten" -> "1,640",
 *  "150 g" -> "150"), or an em dash when there is none. */
function leadingNumber(text: string): string {
  const match = /^\d[\d,]*(?:\.\d+)?/.exec(text.trim());
  return match ? match[0] : EM_DASH;
}

/** The summary card's calories block (Figma 308:7089): the big eaten number, then
 *  "of 2,000 kcal" in grey and "963 left" (or "136 over") in ink. Without a calorie
 *  target, and in protein focus, it is the number and "kcal logged" only. */
function SummaryCalories({ calories, logged = false }: { calories: CaloriesLeftModel; logged?: boolean }) {
  const t = useT();
  const eaten = calories.eatenAmount ?? leadingNumber(calories.eatenText);
  const target = calories.targetAmount != null ? calories.targetAmount || EM_DASH : leadingNumber(calories.targetText);
  const loggedOnly = logged || calories.trackOnly;
  return (
    <div
      className="today-kcal"
      data-testid="today-kcal"
      data-over={!loggedOnly && calories.isOver ? "true" : undefined}
      data-track-only={calories.trackOnly ? "true" : undefined}
      data-logged={loggedOnly ? "true" : undefined}
    >
      {calories.trackOnly ? (
        <RollingNumber value={calories.leftText} className="today-kcal-num" data-testid="kcal-left" />
      ) : (
        <RollingNumber value={eaten} className="today-kcal-num" data-testid="kcal-eaten" />
      )}
      {loggedOnly ? (
        <span className="today-kcal-sub">{t("kcal logged")}</span>
      ) : (
        <>
          <span className="today-kcal-sub">{target === EM_DASH ? "kcal" : t("of {target} kcal", { target })}</span>
          {calories.leftText === EM_DASH ? null : (
            <span className="today-kcal-left">
              <RollingNumber value={calories.leftText} className="mike-kcal-left" data-testid="kcal-left" />
              {" "}{calories.isOver ? t.ctx("calories", "over") : t.ctx("calories", "left")}
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** Protein, carbs and fat inside the summary card (Figma 308:7089): label, "63 g" with
 *  " / 100 g" beside it, and a 5 pt bar capped at full. Grams stay visible above the
 *  goal. Without the person's own target it is grams only: no target, no bar. */
function SummaryMacros({ macros, proteinFocus = false, selected, onSelect }: {
  macros: MacroColumnModel[]; proteinFocus?: boolean;
  selected?: MacroColumnModel["id"]; onSelect?: (id: MacroColumnModel["id"]) => void;
}) {
  const t = useT();
  return (
    <ul className="today-macros" data-testid="today-macros" aria-label={t("Macros today")}>
      {macros.map((macro) => {
        const withTarget = macro.personalized && macro.targetGrams != null;
        const grams = macro.grams == null ? EM_DASH : `${macro.grams} g`;
        const spoken = macro.grams == null
          ? t("{label}, no amount yet", { label: macro.label })
          : withTarget
            ? t("{label} {grams} of {target} grams", { label: macro.label, grams: macro.grams, target: macro.targetGrams })
            : t("{label} {grams} grams", { label: macro.label, grams: macro.grams });
        const content = <>
          <span className="today-macro-label" aria-hidden="true">{macro.label}</span>
          <span className="today-macro-value" aria-hidden="true">
            <b className="today-macro-num">{grams}</b>
            {withTarget && !onSelect ? <span className="today-macro-goal">/ {macro.targetGrams} g</span> : null}
          </span>
          {withTarget ? (
            <span className="today-macro-track" role="presentation">
              <span
                className="today-macro-fill"
                data-testid={`today-macro-fill-${macro.id}`}
                style={{ width: `${Math.round(Math.min(1, Math.max(0, macro.fill)) * 100)}%`, background: MACRO_COLOR[macro.id] }}
              />
            </span>
          ) : null}
        </>;
        return (
          <li
            key={macro.id}
            className="today-macro"
            data-macro={macro.id}
            data-focus={proteinFocus && macro.id === "protein" ? "true" : undefined}
            aria-label={spoken}
            style={{ "--macro-color": MACRO_COLOR[macro.id] } as CSSProperties}
          >
            {onSelect ? <button type="button" className="macro-hit" aria-label={spoken}
              aria-pressed={macro.id === selected}
              onClick={event => { event.stopPropagation(); onSelect(macro.id); }}>
              {content}
            </button> : content}
          </li>
        );
      })}
    </ul>
  );
}

/** Mike's one line for Today. Only says what the measured numbers support. */
export function mikeTipText(score: MicronutrientScore, hasEntries: boolean): string {
  if (!hasEntries) return t("Log a meal and I’ll show what’s missing.");
  if (score.lowLabels.length > 0) {
    return t("Still low on {nutrients}.", { nutrients: formatList(score.lowLabels.slice(0, 2)) });
  }
  return t("Nothing measured is low. Nice.");
}

export function MikeTip({ text, expression, size = 66 }: { text: string; expression: MikeFigureExpression; size?: number }) {
  const t = useT();
  return (
    <section className="mike-today-section mike-today-tip" aria-label={t("Mike tip")}>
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
  /** Opens the Sleep page for `date` (the connected Sleep card becomes tappable). */
  onOpenSleep?: () => void;
  /** The selected local day. With it, connected Health shows the night's sleep
   *  stages as a graph. */
  date?: string;
  /** Not read by the card any more (the week-end weight summary line was removed).
   *  Kept so the existing caller still compiles. */
  weightSeries?: readonly MergedWeightPoint[];
  /** False hides the Weight tile (Today, owner Dec 12: weight moves to Trends). Default true. */
  showWeight?: boolean;
  /** False drops the "Connect Apple Health" prompt; the Sleep tile then shows its quiet
   *  empty state instead. Default true. */
  showConnect?: boolean;
}

/* Weight tile and Connect Apple Health prompt: not rendered on Today (owner, Dec 12); they move to Trends. */
/** Sleep and weight tiles. When HealthKit is disconnected and no manual
 *  weight is logged yet, offers one quiet Connect Health row; once connected (or
 *  with live data), shows formatted Sleep & Weight values or honest "—" dashes. */
export function BodyTiles({
  appleHealthConnected,
  onConnect,
  sleepMinutes = null,
  latestWeightKg = null,
  weightAvg7dKg = null,
  unitSystem,
  onOpenWeightLog,
  onOpenSleep,
  date,
  showWeight = true,
  showConnect = true,
}: BodyTilesProps) {
  const t = useT();
  const units = unitSystem ?? loadUnitSystem();

  if (showConnect && !appleHealthConnected && latestWeightKg == null) {
    return (
      <section className="mike-bento-tiles" aria-label={t("Sleep and weight")} data-testid="body-tiles-disconnected">
        <div className="mike-bento-card mike-bento-tile mike-bento-sleep" data-tile="sleep">
          <span className="mike-today-kicker">{t("Sleep")}</span>
          <button type="button" className="mike-tile-connect mike-bento-link" data-testid="connect-health-disconnected" onClick={onConnect}>
            {t("Connect Apple Health")}
          </button>
        </div>
        <div className="mike-bento-card mike-bento-tile mike-bento-weight" data-tile="weight">
          <span className="mike-today-kicker">{t("Weight")}</span>
          {onOpenWeightLog ? (
            <button
              type="button"
              className="mike-tile-log-weight mike-bento-link"
              data-testid="open-weight-log-disconnected"
              onClick={onOpenWeightLog}
            >
              {t("Log weight +")}
            </button>
          ) : (
            <span className="mike-tile-caption">{t("Not logged yet")}</span>
          )}
        </div>
      </section>
    );
  }

  const sleepValue = formatSleepDuration(sleepMinutes);
  const sleepCaption = sleepMinutes != null && sleepMinutes > 0 ? "Apple Health" : t("No sleep data");

  const weightValue = latestWeightKg != null ? formatWeight(latestWeightKg, units) : EM_DASH;
  const weightCaption =
    weightAvg7dKg != null ? t("7-day avg {weight}", { weight: formatWeight(weightAvg7dKg, units) }) : t("Tap to log");
  return (
    <section className={`mike-today-tiles mike-bento-tiles${date ? " mike-today-tiles--rich" : ""}`} aria-label={showWeight ? t("Sleep and weight") : t("Sleep")}>
      <div
        className="mike-today-tile mike-bento-card mike-bento-tile mike-bento-sleep"
        data-tile="sleep"
        {...(onOpenSleep
          ? {
              role: "button",
              tabIndex: 0,
              "data-testid": "body-tile-sleep",
              onClick: onOpenSleep,
              onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onOpenSleep();
                }
              },
            }
          : {})}
      >
        <span className="mike-today-kicker">{t("Sleep")}</span>
        <strong className={`mike-tile-value${sleepValue === EM_DASH ? "" : " has-value"}`}>{sleepValue}</strong>
        {date ? <TodaySleepStages date={date} connected={appleHealthConnected} compact /> : null}
        <span className="mike-tile-caption">{sleepCaption}</span>
      </div>
      {showWeight ? <div className="mike-weight-group mike-bento-card mike-bento-weight">
        {onOpenWeightLog ? (
          <button
            type="button"
            className="mike-today-tile mike-today-tile--btn mike-bento-tile"
            data-tile="weight"
            data-testid="body-tile-weight"
            onClick={onOpenWeightLog}
          >
            <span className="mike-today-kicker">{t("Weight")}</span>
            <strong className={`mike-tile-value${weightValue === EM_DASH ? "" : " has-value"}`}>{weightValue}</strong>
            <span className="mike-tile-caption">
              {weightCaption}
              <span className="mike-tile-chevron" aria-hidden="true">›</span>
            </span>
          </button>
        ) : (
          <div className="mike-today-tile mike-bento-tile" data-tile="weight">
            <span className="mike-today-kicker">{t("Weight")}</span>
            <strong className={`mike-tile-value${weightValue === EM_DASH ? "" : " has-value"}`}>{weightValue}</strong>
            <span className="mike-tile-caption">{weightCaption}</span>
          </div>
        )}
      </div> : null}
    </section>
  );
}
