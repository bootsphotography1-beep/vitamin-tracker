import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Icon } from "../ui/Icon";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { usePresence } from "../motion/usePresence";
import { useTodayEditing } from "../../lib/todayEditing";
import { haptic } from "../../lib/haptics";
import { byId, canComplete, clock, finishDraft, jump, newLift, newRow, plans, restInput, type Draft, type Lift, type Row } from "../../lib/train/workout";
import { nextTarget, trend } from "../../lib/train/progress";
import type { Exercise, ExerciseSlot } from "../../lib/train/types";
import { acceptHint, countedSets, hintForNewRow, hintFromSets, lastSets, withHints } from "../../lib/train/suggestions";
import { restCue, restProgress, secondsLeft, startRest } from "../../lib/train/rest";
import { playRestCue, preloadRestSounds, restStarted } from "../../lib/train/restSound";
import { unitLabel } from "../../lib/train/units";
import { Coach, Sheet } from "./shared";
import { useTraining } from "./TrainingContext";
import { useHeartRatePrompt } from "./useHeartRate";
import { ExercisePicker } from "./Exercises";
import { ExerciseDetail } from "./ExerciseDetail";
import { ExerciseThumb } from "./ExerciseThumb";
import { Odometer } from "../motion/Odometer";
import { SwipeRow } from "./SwipeRow";
import { useDiscardWorkout } from "./HubDock";
import "./workout.css";
import "./polish.css";
import "./heartRate.css";

type Panel = { type: "rest" | "set"; lift: Lift; row: Row } |
  { type: "notes" | "detail" | "actions" | "swap" | "pain" | "target"; lift: Lift } | { type: "add" };

/** Slot for an exercise added mid-workout: three planned sets at 90s rest. */
function addedSlot(exerciseId: string): ExerciseSlot {
  return { id: crypto.randomUUID(), exerciseId, role: "secondary", sets: 3,
    reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double" };
}

/** Big countdown for a row's rest (change 5): ring + digits, Skip, typed length, Start. */
function RestCountdown({ lift, row, timer, ended, onClose, onStart, onSkip, onApply }:
  { lift: Lift; row: Row; timer?: { id: string; endAt: number; seconds: number }; ended: boolean;
    onClose: () => void; onStart: (seconds: number, all: boolean) => void;
    onSkip: () => void; onApply: (seconds: number, all: boolean, keepOpen?: boolean) => void }) {
  const exercise = byId.get(lift.slot.exerciseId);
  const [value, type] = useState(() => clock(timer?.seconds ?? row.rest));
  const [same, toggle] = useState(true);
  const seconds = restInput(value);
  // A typed length applies on Done, Enter, or when the field loses focus (the keyboard's ✓).
  const applied = useRef(timer?.seconds ?? row.rest);
  const apply = (keepOpen: boolean) => {
    if (seconds === null || seconds === applied.current) return;
    applied.current = seconds;
    onApply(seconds, same, keepOpen);
  };
  const [localNow, setLocalNow] = useState(Date.now);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!timer) return;
    const i = setInterval(() => setLocalNow(Date.now()), 100);
    return () => clearInterval(i);
  }, [timer]);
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
  return <div className="tr-rest-count" data-ended={ended}>
    <div className="tr-between tr-rest-top">
      <h2>{ended ? "Rest is up" : "Rest"}</h2>
      <button aria-label="Close rest countdown" onClick={onClose}><Icon name="close" size={20}/></button>
    </div>
    <p>{exercise?.name} · after set {index + 1}</p>
    <div className="tr-rest-ring" aria-hidden="true">
      <svg viewBox="0 0 180 180">
        <circle className="tr-rest-track" cx="90" cy="90" r={r}/>
        <circle className="tr-rest-prog" cx="90" cy="90" r={r}
          strokeDasharray={c} strokeDashoffset={c * (1 - progress)}/>
      </svg>
      <div className="tr-rest-digits"><Odometer value={clock(display)} testId="rest-odometer"/></div>
    </div>
    {ended ? <span className="tr-rest-slot" aria-hidden="true"/>
      : running ? <button type="button" className="tr-secondary" onClick={onSkip}>Skip rest</button>
        : <button type="button" className="tr-primary" disabled={seconds === null || seconds <= 0}
            onClick={() => { if (seconds !== null) onStart(seconds, same); }}>Start rest</button>}
    <form onSubmit={e => { e.preventDefault(); apply(true); onClose(); }}>
      <p className="tr-rest-len-label">Rest length</p>
      <input aria-label="Rest length, minutes and seconds" inputMode="numeric" className="tr-rest-input" value={value}
        onFocus={e => e.currentTarget.select()} onBlur={() => apply(true)} onChange={e => {
          const digits = e.target.value.replace(/\D/g, "").slice(-4);
          type(digits.length < 3 ? digits : digits.slice(0, -2) + ":" + digits.slice(-2));
        }}/>
      <button type="button" role="switch" aria-checked={same} className="tr-toggle" onClick={() => toggle(!same)}>
        Same rest for every set of {exercise?.name.toLowerCase()}<i/></button>
      <small>{seconds === null ? "Use minutes and seconds, like 2:30." : "Typed lengths only, like 2:30."}</small>
      <div className="tr-between">
        <span/>
        <button className="tr-accent" disabled={seconds === null}>Done</button>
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

