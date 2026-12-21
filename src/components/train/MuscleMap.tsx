import { memo, useEffect, useMemo, useRef, useState } from "react";
import { formatDate, formatList, lowerInSentence, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import {
  LEVEL_LABELS,
  muscleMap,
  muscleMapFor,
  muscleName,
  recentWorkouts,
  type MapScope,
  type MuscleLevel,
  type MuscleMapData,
} from "../../lib/train/muscleMap";
import { formatFocusSets } from "../../lib/train/muscleFocus";
import type { WorkoutSession } from "../../lib/train/types";
import { loadProfile } from "../../lib/nutrientReference";
import { useReducedMotion } from "../motion/useReducedMotion";
import { PillTabs } from "./PillTabs";
import { FIGURE_H, FIGURE_W, figureBodyFor, figureShapes, type FigureBody } from "./muscleFigure";
import "./muscle-map.css";

/* Build 158 · Train hub "Muscle map": front and back figures, one SVG shape per
 * muscle, light grey until worked. Workout, Weekly and Monthly views, from
 * logged sets only.
 *
 * Motion: each muscle stacks one fill per level. Picking a workout or a period
 * cross-fades a muscle's fill to its new level while the incoming fill scales
 * up from 0.96, staggered top to bottom (center outward for a single workout).
 * Everything is a CSS transition on transform and opacity, so switching again
 * mid-way retargets from where each fill is: no jump, no queue. Reduced motion
 * keeps only a short fade.
 *
 * The figure follows the profile's sex (local only, never sent anywhere). */

const LEVELS: readonly MuscleLevel[] = [1, 2, 3, 4];
const UNWORKED: MuscleMapData = { scope: "week", workouts: 0, muscles: {}, ranking: [] };
/** The whole stagger, top to bottom. */
const SWEEP_MS = 300;

function dayLabel(day: string): string {
  return formatDate(new Date(day + "T12:00"), { weekday: "short", month: "short", day: "numeric" });
}

/** The figure for the local profile's sex. Read on device only; never sent to analytics. */
function useFigureBody(): FigureBody {
  const [body] = useState<FigureBody>(() => {
    try {
      return figureBodyFor(loadProfile().profile.sex);
    } catch {
      return figureBodyFor(undefined);
    }
  });
  return body;
}

export function MuscleMapCard({ sessions, today }: { sessions: readonly WorkoutSession[]; today: string }) {
  const t = useT();
  const body = useFigureBody();
  const reduced = useReducedMotion();
  const workouts = useMemo(() => recentWorkouts(sessions), [sessions]);
  const [scope, setScope] = useState<MapScope>(() => (workouts.length ? "workout" : "week"));
  const [workoutId, setWorkoutId] = useState<string | null>(workouts[0]?.id ?? null);

  // A finished or deleted workout changes the list: keep a valid pick.
  useEffect(() => {
    if (!workouts.some((w) => w.id === workoutId)) setWorkoutId(workouts[0]?.id ?? null);
  }, [workouts, workoutId]);

  const data = useMemo(() => muscleMapFor(sessions, scope, today, workoutId), [sessions, scope, today, workoutId]);
  const host = useRef<HTMLElement>(null);
  /** The figures mount once the tab switch has settled (idle, or after 600 ms),
   *  so a few hundred SVG paths never land in the frames that move the dock. */
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    let idle: number | undefined;
    let timer: number | undefined;
    const go = () => setReady(true);
    if (w.requestIdleCallback) idle = w.requestIdleCallback(go, { timeout: 600 });
    else timer = window.setTimeout(go, 480);
    return () => {
      if (idle != null) w.cancelIdleCallback?.(idle);
      if (timer != null) window.clearTimeout(timer);
    };
  }, []);
  /** The muscles stay grey until the card is on screen, then fill in. */
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el || shown || !ready) return undefined;
    if (typeof IntersectionObserver !== "function") { setShown(true); return undefined; }
    let raf = 0;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
    }, { threshold: 0.3 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [shown, ready]);
  const workout = scope === "workout" ? workouts.find((w) => w.id === workoutId) ?? null : null;
  // Sentence case: only the first name keeps its capital.
  const top = data.ranking.slice(0, 2).map((m, i) => (i ? lowerInSentence(muscleName(m)) : muscleName(m)));
  const empty = data.ranking.length === 0;

  return (
    <section ref={host} className="tr-card tr-mmap" data-testid="train-muscle-map" data-scope={scope} data-body={body}
      aria-labelledby="tr-mmap-title">
      <div className="tr-between tr-mmap-head">
        <b id="tr-mmap-title">{t("Muscle map")}</b>
      </div>
      <PillTabs
        label={t("Muscle map view")}
        testId="train-muscle-map-scope"
        value={scope}
        onChange={setScope}
        items={[{ id: "workout", label: t("Workout") }, { id: "week", label: t("Weekly") }, { id: "month", label: t("Monthly") }]}
      />
      {scope === "workout" && workouts.length ? (
        <div className="tr-mmap-workouts" role="group" aria-label={t("Workouts")} data-testid="train-muscle-map-workouts">
          {workouts.map((w) => (
            <button
              key={w.id}
              type="button"
              aria-pressed={w.id === workoutId}
              onClick={() => {
                if (w.id === workoutId) return;
                haptic("selection");
                setWorkoutId(w.id);
              }}
            >
              <b>{w.name ? t(w.name) : t("Workout")}</b>
              <small>{dayLabel(w.date)}</small>
            </button>
          ))}
        </div>
      ) : null}
      {ready
        ? <MuscleFigures data={shown ? data : UNWORKED} body={body} reduced={reduced} origin={scope === "workout" ? "center" : "top"} />
        : <div className="tr-mmap-figures tr-mmap-figures-pending" aria-hidden="true" />}
      <ul className="tr-mmap-legend" aria-label={t("Legend")}>
        {LEVEL_LABELS.map((label, level) => (
          <li key={label}><i data-level={level} aria-hidden="true" />{t(label)}</li>
        ))}
      </ul>
      <p className="tr-mmap-foot" aria-live="polite" data-testid="train-muscle-map-summary">
        {empty
          ? scope === "workout"
            ? t("Finish a workout and the muscles it worked light up here.")
            : scope === "week" ? t("No workouts logged this week yet.") : t("No workouts logged this month yet.")
          : workout
            ? t.rich("<b>{top}</b> took the most work in {name}.", { b: (s) => <b>{s}</b> }, { top: formatList(top), name: workout.name ? t(workout.name) : t("this workout") })
            : t.rich("<b>{top}</b> took the most work, {count, plural, one {# workout} other {# workouts}}.", { b: (s) => <b>{s}</b> }, { top: formatList(top), count: data.workouts })}
      </p>
    </section>
  );
}

