import { useT } from "../../i18n";
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Icon } from "../ui/Icon";
import { InlineReveal } from "../motion/InlineReveal";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { usePresence } from "../motion/usePresence";
import { useTodayEditing } from "../../lib/todayEditing";
import { haptic } from "../../lib/haptics";
import { setVisibleInterval } from "../../lib/visibleInterval";
import { byId, canComplete, clock, completeSet, finishDraft, heartRateTarget, needsSetDetails, withRowHint, jump, liftTarget, rowHint, newLift, newRow, plans, restInput, type Draft, type Lift, type Row } from "../../lib/train/workout";
import { nextTarget } from "../../lib/train/progress";
import { reorderWorkout, workoutGroups } from "../../lib/train/workoutOrder";
import { useOrderMotion, WorkoutOrder } from "./WorkoutOrder";
import { useLiftDrag } from "./useLiftDrag";
import { useWorkoutRecords, WorkoutRecords } from "./WorkoutRecords";
import type { Exercise, ExerciseSlot, WorkoutSession } from "../../lib/train/types";
import { acceptHint, countedSets, hintForNewRow, withHints } from "../../lib/train/suggestions";
import { isStepUp } from "../../lib/train/nextHint";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { loadingForExercise, setExerciseLoading, setQuickSwap } from "../../lib/train/engines";
import { quickSwapIdeas, quickSwapSlotFor, quickSwapTarget, swapLift, unswapLift } from "../../lib/train/quickSwap";
import { adjustRest, REST_STEP, restProgress, secondsLeft, startRest } from "../../lib/train/rest";
import { playRestCue, preloadRestSounds, restStarted } from "../../lib/train/restSound";
import { unitLabel } from "../../lib/train/units";
import { Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import { ExercisePicker } from "./Exercises";
import { ExerciseDetail } from "./ExerciseDetail";
import { ExerciseThumb } from "./ExerciseThumb";
import { Odometer } from "../motion/Odometer";
import { SetNumber, SetTypeMenu } from "./SetType";
import { SwipeRow } from "./SwipeRow";
import { liftInUnit } from "./unitSwitchModel";
import { SetKeypad } from "./SetKeypad";
import { useListDrag } from "./useListDrag";
import { ExerciseMenu } from "./ExerciseMenu";
import { quickSwapAction } from "./QuickSwap";
import { LoadHelper } from "./LoadHelper";
import { useDiscardWorkout } from "./HubDock";
import "./workout.css";
import "./polish.css";
import "./heartRate.css";

type Panel = { type: "rest" | "set"; lift: Lift; row: Row } |
  { type: "notes" | "detail" | "swap" | "pain" | "backup"; lift: Lift } | { type: "add" | "order" };

/** Slot for an exercise added mid-workout: three planned sets at 90s rest. */
function addedSlot(exerciseId: string): ExerciseSlot {
  return { id: crypto.randomUUID(), exerciseId, role: "secondary", sets: 3,
    reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" };
}

/** One tap takes 15 seconds off the running rest or adds them. */
function RestStep({ delta, onAdjust }: { delta: number; onAdjust: (delta: number) => void }) {
  const t = useT();
  const seconds = Math.abs(delta);
  return <button type="button" className="tr-rest-step" onClick={() => onAdjust(delta)}
    aria-label={delta < 0 ? t("Take off {seconds} seconds", { seconds }) : t("Add {seconds} seconds", { seconds })}>
    {delta < 0 ? t("−{seconds}s", { seconds }) : t("+{seconds}s", { seconds })}
  </button>;
}

const setList = (bar: HTMLElement) => bar.parentElement?.querySelector<HTMLElement>(":scope > .tr-scroll");

/** The floating rest timer in the logger. It keeps its last reading while it leaves. */
function RestBar({ open, ended, left, onOpen, onAdjust }:
  { open: boolean; ended: boolean; left: number; onOpen: () => void; onAdjust: (delta: number) => void }) {
  const t = useT();
  const { mounted, phase, panelRef } = usePresence(open);
  const shown = useRef({ ended, left });
  const listDrag = useListDrag(setList);
  if (open) shown.current = { ended, left };
  if (!mounted) return null;
  const live = open && !ended;
  const step = (delta: number) => <span className="tr-rest-fold" {...(!live ? { inert: "" } : {})}><RestStep delta={delta} onAdjust={onAdjust}/></span>;
  return <div ref={panelRef} className="tr-glassbar" data-testid="workout-rest-bar" data-state={phase}
    data-live={!shown.current.ended} {...listDrag} {...(!open ? { inert: "" } : {})}>
    {step(-REST_STEP)}
    <button type="button" className="tr-glassbar-rest" aria-label={t("Rest countdown")} onClick={onOpen}>
      <Icon name="timer" size={16}/>{shown.current.ended ? t("Rest is up") : <Odometer value={clock(shown.current.left)}/>}</button>
    {step(REST_STEP)}
  </div>;
}

/** How wide a weight is, in digits: a point takes less than half of one. */
const cellChars = (value = "") => Math.max(1, value.replace(".", "").length + (value.includes(".") ? .45 : 0));

/** Notes save as they are typed, so closing the sheet or leaving the app never loses them. */
function NotesForm({ title, about, note, onSave, onDone }:
  { title: string; about?: string; note?: string; onSave: (note: string) => void; onDone: () => void }) {
  const t = useT();
  return <form onSubmit={e => { e.preventDefault(); onSave(String(new FormData(e.currentTarget).get("note")).trim()); onDone(); }}>
    <h2>{title}</h2>
    {about && <p>{about}</p>}
    <textarea name="note" aria-label={title} autoFocus defaultValue={note} maxLength={500} onChange={e => onSave(e.target.value)}/>
    <button className="tr-primary">{t("Done")}</button>
  </form>;
}

/** Big countdown for a row's rest (change 5): ring + digits, −15 s, Skip, +15 s, typed length, Start. */
function RestCountdown({ lift, row, timer, ended, onClose, onStart, onSkip, onAdjust, onApply }:
  { lift: Lift; row: Row; timer?: { id: string; endAt: number; seconds: number }; ended: boolean;
    onClose: () => void; onStart: (seconds: number, all: boolean) => void;
    onSkip: () => void; onAdjust: (delta: number) => void; onApply: (seconds: number, all: boolean, keepOpen?: boolean) => void }) {
  const t = useT();
  const exercise = byId.get(lift.slot.exerciseId);
  const exerciseName = exercise ? t(exercise.name) : "";
  const [value, type] = useState(() => clock(row.rest));
  const [same, toggle] = useState(true);
  const seconds = restInput(value);
  // A typed length applies on Done, Enter, or when the field loses focus (the keyboard's ✓).
  const applied = useRef(row.rest);
  const apply = (keepOpen: boolean) => {
    if (seconds === null || seconds === applied.current) return;
    applied.current = seconds;
    onApply(seconds, same, keepOpen);
  };
  const [localNow, setLocalNow] = useState(Date.now);
  const [easing, setEasing] = useState(false);
  const easeUntil = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!timer) return;
    return setVisibleInterval(() => {
      // Let the ring finish easing to an adjusted time before the clock moves it again.
      if (Date.now() < easeUntil.current) return;
      setEasing(false);
      setLocalNow(Date.now());
    }, 100, { hiddenMs: 1000 });
  }, [timer]);
  const adjust = (delta: number) => {
    easeUntil.current = Date.now() + 260;
    setEasing(true);
    setLocalNow(Date.now());
    onAdjust(delta);
  };
  useEffect(() => {
    if (!ended) return;
    const t = setTimeout(() => closeRef.current(), 1200);
    return () => clearTimeout(t);
  }, [ended]);
  const running = !!timer;
  const display = ended ? 0 : running ? secondsLeft(timer.endAt, localNow) : (seconds ?? row.rest);
  const progress = ended ? 0 : running ? restProgress(timer.endAt, timer.seconds, localNow) : 1;
  const r = 80, c = 2 * Math.PI * r;
  const index = lift.rows.indexOf(row);
  const live = running && !ended;
  return <div className="tr-rest-count" data-ended={ended} data-easing={easing}>
    <div className="tr-between tr-rest-top">
      <h2>{ended ? t("Rest is up") : t.ctx("workout", "Rest")}</h2>
      <button aria-label={t("Close rest countdown")} onClick={onClose}><Icon name="close" size={20}/></button>
    </div>
    <p>{t("{exercise} · after set {index}", { exercise: exerciseName, index: index + 1 })}</p>
    <div className="tr-rest-ring" aria-hidden="true">
      <svg viewBox="0 0 180 180">
        <circle className="tr-rest-track" cx="90" cy="90" r={r}/>
        <circle className="tr-rest-prog" cx="90" cy="90" r={r}
          strokeDasharray={c} strokeDashoffset={c * (1 - progress)}/>
      </svg>
      <div className="tr-rest-digits"><Odometer value={clock(display)} testId="rest-odometer"/></div>
    </div>
    <div className="tr-rest-actions" data-live={live} {...(ended ? { inert: "", "aria-hidden": true } : {})}>
      <span className="tr-rest-fold" {...(!live ? { inert: "" } : {})}><RestStep delta={-REST_STEP} onAdjust={adjust}/></span>
      {running || ended ? <button key="main" type="button" className="tr-secondary" onClick={onSkip}>{t("Skip rest")}</button>
        : <button key="main" type="button" className="tr-primary" disabled={seconds === null || seconds <= 0}
            onClick={() => { if (seconds !== null) onStart(seconds, same); }}>{t("Start rest")}</button>}
      <span className="tr-rest-fold" {...(!live ? { inert: "" } : {})}><RestStep delta={REST_STEP} onAdjust={adjust}/></span>
    </div>
    <form onSubmit={e => { e.preventDefault(); apply(true); onClose(); }}>
      <p className="tr-rest-len-label">{t("Rest length")}</p>
      <input aria-label={t("Rest length, minutes and seconds")} inputMode="numeric" className="tr-rest-input" value={value}
        onFocus={e => e.currentTarget.select()} onBlur={() => apply(true)} onChange={e => {
          const digits = e.target.value.replace(/\D/g, "").slice(-4);
          type(digits.length < 3 ? digits : digits.slice(0, -2) + ":" + digits.slice(-2));
        }}/>
      <button type="button" role="switch" aria-checked={same} className="tr-toggle" onClick={() => toggle(!same)}>
        {t("Same rest for every set of {exercise}", { exercise: exerciseName.toLowerCase() })}<i/></button>
      <InlineReveal>{seconds === null && <small role="status">{t("Use minutes and seconds, like 2:30.")}</small>}</InlineReveal>
      <div className="tr-between">
        <span/>
        <button className="tr-accent" disabled={seconds === null}>{t("Done")}</button>
      </div>
    </form>
  </div>;
}

