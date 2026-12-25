import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAlreadyShown } from "../motion/alreadyShown";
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
import type { MuscleGroup, WorkoutSession } from "../../lib/train/types";
import { loadProfile } from "../../lib/nutrientReference";
import { useReducedMotion } from "../motion/useReducedMotion";
import { MuscleInspector } from "./MuscleInspector";
import { CanvasSlot } from "../canvas/slot";
import { PillTabs } from "./PillTabs";
import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import { useTraining } from "./TrainingContext";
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
 * The figure follows the profile's sex (local only, never sent anywhere).
 *
 * Selection: every mapped muscle, worked or not, takes a tap or Enter/Space and
 * opens the inspector below the legend with its week and month shares. The
 * summary's map (WorkoutMuscleMap) stays a plain image. */

const LEVELS: readonly MuscleLevel[] = [1, 2, 3, 4];
export const UNWORKED: MuscleMapData = { scope: "week", workouts: 0, muscles: {}, ranking: [] };
/** The whole stagger, top to bottom. */
const SWEEP_MS = 300;

function dayLabel(day: string): string {
  return formatDate(new Date(day + "T12:00"), { weekday: "short", month: "short", day: "numeric" });
}

/** The figure for the local profile's sex. Read on device only; never sent to analytics. */
export function useFigureBody(): FigureBody {
  const [body] = useState<FigureBody>(() => {
    try {
      return figureBodyFor(loadProfile().profile.sex);
    } catch {
      return figureBodyFor(undefined);
    }
  });
  return body;
}

/** The figures mount once the tab switch has settled (idle, or after 600 ms),
 *  so a few hundred SVG paths never land in the frames that move the dock. */
export function useIdleReady(): boolean {
  // Under a finger the tab bar is not what moves them in, and the page has to be whole.
  const [ready, setReady] = useState(useAlreadyShown());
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
  return ready;
}

export function MuscleMapCard({ sessions, today }: { sessions: readonly WorkoutSession[]; today: string }) {
  const t = useT();
  const body = useFigureBody();
  const reduced = useReducedMotion();
  const workouts = useMemo(() => recentWorkouts(sessions), [sessions]);
  const [scope, setScope] = useState<MapScope>(() => (workouts.length ? "workout" : "week"));
  const [workoutId, setWorkoutId] = useState<string | null>(workouts[0]?.id ?? null);
  const [selected, setSelected] = useState<MuscleGroup | null>(null);

  // A finished or deleted workout changes the list: keep a valid pick, and
  // follow a newly finished workout while the map sits on the latest one.
  const latestId = workouts[0]?.id ?? null;
  const lastLatest = useRef(latestId);
  useEffect(() => {
    if (!workouts.some((w) => w.id === workoutId)) setWorkoutId(latestId);
    else if (latestId !== lastLatest.current && workoutId === lastLatest.current) setWorkoutId(latestId);
    lastLatest.current = latestId;
  }, [workouts, workoutId, latestId]);

  /** The inspector compares the picked muscle across the full week and month,
   *  independent of the scope on display. */
  const week = useMemo(() => muscleMapFor(sessions, "week", today), [sessions, today]);
  const month = useMemo(() => muscleMapFor(sessions, "month", today), [sessions, today]);
  const data = useMemo(() => {
    if (scope === "week") return week;
    if (scope === "month") return month;
    const workout = workouts.find((item) => item.id === workoutId);
    return muscleMap(workout ? [workout] : [], "workout");
  }, [scope, week, month, workouts, workoutId]);
  const selectMuscle = useCallback((muscle: MuscleGroup) => {
    haptic("selection");
    setSelected((current) => (current === muscle ? null : muscle));
  }, []);
  const host = useRef<HTMLElement>(null);
  const ready = useIdleReady();
  /** The muscles stay grey until the card is on screen, then fill in. */
  const [shown, setShown] = useState(useAlreadyShown());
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
        ? <MuscleFigures data={shown ? data : UNWORKED} body={body} reduced={reduced} origin={scope === "workout" ? "center" : "top"}
          selected={selected} onSelect={selectMuscle} />
        : <div className="tr-mmap-figures tr-mmap-figures-pending" aria-hidden="true" />}
      <ul className="tr-mmap-legend" aria-label={t("Legend")}>
        {LEVEL_LABELS.map((label, level) => (
          <li key={label}><i data-level={level} aria-hidden="true" />{t(label)}</li>
        ))}
      </ul>
      <MuscleInspector muscle={selected} week={week} month={month} onClose={() => setSelected(null)} />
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