/** Front and back figures for a map. Also used on the workout summary. */
export const MuscleFigures = memo(function MuscleFigures({ data, body, reduced, origin = "top" }: {
  data: MuscleMapData;
  body: FigureBody;
  reduced: boolean;
  origin?: "top" | "center";
}) {
  const t = useT();
  const shapes = figureShapes(body);
  const label = data.ranking.length
    ? data.ranking.map((m) => `${muscleName(m)} ${t(LEVEL_LABELS[data.muscles[m]!.level]).toLowerCase()}, ${formatFocusSets(data.muscles[m]!.sets)}`).join("; ")
    : t("No muscles worked");
  return (
    <div className="tr-mmap-figures" data-still={reduced ? "true" : undefined} role="img" aria-label={label}>
      {([0, 1] as const).map((side) => (
        <figure key={side}>
          <svg viewBox={`0 0 ${FIGURE_W} ${FIGURE_H}`} aria-hidden="true">
            {shapes.filter((s) => s.side === side).map((shape) => {
              if (shape.body) return <path key={shape.key} className="tr-mmap-body" d={shape.d} />;
              const level = shape.muscle ? data.muscles[shape.muscle]?.level ?? 0 : 0;
              const distance = origin === "center"
                ? Math.hypot(shape.cx - FIGURE_W / 2, (shape.cy - 95) * 0.6) / 90
                : shape.cy / FIGURE_H;
              const delay = reduced ? 0 : Math.round(Math.min(1, distance) * SWEEP_MS);
              return (
                <g key={shape.key} className="tr-mmap-muscle" data-muscle={shape.muscle ?? undefined}
                  data-level={level} style={{ ["--d" as string]: `${delay}ms` }}>
                  <path className="tr-mmap-base" d={shape.d} />
                  {shape.muscle ? LEVELS.map((k) => (
                    <path key={k} className="tr-mmap-fill" data-fill={k} data-on={level === k ? "true" : undefined} d={shape.d} />
                  )) : null}
                </g>
              );
            })}
          </svg>
          <figcaption>{side ? t.ctx("muscle", "Back") : t("Front")}</figcaption>
        </figure>
      ))}
    </div>
  );
});

/** The workout summary's map: one workout, filling in as the summary opens. */
export function WorkoutMuscleMap({ session }: { session: WorkoutSession }) {
  const t = useT();
  const body = useFigureBody();
  const reduced = useReducedMotion();
  const data = useMemo(() => muscleMap([session], "workout"), [session]);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <>
      <MuscleFigures data={shown ? data : UNWORKED} body={body} reduced={reduced} origin="center" />
      <ul className="tr-mmap-legend" aria-label={t("Legend")}>
        {LEVEL_LABELS.map((label, level) => (
          <li key={label}><i data-level={level} aria-hidden="true" />{t(label)}</li>
        ))}
      </ul>
    </>
  );
}
