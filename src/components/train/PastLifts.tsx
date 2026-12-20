import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, formatShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { toKg, type LiftRecord } from "../../lib/train/progress";
import { draftFromSession, planFromSession, type CustomPlan } from "../../lib/train/plans";
import { countedSets, liveSessions, sessionDurationLabel, sessionPRs, sessionVolume, weekStart } from "../../lib/train/stats";
import type { SessionExercise, WeightUnit, WorkoutSession } from "../../lib/train/types";
import { displayLoad, formatAmount, loggedInNote, roundWhole, unitLabel, volumeIn } from "../../lib/train/units";
import { byId, plans as programPlans } from "../../lib/train/workout";
import { Icon } from "../ui/Icon";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { ExerciseThumb } from "./ExerciseThumb";
import { useTrainNav } from "./nav";
import { useTraining } from "./TrainingContext";
import "./history.css";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EASE = "cubic-bezier(.23,1,.32,1)";
const PAGE_SIZE = 30;

export function sessionName(session: WorkoutSession, customPlans: readonly CustomPlan[]): string {
  const extra = session as unknown as { name?: unknown; customPlanId?: unknown; planId?: unknown };
  if (typeof extra.name === "string" && extra.name.trim()) return extra.name;
  const wantedPlan = typeof extra.customPlanId === "string" ? extra.customPlanId : typeof extra.planId === "string" ? extra.planId : null;
  if (wantedPlan) {
    const plan = customPlans.find(p => p.id === wantedPlan);
    if (plan?.name.trim()) return plan.name;
  }
  if (customPlans.some(p => p.id === session.dayId) ) {
    const plan = customPlans.find(p => p.id === session.dayId);
    if (plan?.name.trim()) return plan.name;
  }
  if (session.programId && session.dayId) {
    const program = programPlans.find(p => p.id === session.programId);
    const day = program?.days.find(d => d.id === session.dayId);
    if (day?.name) return day.name;
  }
  return "Workout";
}

function exerciseSets(exercise: SessionExercise) {
  const counted = countedSets(exercise.sets);
  return counted.length ? counted : exercise.sets.filter(s => s.reps > 0 || s.load);
}

function setCount(session: WorkoutSession): number {
  return session.exercises.reduce((sum, e) => sum + exerciseSets(e).length, 0);
}

function isApprox(session: WorkoutSession, unit: WeightUnit): boolean {
  return session.exercises.some(e => e.sets.some(s => s.load && s.load.unit !== unit));
}

function sessionVolumeText(session: WorkoutSession, unit: WeightUnit): string {
  return (isApprox(session, unit) ? "≈" : "") + formatAmount(roundWhole(sessionVolume(session, unit))) + " " + unitLabel(unit);
}

function loggedNote(session: WorkoutSession, unit: WeightUnit): string {
  const units = new Set<WeightUnit>();
  for (const e of session.exercises) for (const s of e.sets) if (s.load) units.add(s.load.unit);
  return loggedInNote(units, unit);
}

function bestLine(exercise: SessionExercise, unit: WeightUnit): string {
  const sets = exerciseSets(exercise).filter(s => s.load);
  if (!sets.length) return "";
  let best = sets[0]!;
  for (const s of sets) {
    if (toKg(s.load!) > toKg(best.load!) || (toKg(s.load!) === toKg(best.load!) && s.reps > best.reps)) best = s;
  }
  return "Best " + displayLoad(best.load!, unit).text + " × " + best.reps;
}

function weekLabel(start: string): string {
  const end = addDays(start, 6);
  const [, sm, sd] = start.split("-").map(Number);
  const [, em, ed] = end.split("-").map(Number);
  return sm === em ? `${MONTHS[sm - 1]} ${sd} – ${ed}` : `${MONTHS[sm - 1]} ${sd} – ${MONTHS[em - 1]} ${ed}`;
}

function prTag(records: LiftRecord[]): string {
  if (records.some(r => r.kind === "heaviest")) return "Heaviest weight PR";
  if (records.some(r => r.kind === "volume")) return "Best set volume PR";
  return "";
}