function useMinimize(open: boolean, close: () => void) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const gestureMoved = useRef(false);
  const gesture = useRef({ origin: 0, last: 0, time: 0, velocity: 0, drag: 0, moving: false });
  const initialized = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    const g = gesture.current;
    if (!initialized.current) {
      initialized.current = true;
      if (!open) g.drag = el.offsetHeight - 143;
      else el.animate(reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: "translateY(100%)" }, { transform: "none" }],
        { duration: reduced ? 160 : 500, easing: "cubic-bezier(.32,.72,0,1)" });
      return;
    }
    const h = el.offsetHeight;
    const end = h - 143;
    const animation = el.getAnimations()[0];
    const start = getComputedStyle(el);
    const from = { transform: start.transform, opacity: start.opacity, borderRadius: start.borderRadius };
    if (animation) g.drag = el.getBoundingClientRect().top;
    else {
      from.opacity = open ? "0" : "1";
      from.transform = open ? "translateY(" + end + "px) scale(.87,.07)" : "translateY(" + g.drag + "px)";
    }
    el.getAnimations().forEach(a => a.cancel());
    el.style.transform = "";
    const distance = open ? 0 : end;
    const delta = distance - g.drag;
    const v = Math.max(-2, Math.min(3, g.velocity));
    const frames: Keyframe[] = [];
    // Damped spring sampled once, then run on WebKit’s compositor.
    for (let i = 0; i <= 30; i++) {
      const t = i / 60;
      const progress = i === 30 ? 1 : 1 - Math.exp(-14 * t) * (Math.cos(11 * t) + (14 - v * 1000 / (delta || h)) / 11 * Math.sin(11 * t));
      const y = g.drag + delta * progress;
      const f = Math.max(0, Math.min(1, y / end));
      frames.push({ transform: "translateY(" + y + "px) scale(" + (1 - f * .13) + "," + (1 - f * .93) + ")",
        opacity: Math.min(1, (1 - f) * 5), borderRadius: f * 42 + "px" });
    }
    frames[0] = from;
    el.animate(reduced ? [{ opacity: from.opacity }, { opacity: open ? 1 : 0 }] : frames,
      { duration: reduced ? 160 : 500, easing: "linear" });
    g.drag = distance; g.velocity = 0;
  }, [open, reduced]);
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    const el = ref.current!, g = gesture.current;
    const current = el.getBoundingClientRect().top;
    el.getAnimations().forEach(a => a.cancel());
    gestureMoved.current = false;
    g.origin = e.clientY - current; g.last = e.clientY; g.time = e.timeStamp; g.velocity = 0; g.moving = true; g.drag = current;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g.moving) return;
    g.velocity = (e.clientY - g.last) / Math.max(1, e.timeStamp - g.time);
    g.last = e.clientY; g.time = e.timeStamp;
    g.drag = Math.max(0, e.clientY - g.origin);
    if (g.drag > 5) gestureMoved.current = true;
    if (!reduced) ref.current!.style.transform = "translateY(" + g.drag + "px)";
  };
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current, el = ref.current!;
    if (!g.moving) return;
    g.moving = false;
    if (e.type !== "pointercancel" && (g.drag > el.offsetHeight * .4 || (g.velocity > .6 && e.timeStamp - g.time < 90))) close();
    else {
      const from = el.style.transform;
      el.style.transform = "";
      if (!reduced && from) el.animate([{ transform: from }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(.22,1,.36,1)" });
      g.drag = 0; g.velocity = 0;
    }
  };
  return { ref, gestureMoved, handle: { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up } };
}