export function Workout({ draft: d }: { draft: Draft }) {
  const { data, setData, premium, coaching, page, show, sheet } = useTraining();
  const { showUndoToast, dismissUndoToast } = useUndoToast();
  const [now, tick] = useState(Date.now);
  const [panel, present] = useState<Panel>();
  const [invalid, mark] = useState("");
  const [accepted, setAccepted] = useState("");
  const [restEndedFor, setRestEndedFor] = useState("");
  const [leaving, setLeaving] = useState<{ rowId?: string; liftId?: string }>({});
  const scroll = useRef<HTMLDivElement>(null);
  const open = page === "logger";
  const reduce = useReducedMotion();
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
  const sub = elapsed + "  ·  " + countedSets(d) + " of " + rows.length + " sets";
  const tier = premium ? "Premium" : "Free";
  const restText = restEndedFor ? "  ·  rest is up" : left ? "  ·  rest " + clock(left) : "";
  const hr = useHeartRatePrompt(data.settings.heartRate, d);
  const suggestedLift = hr.rowId ? d.lifts.find(l => l.rows.some(r => r.id === hr.rowId)) : undefined;
  const suggestedRow = suggestedLift?.rows.find(r => r.id === hr.rowId && !r.done);
  const showPrompt = open && !panel && !sheet && !!suggestedRow && !leaving.liftId && !leaving.rowId;
  const hrPill = usePresence<HTMLDivElement>(showPrompt);
  // Keep the label through the exit transition, but never keep a stale action.
  const promptLabel = useRef("");
  if (showPrompt && suggestedLift && suggestedRow) {
    const exercise = byId.get(suggestedLift.slot.exerciseId)!;
    const row = rowWithHint(suggestedLift, suggestedRow, exercise);
    const { weight, reps, unit } = acceptHint(row);
    const load = weight ? weight + " " + unitLabel(unit ?? d.unit) + (reps ? " × " + reps : "") : reps ? reps + " reps" : "";
    promptLabel.current = exercise.name + " · set " + (suggestedLift.rows.indexOf(suggestedRow) + 1) + (load ? " · " + load : "");
  }
  function confirmHr() {
    if (!showPrompt || !suggestedLift || !suggestedRow) return;
    check(suggestedLift, suggestedRow, byId.get(suggestedLift.slot.exerciseId)!);
    hr.dismiss();
  }
  const save = (draft: Draft) => setData(old => ({ ...old, draft }));
  const patch = (lift: Lift, update: Partial<Lift>, time = d.timer) =>
    save({ ...d, lifts: d.lifts.map(l => l.id === lift.id ? { ...l, ...update } : l), timer: time });
  const edit = (l: Lift, row: Row, update: Partial<Row>) => {
    if (invalid === row.id) mark("");
    save({ ...d, lifts: d.lifts.map(a => a.id === l.id ? { ...a, rows: a.rows.map(r => r.id === row.id ? { ...r, ...update, done: undefined } : r) } : a),
      timer: timer?.id === row.id ? undefined : timer });
  };
  const openPanel = (p: Panel) => { haptic("medium"); present(p); };
  useEffect(() => {
    const refresh = () => tick(Date.now());
    const interval = setInterval(refresh, timer ? 200 : 500);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", refresh); };
  }, [timer]);
  // Rest sound cues (change 5): ticks at 3-2-1, bell at 0, on each clock tick.
  const prevMs = useRef(0);
  const prevTimerId = useRef("");
  const restSound = data.settings.restTimerSound;
  useEffect(() => {
    if (open) preloadRestSounds(restSound);
  }, [open, restSound]);
  useEffect(() => {
    if (!timer) { prevTimerId.current = ""; prevMs.current = 0; return; }
    const msLeft = timer.endAt - now;
    if (prevTimerId.current !== timer.id) { prevTimerId.current = timer.id; prevMs.current = msLeft; return; }
    const cue = restCue(prevMs.current, msLeft);
    if (cue) playRestCue(cue, restSound);
    prevMs.current = msLeft;
  }, [now, timer, restSound]);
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

  const highlight = (r: Row) => {
    const el = document.getElementById(r.id), scroller = scroll.current;
    if (!el || !scroller) { mark(r.id); return; }
    const start = scroller.scrollTop;
    const diff = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight * .45;
    const time = performance.now();
    const frame = (t: number) => {
      const p = reduce ? 1 : Math.min(1, (t - time) / 300);
      scroller.scrollTop = start + diff * (p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
      if (p < 1) requestAnimationFrame(frame);
      else mark(r.id);
    };
    requestAnimationFrame(frame);
  };
  const finish = () => {
    const session = finishDraft(d);
    if (!session) {
      const missing = rows.find(r => !r.done);
      if (missing) highlight(missing); else present({ type: "add" });
      return;
    }
    dismissUndoToast();
    const plan = plans.find(p => p.id === d.programId);
    const resets = { ...data.resets };
    if (coaching) for (const l of d.lifts) {
      const id = l.slot.exerciseId;
      if (nextTarget(l.slot, data.sessions, jump(byId.get(id)!, data.settings), d.unit, resets[id] ?? 0).reason === "reset") resets[id] = (resets[id] ?? 0) + 1;
    }
    setData(old => ({ ...old, draft: undefined, resets, sessions: [...old.sessions, session],
      day: plan ? (old.day + 1) % plan.days.length : old.day }));
    show("summary"); haptic("success");
  };
  // Discard lives on the minimized bubble's X and the hub's dock card (change 4): instant, Undo toast.
  const discardWorkout = useDiscardWorkout();
  const discard = () => discardWorkout(d);
  const remove = (l: Lift, row?: Row) => {
    haptic("warning");
    const finishRemove = () => {
      setLeaving({});
      const keep = l.rows.filter(r => r.id !== row?.id);
      const whole = !row || !keep.length;
      // Apply to the latest draft, not the one from the tap: edits made during
      // the 230 ms exit animation must survive.
      setData(old => {
        const draft = old.draft;
        if (!draft || draft.id !== d.id) return old;
        const lifts = whole ? draft.lifts.filter(a => a.id !== l.id)
          : draft.lifts.map(a => a.id === l.id ? { ...a, rows: a.rows.filter(r => r.id !== row?.id) } : a);
        const t = draft.timer;
        return { ...old, draft: { ...draft, lifts, timer: t && lifts.some(a => a.rows.some(r => r.id === t.id)) ? t : undefined } };
      });
      present(undefined);
      showUndoToast({ variant: "train", message: whole ? "Exercise removed" : "Set removed", durationMs: 6000, onUndo: () => {
        haptic("light");
        setData(old => {
          if (!old.draft || old.draft.id !== d.id) return old;
          const lifts = [...old.draft.lifts];
          if (whole) lifts.splice(d.lifts.findIndex(a => a.id === l.id), 0, l);
          else {
            const i = lifts.findIndex(a => a.id === l.id);
            if (i < 0) return old;
            const rows = [...lifts[i].rows]; rows.splice(l.rows.findIndex(r => r.id === row!.id), 0, row!);
            lifts[i] = { ...lifts[i], rows };
          }
          return { ...old, draft: { ...old.draft, lifts } };
        });
      } });
    };
    if (reduce || (leaving.rowId || leaving.liftId)) { finishRemove(); return; }
    setLeaving(row ? { rowId: row.id } : { liftId: l.id });
    setTimeout(finishRemove, 230);
  };
  function rowWithHint(l: Lift, r: Row, exercise: Exercise): Row {
    if (r.hint) return r;
    const sets = lastSets(exercise.id, data.sessions, d.sourceSessionId);
    const index = l.rows.findIndex(b => b.id === r.id);
    return sets ? { ...r, hint: hintFromSets(sets, Math.max(0, index), d.unit) } : r;
  }
  function check(l: Lift, r: Row, exercise: Exercise) {
    if (r.done) {
      haptic("light");
      mark("");
      save({ ...d, timer: timer?.id === r.id ? undefined : timer,
        lifts: d.lifts.map(a => a.id === l.id ? { ...a, rows: a.rows.map(b => b.id === r.id ? { ...b, done: undefined } : b) } : a) });
      return;
    }
    const acceptedRow = acceptHint(rowWithHint(l, r, exercise));
    if (!canComplete(acceptedRow, exercise, acceptedRow.unit ?? d.unit)) { highlight(r); return; }
    const at = Date.now(); tick(at); mark("");
    const done = new Date(at).toISOString();
    const nextTimer = startRest(r.id, r.rest, at) ?? (timer?.id === r.id ? undefined : timer);
    save({ ...d, timer: nextTimer, lifts: d.lifts.map(a => a.id === l.id ? { ...a, rows: a.rows.map(b => b.id === r.id ? { ...acceptedRow, done } : b) } : a) });
    setAccepted(r.id);
    setTimeout(() => setAccepted(cur => cur === r.id ? "" : cur), 220);
    // One haptic per tap: the set's success buzz also marks the rest start.
    haptic("success");
  }
  function call(l: Lift) {
    const e = byId.get(l.slot.exerciseId)!;
    const count = data.resets[e.id] ?? 0;
    const target = nextTarget(l.slot, data.sessions, jump(e, data.settings), d.unit, count);
    if (target.reason === "hold-after-pain") return "Hold or swap";
    if (trend(e.id, data.sessions, l.slot.sets, count) === "plateau") return "Try a swap";
    if (l.rows.some(r => r.done && +r.reps >= l.slot.reps.max + 3)) return "Add a little weight";
    return (target.load ? target.load.amount + " " + d.unit + " × " : "Aim for ") + target.reps.min + (target.load ? "" : " reps");
  }
  const close = () => present(undefined);
  const selected = panel && "lift" in panel ? panel.lift : undefined;
  const freshLift = panel && "lift" in panel ? (d.lifts.find(l => l.id === panel.lift.id) ?? panel.lift) : undefined;
  const restRowId = timer?.id || restEndedFor;
  const openRestFor = (rowId: string) => {
    for (const l of d.lifts) {
      const r = l.rows.find(x => x.id === rowId);
      if (r) { openPanel({ type: "rest", lift: l, row: r }); return; }
    }
  };
  const applyRestLength = (lift: Lift, row: Row, seconds: number, all: boolean, start: boolean, keepOpen = false) => {
    const rows = lift.rows.map(r => all || r.id === row.id ? { ...r, rest: seconds } : r);
    const lifts = d.lifts.map(l => l.id === lift.id ? { ...l, rows } : l);
    if (start) {
      const t = startRest(row.id, seconds, Date.now());
      save({ ...d, lifts, timer: t });
      if (t) restStarted();
      tick(Date.now());
      return;
    }
    const affected = timer && lift.rows.some(r => r.id === timer.id) && (all || timer.id === row.id);
    save({ ...d, lifts, timer: affected ? startRest(timer.id, seconds, Date.now()) : timer });
    tick(Date.now());
    if (!affected && !keepOpen) close();
  };
  return <>
    {!page && !sheet && bubble.mounted && <div ref={bubble.panelRef} data-state={bubble.phase} className="tr tr-bubble">
      <button type="button" className="tr-bubble-main" onClick={() => { haptic("light"); show("logger"); }}>
        <span className="tr-tile"><Icon name="train"/></span>
        <span>Workout in progress · {tier}<small>{d.name} · {elapsed}</small></span>
        <Icon name="chevronUp"/>
      </button>
      {restRowId && <button type="button" className="tr-bubble-rest" aria-label="Rest countdown"
        onClick={() => openRestFor(restRowId)}>
        <Icon name="timer" size={16}/>{restEndedFor ? "Rest is up" : <Odometer value={clock(left)}/>}</button>}
      <button type="button" className="tr-bubble-x" aria-label="Discard workout"
        onClick={e => { e.stopPropagation(); discard(); }}><Icon name="close" size={20}/></button>
    </div>}
    <div ref={ref} className="tr tr-full tr-logger" role="dialog" aria-modal="true" aria-label="Workout" data-open={open} {...(!open ? { inert: "" } : {})}>
      <div className="tr-header">
        <button className="tr-grab" aria-label="Minimize workout" {...handle} onClick={e => { if (e.detail === 0 || !gestureMoved.current) minimize(); }}/>
        <button aria-label="Minimize" onClick={minimize}><Icon name="chevronDown" size={24}/></button>
        <div><strong>{d.name} · {tier}</strong><small>{sub}{restText}{hr.message && <span className="tr-hr-status">{hr.message}</span>}</small></div>
        <button className="tr-primary" onClick={finish}>Finish</button>
      </div>
      <div className="tr-scroll" ref={scroll}>
        {!d.lifts.length && <section className="tr-card tr-ready">
          <h3>Ready when you are</h3>
          <p>Add exercises as you go. Last session’s weights and reps appear as placeholders.</p>
        </section>}
        {d.lifts.map(l => {
          const exercise = byId.get(l.slot.exerciseId)!;
          const suggestionSets = lastSets(exercise.id, data.sessions, d.sourceSessionId);
          const body = exercise.loadKind === "bodyweight";
          return <div key={l.id} className="tr-collapse" data-open={leaving.liftId !== l.id}><div>
          <section className="tr-card tr-lift">
            <div className="tr-lift-head">
              <ExerciseThumb exerciseId={exercise.id} size={38}/>
              <div className="tr-lift-head-text">
                <button className="tr-title" onClick={() => openPanel({ type: "detail", lift: l })}>{exercise.name}</button>
              </div>
              <button aria-label={"Options for " + exercise.name} onClick={() => openPanel({ type: "actions", lift: l })}><Icon name="more"/></button>
            </div>
            {coaching && <button className="tr-call" onClick={() => openPanel({ type: "target", lift: l })}><Coach size={32}/>Mike’s call · {call(l)} <Icon name="info"/></button>}
            <div className="tr-set tr-label"><span>Set</span><span>Weight</span><span>Reps</span><span>Rest</span><Icon name="check" size={16}/></div>
            {l.rows.map((r, i) => {
              const hint = r.hint ?? (suggestionSets ? hintFromSets(suggestionSets, i, d.unit) : undefined);
              const running = timer?.id === r.id && left > 0;
              return <div key={r.id} className="tr-collapse" data-open={leaving.rowId !== r.id}><div>
              <SwipeRow open={swiped === r.id} label={"Delete set " + (i + 1)}
                onOpenChange={next => setSwiped(next ? r.id : cur => (cur === r.id ? "" : cur))}
                onDelete={() => { setSwiped(""); remove(l, r); }}>
              <div className="tr-set" id={r.id} data-done={!!r.done} data-invalid={invalid === r.id}
                data-just-accepted={accepted === r.id}>
                <button aria-label={"Set " + (i + 1) + " actions"} onClick={() => openPanel({ type: "set", lift: l, row: r })}>{r.kind === "working" ? i + 1 : r.kind === "warmup" ? "W" : "D"}</button>
                {body ? <span>–</span> : <label><input inputMode="decimal" aria-label={exercise.name + " weight " + (i + 1)}
                  placeholder={hint?.weight ?? ""} value={r.weight}
                  onChange={e => { const weight = e.target.value.replace(",", "."); if (/^\d{0,4}(\.\d{0,3})?$/.test(weight)) edit(l, r, { weight, unit: undefined }); }}/>
                  {(!r.weight || r.weight.length <= 4) && <span>{unitLabel(r.weight ? r.unit ?? d.unit : hint?.weight ? hint.unit : d.unit)}</span>}</label>}
                <input inputMode="numeric" aria-label={exercise.name + " reps " + (i + 1)} placeholder={hint?.reps || "–"} value={r.reps}
                  onChange={e => edit(l, r, { reps: e.target.value.replace(/\D/g, "").slice(0, 3) })}/>
                <button type="button" className="tr-rest-chip" onClick={() => openPanel({ type: "rest", lift: l, row: r })}
                  aria-label={"Rest after set " + (i + 1) + ", " + clock(running ? left : r.rest)}>
                  <Icon name="timer" size={16}/><Odometer value={clock(running ? left : r.rest)}/>
                  {running && timer && <i style={{ transform: "scaleX(" + restProgress(timer.endAt, timer.seconds, now) + ")" }}/>}
                </button>
                <button type="button" className="tr-check-btn" data-swipe-protect aria-label={"Complete set " + (i + 1)} aria-pressed={!!r.done}
                  onClick={() => check(l, r, exercise)}><Icon name="check" size={20}/></button>
              </div>
              </SwipeRow>
              </div></div>;
            })}
            <div className="tr-lift-actions">
              <button onClick={() => { haptic("light"); const row = newRow(l.rows.at(-1)?.rest ?? l.slot.restSeconds); const hint = hintForNewRow(l, data.sessions, d.unit, d.sourceSessionId);
                patch(l, { rows: [...l.rows, hint ? { ...row, hint } : row] }); }}><Icon name="plus"/>Add set</button>
              <button onClick={() => openPanel({ type: "notes", lift: l })}><Icon name="edit" size={16}/>Notes</button>
            </div>
            {l.note && <p>{l.note}</p>}
          </section>
          </div></div>;
        })}
        {/* Build 158: Add exercise is the last thing in the list, reached by scrolling to the end,
            never attached to the floating rest timer. */}
        <button type="button" className="tr-add-exercise" data-testid="workout-add-exercise"
          onClick={() => openPanel({ type: "add" })}>
          <Icon name="plus"/>Add exercise</button>
      </div>
      {restRowId && <div className="tr-glassbar" data-testid="workout-rest-bar">
        <button type="button" className="tr-glassbar-rest" aria-label="Rest countdown"
          onClick={() => { haptic("light"); openRestFor(restRowId); }}>
          <Icon name="timer" size={16}/>{restEndedFor ? "Rest is up" : <Odometer value={clock(left)}/>}</button>
      </div>}
      {hrPill.mounted && <div ref={hrPill.panelRef} data-state={hrPill.phase} className="tr tr-hr-pill"
        role="group" aria-label="Log set prompt" aria-hidden={!showPrompt}
        style={{ bottom: "calc(var(--safe-bottom, 0px) + " + (restEndedFor ? "86px" : "16px") + ")" }}>
        <button type="button" className="tr-hr-pill-main" disabled={!showPrompt} onClick={confirmHr} aria-label={"Log set? " + promptLabel.current}>
          <Icon name="heart" size={16} filled className="tr-hr-heart" />
          <span>Log set?<small>{promptLabel.current}</small></span>
          <Icon name="check" size={20} />
        </button>
        <button type="button" className="tr-hr-pill-x" aria-label="Dismiss log set prompt" disabled={!showPrompt} onClick={() => { haptic("light"); hr.dismiss(); }}>
          <Icon name="close" size={20} />
        </button>
      </div>}
    </div>
    <Sheet open={!!panel} close={close} label="Workout options">
      {panel?.type === "rest" && freshLift && (() => {
        const row = freshLift.rows.find(r => r.id === panel.row.id) ?? panel.row;
        return <RestCountdown key={row.id} lift={freshLift} row={row}
          timer={timer?.id === row.id ? timer : undefined} ended={restEndedFor === row.id}
          onClose={close}
          onStart={(seconds, all) => applyRestLength(freshLift, row, seconds, all, true)}
          onSkip={() => { haptic("light"); save({ ...d, timer: undefined }); close(); }}
          onApply={(seconds, all, keepOpen) => applyRestLength(freshLift, row, seconds, all, false, keepOpen)}/>;
      })()}
      {panel?.type === "set" && <>
        <h2>Set type</h2>
        {(["working", "warmup", "drop"] as const).map((kind, i) => <button key={kind} className="tr-line" onClick={() => {
          haptic("selection");
          patch(panel.lift, { rows: panel.lift.rows.map(r => r.id === panel.row.id ? { ...r, kind } : r) }); close();
        }}>{["Working set", "Warm-up", "Drop set"][i]}{panel.row.kind === kind && <Icon name="check"/>}</button>)}
        <button className="tr-danger" onClick={() => remove(panel.lift, panel.row)}>Delete set</button>
      </>}
      {selected && panel?.type === "notes" && <form onSubmit={e => { e.preventDefault(); patch(selected, { note: String(new FormData(e.currentTarget).get("note")).trim() }); close(); }}>
        <h2>Notes</h2><textarea name="note" autoFocus defaultValue={selected.note} maxLength={500}/><button className="tr-primary">Done</button>
      </form>}
      {selected && panel?.type === "actions" && <>
        <h2>{byId.get(selected.slot.exerciseId)?.name}</h2>
        {(["detail", "swap", "pain"] as const).map((type, i) => <button key={type} className="tr-line" onClick={() => {
          if (type === "pain") patch(selected, { rows: selected.rows.map(r => ({ ...r, pain: true })) });
          openPanel({ type, lift: selected });
        }}>{["How to and history", "Swap exercise", "This hurt"][i]}<Icon name="chevronRight"/></button>)}
        <button className="tr-danger" onClick={() => remove(selected)}>Remove exercise</button>
      </>}
      {selected && panel?.type === "detail" &&
        <><ExerciseDetail exerciseId={selected.slot.exerciseId} embedded/><button className="tr-secondary" onClick={() => openPanel({ type: "swap", lift: selected })}>Swap exercise</button></>}
      {selected && panel?.type === "target" && <><h2>Mike’s call · {call(selected)}</h2>
        <p>Use a challenging load you can control. Leave 1 or 2 reps in reserve. Once you hit your targets, move up one increment.</p>
        <button className="tr-secondary" onClick={() => openPanel({ type: "swap", lift: selected })}>See swaps</button></>}
      {panel?.type === "add"
        ? <ExercisePicker onClose={close} confirmAdd={ids => {
            const added = ids.map(id => ({ ...withHints(newLift(id, addedSlot(id)), data.sessions, d.unit, { sourceSessionId: d.sourceSessionId }), added: true }));
            save({ ...d, lifts: [...d.lifts, ...added] }); close();
            setTimeout(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: reduce ? "auto" : "smooth" }), 80);
          }}/>
        : (panel?.type === "swap" || panel?.type === "pain") &&
          <ExercisePicker pain={panel.type === "pain"} original={selected?.slot.exerciseId} onClose={close} choose={id => {
            const replacement = withHints(newLift(id, selected?.slot), data.sessions, d.unit, { sourceSessionId: d.sourceSessionId });
            const lifts = selected ? d.lifts.flatMap(l => l.id === selected.id ? [
              ...(l.rows.some(r => r.done) ? [{ ...l, rows: l.rows.filter(r => r.done) }] : []), replacement
            ] : [l]) : [...d.lifts, replacement];
            save({ ...d, lifts }); close();
            if (!selected) setTimeout(() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: reduce ? "auto" : "smooth" }), 80);
          }}/>}
    </Sheet>
  </>;
}