interface MenuActions {
  onCopy: () => void;
  onSavePlan: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

function SessionMenu({ onClose, ...actions }: MenuActions & { onClose: () => void }) {
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const requestClose = () => {
    setClosing(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onCloseRef.current(), 130);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") requestClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = (fn: () => void) => () => { onClose(); fn(); };

  // Edit pushes a new page, so let the menu play its exit first (130ms, board 15).
  const runEdit = () => {
    haptic("selection");
    setClosing(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { onCloseRef.current(); actions.onEdit(); }, 130);
  };

  return <>
    <button type="button" className="tr-hist-menu-backdrop" aria-label="Close menu" onClick={requestClose} />
    <div role="menu" aria-label="Workout options" className={"tr-hist-menu" + (closing ? " tr-hist-menu-out" : "")}>
      <button type="button" role="menuitem" className="tr-hist-menu-item" onClick={run(actions.onCopy)}>
        <Icon name="copy" size={20} /> Copy and start
      </button>
      <button type="button" role="menuitem" className="tr-hist-menu-item" onClick={run(actions.onSavePlan)}>
        <Icon name="library" size={20} /> Save as custom plan
      </button>
      <button type="button" role="menuitem" className="tr-hist-menu-item" onClick={runEdit}>
        <Icon name="edit" size={20} /> Edit workout
      </button>
      <div className="tr-hist-menu-line" role="separator" />
      <button type="button" role="menuitem" className="tr-hist-menu-item tr-hist-menu-danger" onClick={run(actions.onDelete)}>
        <Icon name="trash" size={20} /> Delete workout
      </button>
    </div>
  </>;
}

export function PastLiftsPage() {
  const { data, setData, show } = useTraining();
  const { back, push, home } = useTrainNav();
  const { showUndoToast } = useUndoToast();
  const reduced = useReducedMotion();
  const unit = data.settings.unit;
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [leavingIds, setLeavingIds] = useState<ReadonlySet<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  const sessions = useMemo(() => liveSessions(data.sessions).sort((a, b) =>
    (a.endedAt! < b.endedAt! ? 1 : a.endedAt! > b.endedAt! ? -1 : a.date < b.date ? 1 : -1)), [data.sessions]);

  const recordsBySession = useMemo(() => {
    const map = new Map<string, LiftRecord[]>();
    for (const s of sessions) {
      const history = data.sessions.filter(h => h.endedAt && s.endedAt && h.endedAt < s.endedAt);
      map.set(s.id, sessionPRs(s, history));
    }
    return map;
  }, [sessions, data.sessions]);

  const weeks = useMemo(() => {
    const groups = new Map<string, WorkoutSession[]>();
    for (const s of sessions) {
      const start = weekStart(s.date);
      const list = groups.get(start) ?? [];
      list.push(s);
      groups.set(start, list);
    }
    return [...groups.entries()].map(([start, list]) => ({ start, sessions: list }));
  }, [sessions]);

  const subtitle = useMemo(() => {
    if (!sessions.length) return "";
    const latest = sessions[0]!;
    const month = Number(latest.date.slice(5, 7));
    const inMonth = sessions.filter(s => Number(s.date.slice(5, 7)) === month && s.date.slice(0, 4) === latest.date.slice(0, 4)).length;
    return `${sessions.length} ${sessions.length === 1 ? "workout" : "workouts"} · ${inMonth} in ${MONTHS_LONG[month - 1]}`;
  }, [sessions]);

  const copyAndStart = (session: WorkoutSession, name: string) => {
    haptic("success");
    if (data.draft) { show("logger"); return; }
    const draft = draftFromSession(session, name, unit, data.sessions);
    setData(old => old.draft ? old : { ...old, draft });
    show("logger");
  };

  const saveAsPlan = (session: WorkoutSession, name: string) => {
    haptic("selection");
    const plan = planFromSession(session, name, unit);
    setData(old => ({ ...old, plans: [...old.plans, plan] }));
    showUndoToast({
      variant: "train", message: "Saved to My plans", durationMs: 6000,
      onUndo: () => {
        haptic("light");
        setData(old => ({ ...old, plans: old.plans.filter(p => p.id !== plan.id) }));
      },
    });
  };

  const applyDelete = (id: string) => {
    const now = new Date().toISOString();
    setLeavingIds(old => { const next = new Set(old); next.delete(id); return next; });
    setData(old => ({
      ...old,
      sessions: old.sessions.map(s => s.id === id
        ? { ...s, deletedAt: now, updatedAt: now, editVersion: (s.editVersion ?? 0) + 1 } : s),
    }));
    showUndoToast({
      variant: "train", message: "Workout deleted", durationMs: 6000,
      onUndo: () => {
        haptic("light");
        const at = new Date().toISOString();
        setData(old => ({
          ...old,
          sessions: old.sessions.map(s => s.id === id
            ? { ...s, deletedAt: null, updatedAt: at, editVersion: (s.editVersion ?? 0) + 1 } : s),
        }));
      },
    });
  };

  const deleteSession = (session: WorkoutSession) => {
    haptic("warning");
    const el = cardRefs.current.get(session.id);
    const canAnimate = !reduced && el && typeof el.animate === "function";
    if (!canAnimate) { applyDelete(session.id); return; }
    setLeavingIds(old => new Set(old).add(session.id));
    const height = el!.offsetHeight;
    try {
      el!.animate(
        [{ height: height + "px", opacity: 1, marginBottom: "12px" }, { height: "0px", opacity: 0, marginBottom: "0px" }],
        { duration: 220, easing: EASE, fill: "backwards" },
      );
    } catch { /* fall through to the timed removal below */ }
    window.setTimeout(() => applyDelete(session.id), 230);
  };

  const openMenu = (id: string) => {
    if (openMenuId === id) { setOpenMenuId(null); return; }
    haptic("medium");
    setOpenMenuId(id);
  };

  if (!sessions.length) {
    return <div className="tr tr-page tr-history">
      <header className="tr-hist-head">
        <button type="button" className="tr-hist-back" onClick={() => back()}>
          <Icon name="chevronLeft" size={20} /> Train
        </button>
        <h1>Past lifts</h1>
      </header>
      <div className="tr-scroll">
        <section className="tr-card tr-hist-empty">
          <span className="tr-hist-empty-tile" aria-hidden="true"><Icon name="history" size={24} /></span>
          <h2>No past lifts yet</h2>
          <p>Finish your first workout and it will show up here. You can repeat or delete any session anytime.</p>
          <button type="button" className="tr-primary" onClick={() => home()}>Start workout</button>
        </section>
      </div>
    </div>;
  }

  let remaining = visibleCount;

  return <div className="tr tr-page tr-history">
    <header className="tr-hist-head">
      <button type="button" className="tr-hist-back" onClick={() => back()}>
        <Icon name="chevronLeft" size={20} /> Train
      </button>
      <h1>Past lifts</h1>
      <p className="tr-hist-sub">{subtitle}</p>
    </header>
    <div className="tr-scroll" onScroll={(event) => {
      const el = event.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 480) setVisibleCount(c => c + PAGE_SIZE);
    }}>
      {weeks.map(week => {
        const shown = week.sessions.slice(0, Math.max(0, remaining));
        remaining -= shown.length;
        if (!shown.length) return null;
        const weekVolume = roundWhole(week.sessions.reduce((sum, s) => sum + sessionVolume(s, unit), 0));
        const weekApprox = week.sessions.some(s => isApprox(s, unit));
        return <section key={week.start} className="tr-hist-week">
          <div className="tr-hist-week-head">
            <span>{weekLabel(week.start)}</span>
            <span>{week.sessions.length} {week.sessions.length === 1 ? "lift" : "lifts"} · {weekApprox ? "≈" : ""}{formatAmount(weekVolume)} {unitLabel(unit)}</span>
          </div>
          {shown.map(session => {
            const name = sessionName(session, data.plans);
            const records = recordsBySession.get(session.id) ?? [];
            const note = loggedNote(session, unit);
            const shownExercises = session.exercises.slice(0, 3);
            const extra = session.exercises.slice(3);
            return <div key={session.id} className="tr-hist-cardwrap" ref={el => { if (el) cardRefs.current.set(session.id, el); else cardRefs.current.delete(session.id); }}>
              <article className={"tr-card tr-hist-card" + (leavingIds.has(session.id) ? " tr-hist-leaving" : "")} aria-hidden={leavingIds.has(session.id) || undefined}>
                <div className="tr-hist-card-top">
                  <div className="tr-hist-card-title">
                    <h2>{name}</h2>
                    {/* Each fact stays on one line; the line wraps only between facts. */}
                    <p className="tr-hist-meta">
                      <span>{formatShort(session.date)}</span> · <span>{sessionDurationLabel(session)}</span> · <span>{setCount(session)} {setCount(session) === 1 ? "set" : "sets"}</span> · <span>{sessionVolumeText(session, unit)}</span>
                      {records.length ? <> · <span className="tr-hist-pr">{records.length} PR{records.length === 1 ? "" : "s"}</span></> : null}
                    </p>
                    {note ? <p className="tr-hist-note">{note}</p> : null}
                  </div>
                  <button type="button" className="tr-hist-more" aria-label="Workout options" aria-haspopup="menu" aria-expanded={openMenuId === session.id}
                    onClick={() => openMenu(session.id)}>
                    <Icon name="more" size={20} />
                  </button>
                  {openMenuId === session.id ? <SessionMenu
                    onClose={() => setOpenMenuId(null)}
                    onCopy={() => copyAndStart(session, name)}
                    onSavePlan={() => saveAsPlan(session, name)}
                    onEdit={() => push({ name: "edit-session", id: session.id })}
                    onDelete={() => deleteSession(session)}
                  /> : null}
                </div>
                <ul className="tr-hist-exercises">
                  {shownExercises.map((exercise, i) => {
                    const best = bestLine(exercise, unit);
                    return <li key={exercise.exerciseId + i}>
                      <span className="tr-hist-ex-left">
                        <ExerciseThumb exerciseId={exercise.exerciseId} size={28} />
                        <span>{exerciseSets(exercise).length} × {byId.get(exercise.exerciseId)?.name ?? "Exercise"}</span>
                      </span>
                      {best ? <span className="tr-hist-best">{best}</span> : null}
                    </li>;
                  })}
                </ul>
                {extra.length ? <p className="tr-hist-more-line">+ {extra.length} more ({extra.map(e => byId.get(e.exerciseId)?.name ?? "Exercise").join(", ")})</p> : null}
                <div className="tr-hist-rule" />
                <div className="tr-hist-card-actions">
                  <button type="button" className="tr-hist-copy" onClick={() => copyAndStart(session, name)}>
                    <Icon name="copy" size={20} /> Copy and start
                  </button>
                  <button type="button" className="tr-hist-details" onClick={() => push({ name: "session", id: session.id })}>
                    Details <Icon name="chevronRight" size={20} />
                  </button>
                </div>
              </article>
            </div>;
          })}
        </section>;
      })}
    </div>
  </div>;
}

export function SessionPage() {
  const { data, setData, show } = useTraining();
  const nav = useTrainNav();
  const { route, back, push } = nav;
  const { showUndoToast } = useUndoToast();
  const unit = data.settings.unit;
  const [menuOpen, setMenuOpen] = useState(false);
  const id = route.name === "session" ? route.id : "";
  const session = data.sessions.find(s => s.id === id);

  const records = useMemo(() => {
    if (!session?.endedAt) return [];
    const endedAt = session.endedAt;
    const history = data.sessions.filter(h => h.endedAt && h.endedAt < endedAt);
    return sessionPRs(session, history);
  }, [session, data.sessions]);

  if (!session || session.deletedAt || !session.endedAt) {
    return <div className="tr tr-page tr-history">
      <header className="tr-hist-head">
        <button type="button" className="tr-hist-back" onClick={() => back()}>
          <Icon name="chevronLeft" size={20} /> Past lifts
        </button>
      </header>
      <div className="tr-scroll"><p className="tr-hist-missing">This workout is no longer here.</p></div>
    </div>;
  }

  const name = sessionName(session, data.plans);
  const note = loggedNote(session, unit);

  const copyAndStart = () => {
    haptic("success");
    if (data.draft) { show("logger"); return; }
    const draft = draftFromSession(session, name, unit, data.sessions);
    setData(old => old.draft ? old : { ...old, draft });
    show("logger");
  };

  const saveAsPlan = () => {
    haptic("selection");
    const plan = planFromSession(session, name, unit);
    setData(old => ({ ...old, plans: [...old.plans, plan] }));
    showUndoToast({
      variant: "train", message: "Saved to My plans", durationMs: 6000,
      onUndo: () => {
        haptic("light");
        setData(old => ({ ...old, plans: old.plans.filter(p => p.id !== plan.id) }));
      },
    });
  };

  const deleteSession = () => {
    haptic("warning");
    const now = new Date().toISOString();
    setData(old => ({
      ...old,
      sessions: old.sessions.map(s => s.id === session.id
        ? { ...s, deletedAt: now, updatedAt: now, editVersion: (s.editVersion ?? 0) + 1 } : s),
    }));
    back();
    showUndoToast({
      variant: "train", message: "Workout deleted", durationMs: 6000,
      onUndo: () => {
        haptic("light");
        const at = new Date().toISOString();
        setData(old => ({
          ...old,
          sessions: old.sessions.map(s => s.id === session.id
            ? { ...s, deletedAt: null, updatedAt: at, editVersion: (s.editVersion ?? 0) + 1 } : s),
        }));
      },
    });
  };

  return <div className="tr tr-page tr-history tr-session">
    <header className="tr-hist-head">
      <div className="tr-hist-headrow">
        <button type="button" className="tr-hist-back" onClick={() => back()}>
          <Icon name="chevronLeft" size={20} /> Past lifts
        </button>
        <span className="tr-hist-menu-anchor">
          <button type="button" className="tr-hist-more" aria-label="Workout options" aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={() => { if (!menuOpen) haptic("medium"); setMenuOpen(v => !v); }}>
            <Icon name="more" size={20} />
          </button>
          {menuOpen ? <SessionMenu onClose={() => setMenuOpen(false)} onCopy={copyAndStart} onSavePlan={saveAsPlan} onEdit={() => push({ name: "edit-session", id: session.id })} onDelete={deleteSession} /> : null}
        </span>
      </div>
      <h1>{name}</h1>
      <p className="tr-hist-sub">
        {formatShort(session.date)} · {sessionDurationLabel(session)} · {setCount(session)} {setCount(session) === 1 ? "set" : "sets"} · {sessionVolumeText(session, unit)}
      </p>
      {note ? <p className="tr-hist-note">{note}</p> : null}
    </header>
    <div className="tr-scroll">
      {session.exercises.map((exercise, exerciseIndex) => {
        const exRecords = records.filter(r => r.exerciseId === exercise.exerciseId);
        const prSetIds = new Set(exRecords.map(r => r.set.id));
        const tag = prTag(exRecords);
        return <section key={exercise.exerciseId + exerciseIndex} className="tr-card tr-hist-detail-card">
          <div className="tr-hist-detail-head">
            <ExerciseThumb exerciseId={exercise.exerciseId} size={34} />
            <button type="button" className="tr-hist-exname" onClick={() => push({ name: "exercise", id: exercise.exerciseId })}>
              {byId.get(exercise.exerciseId)?.name ?? "Exercise"}
            </button>
            {tag ? <span className="tr-hist-prtag">{tag}</span> : null}
          </div>
          <div className="tr-hist-table" role="table" aria-label={byId.get(exercise.exerciseId)?.name ?? "Exercise sets"}>
            <div className="tr-hist-trow tr-hist-thead" role="row">
              <span role="columnheader">Set</span><span role="columnheader">Weight</span><span role="columnheader">Reps</span><span role="columnheader">Volume</span>
            </div>
            {exercise.sets.map((set, i) => {
              const isPr = prSetIds.has(set.id);
              const vol = set.load ? volumeIn([set], unit) : 0;
              const volApprox = set.load && set.load.unit !== unit;
              return <div key={set.id} role="row" className={"tr-hist-trow" + (isPr ? " tr-hist-prrow" : "")}>
                <span role="cell">{i + 1}</span>
                <span role="cell">{set.load ? displayLoad(set.load, unit).text : "—"}</span>
                <span role="cell">{set.reps > 0 ? set.reps : "—"}</span>
                <span role="cell" className="tr-hist-vol">{isPr ? <Icon name="trophy" size={16} /> : null}{set.load ? (volApprox ? "≈" : "") + formatAmount(roundWhole(vol)) + " " + unitLabel(unit) : "—"}</span>
              </div>;
            })}
          </div>
        </section>;
      })}
    </div>
    <footer className="tr-hist-sticky">
      <button type="button" className="tr-primary" onClick={copyAndStart}>
        <Icon name="copy" size={20} /> Copy and start
      </button>
    </footer>
  </div>;
}
