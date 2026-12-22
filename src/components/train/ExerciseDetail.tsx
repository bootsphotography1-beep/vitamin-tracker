import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { msg, t, useT } from "../../i18n";
import { formatShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { EXERCISE_MEDIA, type ExerciseMediaEntry } from "../../lib/train/exerciseMedia";
import { muscleName } from "../../lib/train/muscleMap";
import { countedSets, liveSessions } from "../../lib/train/stats";
import type { Equipment, LoggedSet, MuscleGroup, WeightUnit } from "../../lib/train/types";
import { displayLoad, formatAmount, loggedInNote } from "../../lib/train/units";
import { byId } from "../../lib/train/workout";
import { Icon } from "../ui/Icon";
import { useReducedMotion } from "../motion/useReducedMotion";
import { mediaUrl } from "./ExerciseThumb";
import { TrainNavContext, useTrainNav } from "./nav";
import { useTraining } from "./TrainingContext";
import "./media.css";
import "./detail.css";

/** Equipment display names, keyed as in TrainSettings' EQUIPMENT_LABELS. */
const EQUIPMENT_LABELS: Record<Equipment, string> = {
  barbell: msg("Barbell"),
  dumbbell: msg("Dumbbell"),
  kettlebell: msg("Kettlebell"),
  cable: msg("Cable"),
  machine: msg("Machine"),
  "smith-machine": msg("Smith machine"),
  "ez-bar": msg("Ez bar"),
  "trap-bar": msg("Trap bar"),
  bench: msg("Bench"),
  "pull-up-bar": msg("Pull up bar"),
  band: msg("Band"),
  bodyweight: msg("Bodyweight"),
};

/** Muscle ids with a canonical label in muscleMap; anything else (corrupt stored
 *  custom exercises) falls back to the prettified id, as before. */
const KNOWN_MUSCLES = new Set<string>(["chest", "upper-back", "lats", "shoulders", "rear-delts", "biceps", "triceps", "forearms", "core", "quads", "hamstrings", "glutes", "calves", "adductors"]);

function pretty(value: string): string {
  const words = value.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function muscleLabel(m: MuscleGroup): string {
  return KNOWN_MUSCLES.has(m) ? muscleName(m) : pretty(m);
}

function equipmentLabel(e: Equipment): string {
  const label = EQUIPMENT_LABELS[e];
  return label === undefined ? pretty(e) : t(label);
}

function subtitle(primary: MuscleGroup[], equipment: Equipment[]): string {
  const firstEquipment = equipment[0] ? [equipmentLabel(equipment[0])] : [];
  return [...primary.map(muscleLabel), ...firstEquipment].join(" · ");
}

function setsForDisplay(sets: readonly LoggedSet[]): LoggedSet[] {
  const counted = countedSets(sets);
  return counted.length ? counted : sets.filter(s => s.reps > 0 || s.load);
}

function previousLine(sets: LoggedSet[], unit: WeightUnit): string {
  let unitShown = false;
  let anyApprox = false;
  const parts = sets.map(s => {
    if (!s.load) return String(s.reps);
    const shown = displayLoad(s.load, unit);
    if (shown.approx) anyApprox = true;
    const loadText = unitShown ? formatAmount(shown.amount) : shown.text.replace("≈", "");
    unitShown = true;
    return t("{load} × {reps}", { load: loadText, reps: s.reps });
  });
  return anyApprox ? t("≈ {list}", { list: parts.join(", ") }) : parts.join(", ");
}

function PauseIcon() {
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
    <rect x="2" y="2" width="3" height="10" rx="1.5" fill="currentColor"/>
    <rect x="9" y="2" width="3" height="10" rx="1.5" fill="currentColor"/>
  </svg>;
}

function ExerciseDemo({ media, name }: { media: ExerciseMediaEntry; name: string }) {
  const t = useT();
  const reduced = useReducedMotion();
  const { frames, durationMs } = media;
  const [playing, setPlaying] = useState(!reduced);
  const [scrubbed, setScrubbed] = useState(reduced);
  const [progress, setProgress] = useState(0);
  const [delayMs, setDelayMs] = useState(0);
  const [runId, setRunId] = useState(0);
  const progressRef = useRef(0);
  const wasPlayingRef = useRef(false);
  const scrubbingRef = useRef(false);

  const setP = (p: number) => { progressRef.current = p; setProgress(p); };

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const start = performance.now() - progressRef.current * durationMs;
    const tick = (now: number) => {
      setP(((now - start) % durationMs) / durationMs);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, durationMs, runId]);

  const frameIndex = Math.min(frames - 1, Math.floor(progress * frames));
  const manualX = frames > 1 ? (frameIndex / (frames - 1)) * 100 : 0;

  const resume = () => {
    setDelayMs(-progressRef.current * durationMs);
    setRunId(id => id + 1);
    setScrubbed(false);
    setPlaying(true);
  };

  const toggle = () => {
    haptic("selection");
    if (playing) setPlaying(false);
    else resume();
  };

  const scrubTo = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const frame = Math.min(frames - 1, Math.floor(ratio * frames));
    setP(frame / frames);
  };

  const onScrubStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    wasPlayingRef.current = playing;
    scrubbingRef.current = true;
    setScrubbed(true);
    setPlaying(false);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    scrubTo(e.clientX, e.currentTarget);
  };

  const onScrubMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current) scrubTo(e.clientX, e.currentTarget);
  };

  const onScrubEnd = () => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    if (wasPlayingRef.current) resume();
  };

  const onScrubKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step =frames > 0 ? 1 / frames : 0;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(1 - step, progress + step);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, progress - step);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = (frames - 1) / frames;
    if (next === null) return;
    e.preventDefault();
    haptic("selection");
    setScrubbed(true);
    setPlaying(false);
    setP(next);
  };

  const stripStyle: CSSProperties = scrubbed
    ? {
        backgroundImage: `url("${mediaUrl(media.strip)}")`,
        backgroundSize: `${frames * 100}% 100%`,
        backgroundPosition: `${manualX}% 50%`,
      }
    : {
        backgroundImage: `url("${mediaUrl(media.strip)}")`,
        backgroundSize: `${frames * 100}% 100%`,
        // jump-none lands on every frame exactly, first to last (0%..100% spans frames - 1 widths).
        animation: frames > 1 ? `tr-ex-strip ${durationMs}ms steps(${frames}, jump-none) infinite` : "none",
        animationPlayState: playing ? "running" : "paused",
        animationDelay: `${delayMs}ms`,
      };

  // Floor, so the elapsed time never reads past the total (2.879 s shows 2.8, not 2.9).
  const timeText = (Math.floor(progress * durationMs / 100) / 10).toFixed(1) + " / " + (durationMs / 1000).toFixed(2) + " s";

  return <div className="tr-ex-demo-card tr-card">
    <div className="tr-ex-media" aria-label={t("{name} demo", { name })} role="img">
      <div key={runId} className="tr-ex-strip" style={stripStyle} />
    </div>
    <div className="tr-ex-controls">
      <div className="tr-ex-scrub" role="slider" tabIndex={0} aria-label={t("Demo position")}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-valuetext={timeText}
        onPointerDown={onScrubStart} onPointerMove={onScrubMove} onPointerUp={onScrubEnd} onPointerCancel={onScrubEnd}
        onKeyDown={onScrubKey}>
        <span className="tr-ex-track">
          <span className="tr-ex-fill" style={{ transform: `scaleX(${progress})` }} />
          <span className="tr-ex-knob" style={{ left: `${progress * 100}%` }} />
        </span>
      </div>
      <span className="tr-ex-time">{timeText}</span>
      <button type="button" className="tr-ex-play" aria-label={playing ? t("Pause demo") : t("Play demo")} onClick={toggle}>
        {playing ? <PauseIcon /> : <Icon name="play" size={16} />}
      </button>
    </div>
  </div>;
}