type FinishOutcome = { session: WorkoutSession } | { row: Row } | { add: true } | null;

export function Workout({ draft: d }: { draft: Draft }) {
  const t = useT();
  const { data, setData, premium, coaching, page, show, heartRateMessage } = useTraining();
  const { showUndoToast, dismissUndoToast } = useUndoToast();
  const [now, tick] = useState(Date.now);
  const [panel, present] = useState<Panel>();
  const [invalid, mark] = useState("");
  const [accepted, setAccepted] = useState("");
  const [restEndedFor, setRestEndedFor] = useState("");
  // Visual-exit snapshot: the data is already updated when this is set; the
  // ghost is rendered non-interactive purely for the eased collapse.
  const [leaving, setLeaving] = useState<{ lift: Lift; row?: Row; liftIndex: number; rowIndex: number } | null>(null);
  const removingRef = useRef<Set<string>>(new Set());
  const leaveTimer = useRef<number | undefined>(undefined);
  const finishingRef = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const groups = workoutGroups(d.lifts);
  const open = page === "logger";
  const reduce = useReducedMotion();
  const captureOrder = useOrderMotion(reduce);
  const workoutRecords = useWorkoutRecords(d, data.sessions);
  // Today edit mode hides the floating bar so it never collides with the edit
  // bar or hint; it slides out and comes back when editing ends.
  const editingToday = useTodayEditing();
  const bubble = usePresence<HTMLDivElement>(!editingToday);
  const minimize = () => { haptic("light"); (document.activeElement as HTMLElement)?.blur(); show(null); };
  const { ref, handle, gestureMoved } = useMinimize(open, minimize);
  const [swiped, setSwiped] = useState("");
  const timer = d.timer;
  const left = timer ? secondsLeft(timer.endAt, now) : 0;
  const elapsed = clock(Math.floor((now - d.start) / 1000));
  const rows = d.lifts.flatMap(l => l.rows);
  const sub = t("{elapsed}  ·  {done} of {total} sets", { elapsed, done: countedSets(d), total: rows.length });
  const tier = premium ? t("Premium") : t("Free");
  const restText = restEndedFor ? t("  ·  rest is up") : left ? t("  ·  rest {time}", { time: clock(left) }) : "";
  const activeLift = data.settings.heartRate && heartRateTarget(d)?.lift;
  // Every mutation applies to the latest draft inside the updater, guarded by
  // draft id: a batched HR auto-log, timer change, delete or discard lands
  // first and this edit builds on it — or no-ops when that draft is gone.
  const save = (update: (draft: Draft) => Draft) => setData(old => {
    const draft = old.draft;
    if (!draft || draft.id !== d.id) return old;
    return { ...old, draft: update(draft) };
  });
  const patch = (lift: Lift, update: (latest: Lift) => Partial<Lift>) =>
    save(draft => draft.lifts.some(l => l.id === lift.id)
      ? { ...draft, lifts: draft.lifts.map(l => l.id === lift.id ? { ...l, ...update(l) } : l) }
      : draft);
  /** New numbers for a set. A logged set stays logged, with the time and the rest it already has. */
  const edit = (l: Lift, row: Row, update: Partial<Row>) => {
    if (invalid === row.id) mark("");
    save(draft => {
      const lift = draft.lifts.find(a => a.id === l.id);
      if (!lift?.rows.some(r => r.id === row.id)) return draft;
      return { ...draft, activeLiftId: l.id, lifts: draft.lifts.map(a => a.id === l.id ? { ...a,
        rows: a.rows.map(r => r.id === row.id ? { ...r, ...update } : r) } : a) };
    });
  };
  /** What a set held when its field was tapped. */
  const tapped = useRef<Row>();
  /** A logged set needs its numbers: one left empty or at zero goes back to what it was. */
  const leave = (l: Lift, r: Row, exercise: Exercise, key: "weight" | "reps") => {
    const before = tapped.current;
    if (!r.done || before?.id !== r.id || !before[key] || canComplete(r, exercise, r.unit ?? d.unit)) return;
    edit(l, r, key === "weight" ? { weight: before.weight, unit: before.unit } : { reps: before.reps });
  };

  // The exercise menu hangs from the "..." it was opened with; the anchor outlives the close, so it can fold back.
  const [menu, setMenu] = useState<{ liftId: string; anchor: HTMLElement }>();
  const [menuOpen, setMenuOpen] = useState(false);
  const moveLift = (id: string, target: string) => save(draft => reorderWorkout(draft, id, target));
  const dragging = useLiftDrag(scroll, groups, open && !leaving && !panel && !menuOpen, captureOrder, moveLift);
  const openPanel = (p: Panel) => { haptic("medium"); present(p); };
  useEffect(() => {
    const refresh = () => tick(Date.now());
    return setVisibleInterval(refresh, timer ? 200 : 500, { hiddenMs: 1000 });
  }, [timer]);
  const { restTimerSound: restSound, restTimerTone: restTone, restTimerVolume: restVolume } = data.settings;
  useEffect(() => {
    if (open) preloadRestSounds(restSound, restTone);
  }, [open, restSound, restTone]);
  useEffect(() => {
    if (timer && !left) {
      if (Math.abs(Date.now() - timer.endAt) < 1500) setRestEndedFor(timer.id);
      setData(old => old.draft?.timer === timer ? { ...old, draft: { ...old.draft, timer: undefined } } : old);
    }
  }, [left, timer, setData]);
  useEffect(() => {
    if (!restEndedFor) return;
    const t = setTimeout(() => setRestEndedFor(""), 1200);
    return () => clearTimeout(t);
  }, [restEndedFor]);
  // The exit timer is scoped to this component: it never fires after unmount.
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  const highlight = (r: Row) => {
    const el = document.getElementById(r.id), scroller = scroll.current;
    if (!el || !scroller) { mark(r.id); return; }
    const start = scroller.scrollTop;
    const diff = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight * .45;
    const time = performance.now();
    // A finger on the list takes over.
    let held = false;
    scroller.addEventListener("touchstart", () => { held = true; }, { once: true, passive: true });
    const frame = (t: number) => {
      if (held) { mark(r.id); return; }
      const p = reduce ? 1 : Math.min(1, (t - time) / 300);
      scroller.scrollTop = start + diff * (p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
      if (p < 1) requestAnimationFrame(frame);
      else mark(r.id);
    };
    requestAnimationFrame(frame);
  };
  // Outcome of the finish updater, consumed by the layout effect below.
  // Effects stay outside the updater, and the summary only follows an
  // accepted finish.
  const finishOutcome = useRef<FinishOutcome>(null);
  const finish = () => {
    if (finishingRef.current) return;
    finishOutcome.current = null;
    // Decide inside the updater, on a transition lane: any HR auto-log,
    // edit or delete batched ahead of this tap commits first, so the
    // updater decides against their draft, not this render's snapshot.
    startTransition(() => {
      setData(old => {
        const draft = old.draft;
        // A batched discard or a different draft wins: no session, no summary.
        if (!draft || draft.id !== d.id) return old;
        // A concurrent finish already recorded this draft's session.
        if (old.sessions.some(s => s.id === draft.id)) return old;
        const session = finishDraft(draft);
        if (!session) {
          const missing = draft.lifts.map(l => l.rows.find(r => needsSetDetails(draft, l, r))).find(Boolean);
          finishOutcome.current = missing ? { row: missing } : { add: true };
          // Fresh identity so the commit lets the effect below react.
          return { ...old };
        }
        finishOutcome.current = { session };
        const plan = plans.find(p => p.id === draft.programId);
        const resets = { ...old.resets };
        if (coaching) for (const l of draft.lifts) {
          const id = l.slot.exerciseId;
          if (nextTarget(l.slot, old.sessions, jump(byId.get(id)!, old.settings), draft.unit, resets[id] ?? 0).reason === "reset") resets[id] = (resets[id] ?? 0) + 1;
        }
        // The draft itself is cleared by the effect below, once the session
        // is committed and the summary can fire from a still-mounted logger.
        return { ...old, resets, sessions: [...old.sessions, session],
          day: plan ? (old.day + 1) % plan.days.length : old.day };
      });
    });
  };
  // React to the committed finish outcome; verify it against the latest data
  // so an outcome from a render that never committed never fires late.
  useLayoutEffect(() => {
    const outcome = finishOutcome.current;
    if (!outcome) return;
    finishOutcome.current = null;
    if ("session" in outcome) {
      if (!data.sessions.some(s => s.id === outcome.session.id)) return;
      // One recorded finish per tap burst: a second tap inside 500 ms no-ops.
      finishingRef.current = true;
      window.setTimeout(() => { finishingRef.current = false; }, 500);
      dismissUndoToast();
      show("summary"); haptic("success");
      setData(old => old.draft?.id === outcome.session.id && old.sessions.some(s => s.id === outcome.session.id)
        ? { ...old, draft: undefined } : old);
    } else if ("row" in outcome) {
      const draft = data.draft;
      const lift = draft?.lifts.find(l => l.rows.some(r => r.id === outcome.row.id));
      const row = lift?.rows.find(r => r.id === outcome.row.id);
      if (!draft || !lift || !row || !needsSetDetails(draft, lift, row)) return;
      highlight(outcome.row);
    } else {
      const draft = data.draft;
      if (!draft || finishDraft(draft) !== null) return;
      const missing = draft.lifts.map(l => l.rows.find(r => needsSetDetails(draft, l, r))).find(Boolean);
      if (missing) return;
      present({ type: "add" });
    }
  }, [data, show]);
  // Discard lives on the minimized bubble's X and the hub's dock card (change 4): instant, Undo toast.
  const discardWorkout = useDiscardWorkout();
  const discard = () => discardWorkout(d);
  const remove = (l: Lift, row?: Row) => {
    const targetId = row ? row.id : l.id;
    // Guard against a double-tap landing before the re-render: the setData
    // updater below also re-checks, so data stays correct either way.
    if (removingRef.current.has(targetId)) return;
    removingRef.current.add(targetId);
    window.setTimeout(() => removingRef.current.delete(targetId), 50);
    haptic("warning");
    const draftId = d.id;
    // Snapshot from the current draft for the ghost render and Undo.
    const liftIndex = d.lifts.findIndex(a => a.id === l.id);
    if (liftIndex < 0) return;
    const currentLift = d.lifts[liftIndex];
    const unitThen = d.unit;
    let currentRow: Row | undefined;
    let rowIndex = -1;
    let whole = !row;
    if (row) {
      rowIndex = currentLift.rows.findIndex(r => r.id === row.id);
      if (rowIndex < 0) return;
      currentRow = currentLift.rows[rowIndex];
      whole = currentLift.rows.length === 1;
    }
    // Apply the deletion to the latest draft immediately — no delay, so Finish,
    // further deletes and edits always see the current state. The updater
    // re-finds by id and no-ops if the target is already gone.
    setData(old => {
      const draft = old.draft;
      if (!draft || draft.id !== draftId) return old;
      const li = draft.lifts.findIndex(a => a.id === l.id);
      if (li < 0) return old;
      const cur = draft.lifts[li];
      let lifts: Lift[];
      if (row) {
        const ri = cur.rows.findIndex(r => r.id === row.id);
        if (ri < 0) return old;
        const keep = cur.rows.filter(r => r.id !== row.id);
        lifts = keep.length === 0
          ? draft.lifts.filter((_, i) => i !== li)
          : draft.lifts.map((a, i) => i === li ? { ...a, rows: keep } : a);
      } else {
        lifts = draft.lifts.filter((_, i) => i !== li);
      }
      const t = draft.timer;
      return { ...old, draft: { ...draft, lifts, timer: t && lifts.some(a => a.rows.some(r => r.id === t.id)) ? t : undefined } };
    });
    present(undefined);
    // Visual exit only: keep a non-interactive ghost for the eased collapse.
    // The data is already updated; this snapshot is never read for logic.
    // Deleting the final row removes the whole lift, so the ghost is the lift
    // itself and the parent collapses with it; a row exit ghosts just the row.
    if (!reduce) {
      // One exit at a time: a previous exit's timer must never clear this one.
      window.clearTimeout(leaveTimer.current);
      setLeaving({ lift: currentLift, row: whole ? undefined : currentRow, liftIndex, rowIndex: whole ? -1 : rowIndex });
      leaveTimer.current = window.setTimeout(() => { leaveTimer.current = undefined; setLeaving(null); }, 230);
    }
    showUndoToast({ variant: "train", message: whole ? t("Exercise removed") : t("Set removed"), durationMs: 6000, onUndo: () => {
      haptic("light");
      // Undo can land inside the exit window: drop the ghost and disarm its
      // timer at once so the restored row is interactive immediately.
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = undefined;
      setLeaving(null);
      setData(old => {
        if (!old.draft || old.draft.id !== draftId) return old;
        const lifts = [...old.draft.lifts];
        // The unit may have been changed in Settings since the removal.
        const back = unitThen === old.draft.unit ? currentLift : liftInUnit(currentLift, unitThen, old.draft.unit);
        if (whole) {
          if (lifts.some(a => a.id === currentLift.id)) return old;
          lifts.splice(Math.min(liftIndex, lifts.length), 0, back);
        } else if (currentRow) {
          const i = lifts.findIndex(a => a.id === currentLift.id);
          if (i < 0) return old;
          if (lifts[i].rows.some(r => r.id === currentRow.id)) return old;
          const rows = [...lifts[i].rows];
          rows.splice(Math.min(rowIndex, rows.length), 0, back.rows.find(r => r.id === currentRow.id) ?? currentRow);
          lifts[i] = { ...lifts[i], rows };
        }
        return { ...old, draft: { ...old.draft, lifts } };
      });
    } });
  };
  function check(l: Lift, r: Row, exercise: Exercise) {
    // The leaving ghost renders inert; ignore any stray activation of a row
    // that is no longer part of the real draft.
    if (!d.lifts.some(a => a.id === l.id && a.rows.some(x => x.id === r.id))) return;
    if (r.done) {
      haptic("light");
      mark("");
      save(draft => {
        const lift = draft.lifts.find(a => a.id === l.id);
        if (!lift || !lift.rows.some(x => x.id === r.id)) return draft;
        return { ...draft, timer: draft.timer?.id === r.id ? undefined : draft.timer,
          lifts: draft.lifts.map(a => a.id === l.id ? { ...a, rows: a.rows.map(b => b.id === r.id ? { ...b, done: undefined, autoLogged: undefined } : b) } : a) };
      });
      return;
    }
    const acceptedRow = acceptHint(withRowHint(data, d, l, r));
    if (!canComplete(acceptedRow, exercise, acceptedRow.unit ?? d.unit)) { highlight(r); return; }
    const at = Date.now(); tick(at); mark("");
    setData(old => {
      const draft = old.draft;
      const lift = draft?.lifts.find(a => a.id === l.id);
      const row = lift?.rows.find(x => x.id === r.id);
      // A batched HR auto-log or delete already settled this row: keep theirs.
      if (!draft || !lift || !row || row.done) return old;
      const accepted = acceptHint(withRowHint(old, draft, lift, row));
      if (!canComplete(accepted, exercise, accepted.unit ?? draft.unit)) return old;
      return { ...old, draft: completeSet(draft, lift, accepted, at) };
    });
    setRestEndedFor("");
    setAccepted(r.id);
    setTimeout(() => setAccepted(cur => cur === r.id ? "" : cur), 220);
    // One haptic per tap: the set's success buzz also marks the rest start.
    haptic("success");
  }
  /** The pad's Done logs the set it was typed in, as its check would. Nothing to log yet: it only closes the pad. */
  const logFromPad = (input: HTMLInputElement) => {
    const id = input.closest(".tr-set")?.id;
    const lift = d.lifts.find(l => l.rows.some(r => r.id === id));
    const row = lift?.rows.find(r => r.id === id);
    if (!lift || !row || row.done || !(row.weight || row.reps)) return false;
    const exercise = byId.get(lift.slot.exerciseId)!;
    const entered = acceptHint(withRowHint(data, d, lift, row));
    if (!canComplete(entered, exercise, entered.unit ?? d.unit)) return false;
    check(lift, row, exercise);
    return true;
  };
  const close = () => present(undefined);
  /** Put another exercise on the card, straight away, with a way back. */
  const quickSwap = (l: Lift, id: string) => {
    const replacement = withHints(newLift(id, l.slot), data.sessions, d.unit, { sourceSessionId: d.sourceSessionId });
    const unitThen = d.unit;
    save(draft => swapLift(draft, l.id, replacement));
    showUndoToast({ variant: "train", message: t("Swapped to {exercise}", { exercise: exerciseLabel(id) }), durationMs: 6000, onUndo: () => {
      haptic("light");
      save(draft => unswapLift(draft, unitThen === draft.unit ? l : liftInUnit(l, unitThen, draft.unit), replacement.id));
    } });
  };
  const saveQuickSwap = (l: Lift, id: string) => {
    const slot = quickSwapSlotFor(data, d, l);
    const before = data.quickSwapBySlot;
    setData(old => setQuickSwap(old, slot, id));
    haptic("success");
    showUndoToast({ variant: "train", message: t("Quick swap saved"), durationMs: 5000,
      onUndo: () => { haptic("light"); setData(old => ({ ...old, quickSwapBySlot: before })); } });
  };
  const menuLift = menu ? d.lifts.find(l => l.id === menu.liftId) : undefined;
  const menuExercise = menuLift && byId.get(menuLift.slot.exerciseId);
  const selected = panel && "lift" in panel ? d.lifts.find(l => l.id === panel.lift.id) : undefined;

  const restRowId = timer?.id || restEndedFor;
  const openRestFor = (rowId: string) => {
    for (const l of d.lifts) {
      const r = l.rows.find(x => x.id === rowId);
      if (r) { openPanel({ type: "rest", lift: l, row: r }); return; }
    }
  };
  /** The new end reaches the lock-screen alert and the Live Activity through the draft. */
  const adjust = (delta: number) => {
    if (!timer) return;
    const at = Date.now();
    if (!adjustRest(timer, delta, at)) {
      setRestEndedFor(timer.id);
      // Shortening to zero removes the timer before the cue hook can see
      // zero. A naturally expired rest is already handled by that hook.
      if (timer.endAt > at) playRestCue("bell", restSound, restTone, restVolume);
    } else haptic("light");
    save(draft => draft.timer?.id === timer.id ? { ...draft, timer: adjustRest(draft.timer, delta, at) } : draft);
    tick(at);
  };
  const applyRestLength = (lift: Lift, row: Row, seconds: number, all: boolean, start: boolean, keepOpen = false) => {
    const at = Date.now();
    if (start) {
      const t = startRest(row.id, seconds, at);
      const exercise = byId.get(lift.slot.exerciseId)!;
      // Rest follows a set, so starting it logs the set. Without numbers there is none: show which are missing.
      const enter = (from: Pick<typeof data, "sessions" | "settings" | "resets">, draft: Draft, l: Lift, r: Row) => {
        const entered = acceptHint(withRowHint(from, draft, l, r));
        return canComplete(entered, exercise, entered.unit ?? draft.unit) ? entered : undefined;
      };
      if (!row.done && !enter(data, d, lift, row)) { close(); highlight(row); return; }
      save(draft => {
        const target = draft.lifts.find(l => l.id === lift.id);
        if (!target || !target.rows.some(r => r.id === row.id)) return draft;
        const rows = target.rows.map(r => all || r.id === row.id ? { ...r, rest: seconds } : r);
        const next = { ...draft, lifts: draft.lifts.map(l => l.id === lift.id ? { ...l, rows } : l), timer: t };
        const current = rows.find(r => r.id === row.id)!;
        const entered = current.done ? undefined : enter(data, draft, target, current);
        return entered ? completeSet(next, target, entered, at) : next;
      });
      setRestEndedFor("");
      if (!row.done) haptic("success");
      else if (t) restStarted();
      tick(at);
      return;
    }
    // Effects read the render snapshot; the data update re-derives everything
    // from the latest draft so a batched timer change is never overwritten.
    const affected = !!timer && lift.rows.some(r => r.id === timer.id) && (all || timer.id === row.id);
    save(draft => {
      const target = draft.lifts.find(l => l.id === lift.id);
      if (!target || !target.rows.some(r => r.id === row.id)) return draft;
      const rows = target.rows.map(r => all || r.id === row.id ? { ...r, rest: seconds } : r);
      const live = !!draft.timer && target.rows.some(r => r.id === draft.timer!.id) && (all || draft.timer!.id === row.id);
      return { ...draft, lifts: draft.lifts.map(l => l.id === lift.id ? { ...l, rows } : l),
        timer: live ? startRest(draft.timer!.id, seconds, at) : draft.timer };
    });
    if (affected) setRestEndedFor("");
    tick(at);
    if (!affected && !keepOpen) close();
  };
  // Merge the leaving ghost into the render list (visual exit only; the data
  // already reflects the deletion). The ghost renders non-interactive.
  const displayLifts = (() => {
    if (!leaving) return d.lifts;
    const lifts = [...d.lifts];
    const li = lifts.findIndex(l => l.id === leaving.lift.id);
    if (li < 0) {
      lifts.splice(Math.min(leaving.liftIndex, lifts.length), 0, leaving.lift);
      return lifts;
    }
    if (leaving.row && !lifts[li].rows.some(r => r.id === leaving.row!.id)) {
      const rows = [...lifts[li].rows];
      rows.splice(Math.min(leaving.rowIndex, rows.length), 0, leaving.row);
      lifts[li] = { ...lifts[li], rows };
    }
    return lifts;
  })();
  return <>
    {!page && bubble.mounted && <div ref={bubble.panelRef} data-state={bubble.phase} className="tr tr-bubble">
      <button type="button" className="tr-bubble-main" onClick={() => { haptic("light"); show("logger"); }}>
        <span className="tr-tile"><Icon name="train"/></span>
        <span>{t("Workout in progress · {tier}", { tier })}<small>{d.name} · {elapsed}</small></span>
        <Icon name="chevronUp"/>
      </button>
      {restRowId && <button type="button" className="tr-bubble-rest" aria-label={t("Rest countdown")}
        onClick={() => openRestFor(restRowId)}>
        <Icon name="timer" size={16}/>{restEndedFor ? t("Rest is up") : <Odometer value={clock(left)}/>}</button>}
      <button type="button" className="tr-bubble-x" aria-label={t("Discard workout")}
        onClick={e => { e.stopPropagation(); discard(); }}><Icon name="close" size={20}/></button>
    </div>}
    <div ref={ref} className="tr tr-full tr-logger" role="dialog" aria-modal="true" aria-label={t("Workout")} data-open={open} {...(!open ? { inert: "" } : {})}>
      <div className="tr-header">
        <button className="tr-grab" aria-label={t("Minimize workout")} {...handle} onClick={e => { if (e.detail === 0 || !gestureMoved.current) minimize(); }}/>
        <button aria-label={t("Minimize")} onClick={minimize}><Icon name="chevronDown" size={24}/></button>
        <div><strong>{d.name} · {tier}</strong><small>{sub}{restText}{heartRateMessage && <span className="tr-hr-status" role="status">{heartRateMessage}</span>}</small></div>
        <button className="tr-primary" onClick={finish}>{t("Finish")}</button>
      </div>
      <div className="tr-logger-tools">
        <InlineReveal>{groups.length > 1 &&
          <button className="tr-accent tr-order-open" type="button" aria-haspopup="dialog"
            aria-label={t("Reorder exercises")} onClick={() => { setSwiped(""); openPanel({ type: "order" }); }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4"/>
            </svg>
            {t("Reorder")}
          </button>}
        </InlineReveal>
        <div className="tr-pr-slot"><WorkoutRecords key={d.id} result={workoutRecords} open={open}/></div>
      </div>
      <div className="tr-scroll" ref={scroll} data-dragging={dragging || undefined}>
        {displayLifts.map(l => {
          // Every handler, label and hint reads the latest real lift; the
          // display snapshot exists only for the exit visual and renders
          // inert. A lift absent from the draft is a whole-lift ghost
          // (explicit remove, or deletion of its final row).
          const real = d.lifts.find(x => x.id === l.id);
          const liftLeaving = !real;
          const live = real ?? l;
          const exercise = byId.get(live.slot.exerciseId)!;
          const exerciseName = t(exercise.name);
          const target = liftTarget(data, d, live);
          // The next target stays until this lift has a number of its own.
          const untouched = live.rows.every(r => !r.done && !r.weight && !r.reps);
          const step = untouched && !coaching ? live.rows.map(r => ({ last: rowHint(data, d, live, r, null), next: rowHint(data, d, live, r, target) }))
            .find(h => isStepUp(h.last, h.next))?.next : undefined;
          // The set being worked on decides the plates.
          const current = live.rows.find(r => !r.done) ?? live.rows.at(-1);
          const currentHint = current && rowHint(data, d, live, current, target);
          const load = current?.weight ? { amount: +current.weight, unit: current.unit ?? d.unit }
            : currentHint?.weight ? { amount: +currentHint.weight, unit: currentHint.unit } : null;
          const body = exercise.loadKind === "bodyweight";
          const hrActive = !!real && !!activeLift && activeLift.id === real.id;
          // The leaving row is merged into the display list for the collapse
          // visual only; it is never part of the real lift's rows.
          const leavingRow = leaving?.row;
          const ghostRow = real && leaving && leavingRow && leaving.lift.id === l.id && !real.rows.some(x => x.id === leavingRow.id)
            ? leavingRow : undefined;
          return <div key={l.id} className="tr-collapse" data-lift-id={l.id} data-open={!liftLeaving}
            data-leaving={liftLeaving || undefined} {...(liftLeaving ? { inert: "", "aria-hidden": true } : {})}><div>
          <section className="tr-card tr-lift">
            <div className="tr-lift-head">
              <ExerciseThumb exerciseId={exercise.id} size={38}/>
              <div className="tr-lift-head-text">
                <button className="tr-title" onClick={() => openPanel({ type: "detail", lift: live })}>{exerciseName}</button>
                <InlineReveal>{step && <p className="tr-next" data-testid="next-target">{step.weight
                  ? t("Next {amount} {unit} × {reps}", { amount: step.weight, unit: unitLabel(step.unit), reps: step.reps })
                  : t("Next {reps} reps", { reps: step.reps })}</p>}</InlineReveal>
              </div>
              {data.settings.heartRate && <button type="button" className="tr-hr-target"
                disabled={!live.rows.some(r => r.kind === "working" && !r.done)}
                aria-label={t("Auto-log sets for {exercise}", { exercise: exerciseName })} aria-pressed={hrActive}
                onClick={() => { haptic("selection"); save(draft => draft.lifts.some(l => l.id === live.id) ? { ...draft, activeLiftId: live.id } : draft); }}>
                <Icon name="heart" size={20} filled={hrActive}/>
              </button>}
              <button aria-label={t("Options for {exercise}", { exercise: exerciseName })} 
                aria-haspopup="menu" aria-expanded={menuOpen && menu?.liftId === live.id}
                onClick={e => { haptic("light"); setSwiped(""); setMenu({ liftId: live.id, anchor: e.currentTarget }); setMenuOpen(true); }}><Icon name="more"/></button>
            </div>
            {/* The lifter's own note, read before the first set. Tap it to edit. */}
            <div className="tr-lift-note-slot"><InlineReveal>{live.note?.trim() && <button type="button" className="tr-lift-note"
              onClick={() => openPanel({ type: "notes", lift: live })}>{live.note.trim()}</button>}</InlineReveal></div>
            <div className="tr-set tr-label"><span>{t.ctx("workout", "Set")}</span><span>{t("Weight")}</span><span>{t("Reps")}</span><span>{t.ctx("workout", "Rest")}</span><Icon name="check" size={16}/></div>
            {l.rows.map((r, i) => {
              // The display list can include the leaving ghost row; labels,
              // hints and handlers always use the latest real lift positions.
              const isGhost = !!ghostRow && r.id === ghostRow.id;
              const liveIndex = isGhost ? (leaving?.rowIndex ?? i) : real ? real.rows.findIndex(x => x.id === r.id) : i;
              const hint = rowHint(data, d, live, r, target);
              const running = timer?.id === r.id && left > 0;
              const rowLeaving = isGhost;
              return <div key={r.id} className="tr-collapse" data-open={!rowLeaving}
                data-leaving={rowLeaving || undefined} {...(rowLeaving ? { inert: "", "aria-hidden": true } : {})}><div>
              <SwipeRow open={swiped === r.id} label={t("Delete set {index}", { index: liveIndex + 1 })}
                onOpenChange={next => setSwiped(next ? r.id : cur => (cur === r.id ? "" : cur))}
                onDelete={() => { setSwiped(""); remove(live, r); }}>
              <div className="tr-set" id={r.id} data-done={!!r.done} data-pr={workoutRecords.records.get(r.id)} data-invalid={invalid === r.id}
                data-just-accepted={accepted === r.id} data-auto-logged={r.autoLogged}>
                <SetNumber index={liveIndex + 1} kind={r.kind} onClick={() => openPanel({ type: "set", lift: live, row: r })}/>
                {body ? <span>–</span> : <label><input inputMode="none" data-set-keypad="decimal" autoComplete="off"
                  style={{ "--chars": cellChars(r.weight || hint?.weight) } as CSSProperties} aria-label={t("{exercise} weight {index}", { exercise: exerciseName, index: liveIndex + 1 })}
                  placeholder={hint?.weight ?? ""} value={r.weight} onFocus={() => { tapped.current = r; }} onBlur={() => leave(live, r, exercise, "weight")}
                  onChange={e => { const weight = e.target.value.replace(",", "."); if (/^\d{0,4}(\.\d{0,3})?$/.test(weight)) edit(live, r, { weight, unit: undefined }); }}/>
                  {(!r.weight || r.weight.length <= 5) && <span>{unitLabel(r.weight ? r.unit ?? d.unit : hint?.weight ? hint.unit : d.unit)}</span>}</label>}
                <input inputMode="none" data-set-keypad="integer" autoComplete="off" aria-label={t("{exercise} reps {index}", { exercise: exerciseName, index: liveIndex + 1 })} placeholder={hint?.reps || "–"} value={r.reps}
                  onFocus={() => { tapped.current = r; }} onBlur={() => leave(live, r, exercise, "reps")}
                  onChange={e => edit(live, r, { reps: e.target.value.replace(/\D/g, "").slice(0, 3) })}/>
                <button type="button" className="tr-rest-chip" onClick={() => openPanel({ type: "rest", lift: live, row: r })}
                  aria-label={t("Rest after set {index}, {time}", { index: liveIndex + 1, time: clock(running ? left : r.rest) })}>
                  <Icon name="timer" size={16}/><Odometer value={clock(running ? left : r.rest)}/>
                  {running && timer && <i style={{ transform: "scaleX(" + restProgress(timer.endAt, timer.seconds, now) + ")" }}/>}
                </button>
                <button type="button" className="tr-check-btn" data-swipe-protect aria-label={t("Complete set {index}", { index: liveIndex + 1 })} aria-pressed={!!r.done}
                  aria-description={workoutRecords.records.has(r.id) ? t("New personal record!") : undefined}
                  onClick={() => check(live, r, exercise)}><Icon name="check" size={20}/><Icon name="trophy" size={20}/></button>
              </div>
              </SwipeRow>
              <InlineReveal>{r.autoLogged && needsSetDetails(d, live, r) &&
                <small className="tr-hr-missing">{body ? t("Set logged · Check reps before finishing") : t("Set logged · Check weight and reps before finishing")}</small>}
              </InlineReveal>
              </div></div>;
            })}
            <LoadHelper exercise={exercise} weight={load && load.amount > 0 ? load : null} unit={d.unit}
              step={data.settings.unit === d.unit ? jump(exercise, data.settings) : jump(exercise, data.settings) * (d.unit === "kg" ? .5 : 2)}
              prefs={loadingForExercise(data, exercise.id)} onChange={next => setData(old => setExerciseLoading(old, exercise.id, next))}/>
            <div className="tr-lift-actions">
              <button onClick={() => { haptic("light"); const row = newRow(live.rows.at(-1)?.rest ?? live.slot.restSeconds); const hint = hintForNewRow(live, data.sessions, d.unit, d.sourceSessionId);
                patch(live, l => { const rest = l.rows.at(-1)?.rest ?? l.slot.restSeconds;
                  return { rows: [...l.rows, hint ? { ...row, rest, hint } : { ...row, rest }] }; }); }}><Icon name="plus"/>{t("Add set")}</button>
              <button onClick={() => openPanel({ type: "notes", lift: live })}><Icon name="edit" size={16}/>{t("Notes")}</button>
            </div>
          </section>
          </div></div>;
        })}
        {/* Build 158: Add exercise is the last thing in the list, reached by scrolling to the end,
            never attached to the floating rest timer. */}
        <button type="button" className="tr-add-exercise" data-testid="workout-add-exercise"
          onClick={() => openPanel({ type: "add" })}>
          <Icon name="plus"/>{t("Add exercise")}</button>
      </div>
      <SetKeypad onDone={logFromPad}/>
      <RestBar open={!!restRowId} ended={!!restEndedFor} left={left} onAdjust={adjust}
        onOpen={() => { haptic("light"); openRestFor(restRowId); }}/>
    </div>
    <ExerciseMenu open={open && menuOpen && !!menuLift} anchor={menu?.anchor ?? null} onClose={() => setMenuOpen(false)}
      label={menuExercise ? t(menuExercise.name) : t("Workout options")} actions={!menuLift ? [] : [
        quickSwapAction({ target: quickSwapTarget(data, d, menuLift)?.id,
          ideas: quickSwapIdeas(data, d, menuLift).map(e => e.id),
          onSwap: id => quickSwap(menuLift, id), onSave: id => saveQuickSwap(menuLift, id),
          onChoose: () => openPanel({ type: "backup", lift: menuLift }) }),
        { id: "detail", label: t("How to and history"), icon: "book", run: () => openPanel({ type: "detail", lift: menuLift }) },
        { id: "swap", label: t("Swap exercise"), icon: "swap", run: () => openPanel({ type: "swap", lift: menuLift }) },
        { id: "pain", label: t("This hurt"), icon: "hurt", run: () => {
          patch(menuLift, l => ({ rows: l.rows.map(r => ({ ...r, pain: true })) }));
          openPanel({ type: "pain", lift: menuLift });
        } },
        { id: "remove", label: t("Remove exercise"), icon: "trash", danger: true, run: () => remove(menuLift) },
      ]}/>
    <Sheet open={!!panel} close={close} label={panel?.type === "set" ? t("Set type") : panel?.type === "order" ? t("Reorder exercises") : t("Workout options")}>
      {panel?.type === "order" && <WorkoutOrder groups={groups} close={close} onMove={(id, target) => {
        if (scroll.current) captureOrder(scroll.current.querySelectorAll<HTMLElement>(":scope > .tr-collapse"));
        moveLift(id, target);
      }}/>}
      {panel?.type === "rest" && selected && (() => {
        const row = selected.rows.find(r => r.id === panel.row.id) ?? panel.row;
        return <RestCountdown key={row.id} lift={selected} row={row}
          timer={timer?.id === row.id ? timer : undefined} ended={restEndedFor === row.id}
          onClose={close}
          onStart={(seconds, all) => applyRestLength(selected, row, seconds, all, true)}
          onSkip={() => { haptic("light"); save(draft => !timer || draft.timer?.id !== timer.id ? draft : { ...draft, timer: undefined }); close(); }}
          onAdjust={adjust}
          onApply={(seconds, all, keepOpen) => applyRestLength(selected, row, seconds, all, false, keepOpen)}/>;
      })()}
      {panel?.type === "set" && selected && <SetTypeMenu kind={panel.row.kind}
        change={kind => {
          patch(selected, l => ({ rows: l.rows.map(r => r.id === panel.row.id
            ? { ...r, kind, hint: (kind === "warmup") === (r.kind === "warmup") ? r.hint : undefined }
            : r) }));
          close();
        }}
        remove={() => remove(selected, panel.row)}/>}
      {selected && panel?.type === "notes" && (() => {
        const ex = byId.get(selected.slot.exerciseId);
        return <NotesForm key={selected.id} title={t("Notes")} about={ex && t(ex.name)} note={selected.note}
          onSave={note => patch(selected, () => ({ note }))} onDone={close}/>;
      })()}
      {selected && panel?.type === "detail" &&
        <><ExerciseDetail exerciseId={selected.slot.exerciseId} embedded/><button className="tr-secondary" onClick={() => openPanel({ type: "swap", lift: selected })}>{t("Swap exercise")}</button></>}
      {panel?.type === "add"
        ? <ExercisePicker onClose={close} confirmAdd={ids => {
            const added = ids.map(id => ({ ...withHints(newLift(id, addedSlot(id)), data.sessions, d.unit, { sourceSessionId: d.sourceSessionId }), added: true }));
            save(draft => ({ ...draft, lifts: [...draft.lifts, ...added] })); close();
            setTimeout(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: reduce ? "auto" : "smooth" }), 80);
          }}/>
        : panel?.type === "backup" && selected
        ? <ExercisePicker title={t("Choose a quick swap for {exercise}", { exercise: exerciseLabel(quickSwapSlotFor(data, d, selected).exerciseId) })}
            original={quickSwapSlotFor(data, d, selected).exerciseId} onClose={close}
            choose={id => { saveQuickSwap(selected, id); close(); }}/>
        : (panel?.type === "swap" || panel?.type === "pain") &&
          <ExercisePicker pain={panel.type === "pain"} original={selected?.slot.exerciseId} onClose={close} choose={id => {
            const replacement = withHints(newLift(id, selected?.slot), data.sessions, d.unit, { sourceSessionId: d.sourceSessionId });
            const targetId = selected?.id;
            // Replace against the latest lifts; a lift deleted in the same
            // batch is not resurrected: the pick lands as a new lift.
            save(draft => swapLift(draft, targetId, replacement));
            close();
            if (!selected) setTimeout(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: reduce ? "auto" : "smooth" }), 80);
          }}/>}
    </Sheet>
  </>;
}