/** The hub's small map: the week's figures and the muscles that worked most. Opens the full map. */
export function WeekMuscles({ sessions, onOpen }: { sessions: readonly WorkoutSession[]; onOpen: () => void }) {
  const t = useT();
  const body = useFigureBody();
  const reduced = useReducedMotion();
  const ready = useIdleReady();
  const data = useMemo(() => muscleMap(sessions, "week"), [sessions]);
  const [shown, setShown] = useState(useAlreadyShown());
  useEffect(() => {
    if (!ready) return undefined;
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
    return () => cancelAnimationFrame(raf);
  }, [ready]);
  return <button type="button" className="tr-week-muscles tr-mmap" data-testid="train-week-muscles" onClick={onOpen} aria-label={t("Muscle map")}>
    {ready ? <MuscleFigures data={shown ? data : UNWORKED} body={body} reduced={reduced}/>
      : <span className="tr-mmap-figures tr-mmap-figures-pending" aria-hidden="true"/>}
    <span className="tr-week-top">{data.ranking.length
      ? data.ranking.slice(0, 4).map(m => <span key={m}><span>{muscleName(m)}</span><small>{formatFocusSets(data.muscles[m]!.sets)}</small></span>)
      : <small>{t("Finish a workout and the muscles it worked light up here.")}</small>}</span>
  </button>;
}

/** The full map on its own page, from the hub's small one. */
export function MusclesPage() {
  const t = useT();
  const { data, today } = useTraining();
  const { back, route } = useTrainNav();
  return <div className="tr tr-page tr-history tr-muscles-page">
    <header className="tr-hist-head">
      <button type="button" className="tr-hist-back" onClick={() => back()}><Icon name="chevronLeft" size={20}/> {t("Train")}</button>
      <h1>{t("Muscle map")}</h1>
    </header>
    <div className="tr-scroll"><CanvasSlot screen="muscles" data={{ week: route.name === "muscles" ? route.week : undefined }}><MuscleMapCard sessions={data.sessions} today={today}/></CanvasSlot></div>
  </div>;
}

/** Front and back figures for a map. Also used on the workout summary.
 *  With `onSelect` every mapped muscle becomes a button (tap, Enter, Space);
 *  without it the figure stays a plain image, as on the workout summary. */
export const MuscleFigures = memo(function MuscleFigures({ data, body, reduced, origin = "top", selected = null, onSelect }: {
  data: MuscleMapData;
  body: FigureBody;
  reduced: boolean;
  origin?: "top" | "center";
  selected?: MuscleGroup | null;
  onSelect?: (muscle: MuscleGroup) => void;
}) {
  const t = useT();
  const shapes = figureShapes(body);
  const interactive = typeof onSelect === "function";
  const label = data.ranking.length
    ? data.ranking.map((m) => `${muscleName(m)} ${t(LEVEL_LABELS[data.muscles[m]!.level]).toLowerCase()}, ${formatFocusSets(data.muscles[m]!.sets)}`).join("; ")
    : t("No muscles worked");
  // One keyboard stop per muscle group. Every piece remains a touch target.
  const named = new Set<MuscleGroup>();
  const buttonLabel = (muscle: MuscleGroup, side: 0 | 1): string => {
    const load = data.muscles[muscle];
    const place = (side ? t.ctx("muscle", "Back") : t("Front")).toLowerCase();
    const level = t(LEVEL_LABELS[load?.level ?? 0]).toLowerCase();
    return load
      ? `${muscleName(muscle)}, ${place}, ${level}, ${formatFocusSets(load.sets)}`
      : `${muscleName(muscle)}, ${place}, ${level}`;
  };
  return (
    <div className="tr-mmap-figures" data-still={reduced ? "true" : undefined} role={interactive ? "group" : "img"} aria-label={label}>
      {([0, 1] as const).map((side) => (
        <figure key={side}>
          <svg viewBox={`0 0 ${FIGURE_W} ${FIGURE_H}`} aria-hidden={interactive ? undefined : "true"}>
            {shapes.filter((s) => s.side === side).map((shape) => {
              if (shape.body) return <path key={shape.key} className="tr-mmap-body" d={shape.d} />;
              const muscle = shape.muscle;
              const level = muscle ? data.muscles[muscle]?.level ?? 0 : 0;
              const distance = origin === "center"
                ? Math.hypot(shape.cx - FIGURE_W / 2, (shape.cy - 95) * 0.6) / 90
                : shape.cy / FIGURE_H;
              const delay = reduced ? 0 : Math.round(Math.min(1, distance) * SWEEP_MS);
              const picked = interactive && muscle !== null && selected === muscle;
              const selectable = interactive && muscle !== null;
              const first = selectable && !named.has(muscle);
              if (first) named.add(muscle);
              return (
                <g key={shape.key} className="tr-mmap-muscle" data-muscle={muscle ?? undefined}
                  data-level={level} data-selected={picked ? "true" : undefined}
                  style={{ ["--d" as string]: `${delay}ms` }}
                  role={first ? "button" : undefined}
                  tabIndex={first ? 0 : undefined}
                  aria-pressed={first ? picked : undefined}
                  aria-label={first && muscle ? buttonLabel(muscle, side) : undefined}
                  onClick={selectable && muscle && onSelect ? () => onSelect(muscle) : undefined}
                  onKeyDown={selectable && muscle && onSelect ? (event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onSelect(muscle);
                  } : undefined}>
                  <path className="tr-mmap-base" d={shape.d} />
                  {muscle ? LEVELS.map((k) => (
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