export function ExerciseDetail({ exerciseId, embedded }: { exerciseId: string; embedded?: boolean }) {
  const t = useT();
  const { data } = useTraining();
  const nav = useContext(TrainNavContext);
  const exercise = byId.get(exerciseId);
  const media = EXERCISE_MEDIA[exerciseId];
  const unit = data.settings.unit;
  const custom = exerciseId.startsWith("custom-");
  const name = exercise ? (custom ? exercise.name : t(exercise.name)) : exerciseId.startsWith("hevy:") ? exerciseId.slice(5) : t("Exercise");
  const steps = media?.steps?.length ? media.steps : exercise?.cues ?? [];

  const previous = useMemo(() => {
    const rows: { date: string; note: string; count: number; text: string }[] = [];
    const sessions = liveSessions(data.sessions)
      .filter(s => s.exercises.some(e => e.exerciseId === exerciseId))
      .sort((a, b) => ((b.endedAt ?? b.date) < (a.endedAt ?? a.date) ? -1 : (b.endedAt ?? b.date) > (a.endedAt ?? a.date) ? 1 : 0));
    for (const session of sessions) {
      const found = session.exercises.find(e => e.exerciseId === exerciseId);
      if (!found) continue;
      const sets = setsForDisplay(found.sets);
      if (!sets.length) continue;
      const note = loggedInNote(sets.flatMap(s => s.load ? [s.load.unit] : []), unit);
      rows.push({ date: session.date, note, count: sets.length, text: previousLine(sets, unit) });
    }
    return rows;
  }, [data.sessions, exerciseId, unit, t]);

  return <div className="tr-ex-body">
    <h1>{name}</h1>
    {exercise ? <p className="tr-ex-subtitle">{subtitle(exercise.primary, exercise.equipment)}</p> : null}

    {media ? <ExerciseDemo media={media} name={name} /> : <div className="tr-ex-demo-card tr-card">
      <div className="tr-ex-media tr-ex-media-empty" aria-hidden="true"><span>{name.slice(0, 1)}</span></div>
    </div>}

    {steps.length ? <section className="tr-ex-card tr-card" aria-label={t("How to do it")}>
      <h2>{t("How to do it")}</h2>
      <ol className="tr-ex-steps">
        {steps.map((step, i) => <li key={i} className="tr-ex-step" style={{ animationDelay: `${i * 30}ms` }}>
          <span className="tr-ex-num" aria-hidden="true">{i + 1}</span>
          <span className="tr-ex-step-text">{custom ? step : t(step)}</span>
        </li>)}
      </ol>
    </section> : null}

    <section className="tr-ex-card tr-card" aria-label={t("Previous sessions")}>
      <h2>{t("Previous sessions")}</h2>
      {previous.length ? <div className="tr-ex-previous">
        {previous.map((row, i) => <div className="tr-ex-session" key={row.date + "-" + i}>
          <span className="tr-ex-session-left">
            <span className="tr-ex-session-date">{formatShort(row.date)}</span>
            <span className="tr-ex-session-meta">{t("{count, plural, one {# set} other {# sets}}", { count: row.count })}{row.note ? " · " + row.note : ""}</span>
          </span>
          <span className="tr-ex-session-sets">{row.text}</span>
        </div>)}
      </div> : <p className="tr-ex-empty">{t("No previous sessions yet · Log a set and your dates, weights and reps will appear here.")}</p>}
    </section>

    {embedded
      ? <span className="tr-ex-footer">{t("Open Exercises Dataset (CC BY 4.0) · see Acknowledgements")}</span>
      : <button type="button" className="tr-ex-footer" onClick={() => nav?.push({ name: "acknowledgements" })}>
          {t("Open Exercises Dataset (CC BY 4.0) · see Acknowledgements")}
        </button>}
  </div>;
}

export function ExerciseDetailPage() {
  const t = useT();
  const nav = useTrainNav();
  const id = nav.route.name === "exercise" ? nav.route.id : "";
  return <div className="tr tr-page tr-detail-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> {t("Back")}
    </button>
    <div className="tr-scroll">
      <ExerciseDetail exerciseId={id} />
    </div>
  </div>;
}
