import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { monthNames, t, useT } from "../../i18n";
import { addDays, formatShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { toKg, type LiftRecord } from "../../lib/train/progress";
import { draftFromSession, planFromSession, type CustomPlan } from "../../lib/train/plans";
import { countedSets, liveSessions, sessionDurationLabel, sessionPRs, sessionVolume, weekStart } from "../../lib/train/stats";
import type { SessionExercise, WeightUnit, WorkoutSession } from "../../lib/train/types";
import { displayLoad, formatAmount, loggedInNote, roundWhole, unitLabel, volumeIn } from "../../lib/train/units";
import { byId, plans as programPlans } from "../../lib/train/workout";
import { SetBadge } from "./SetType";
import { Icon } from "../ui/Icon";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { ExerciseThumb } from "./ExerciseThumb";
import { HealthRow, HealthStatus, healthMetrics } from "./HealthWorkouts";
import { PillTabs } from "./PillTabs";
import { useTrainNav } from "./nav";
import { useTraining } from "./TrainingContext";
import "./history.css";

const EASE = "cubic-bezier(.42,0,.58,1)";
const PAGE_SIZE = 30;

export function sessionName(session: WorkoutSession, customPlans: readonly CustomPlan[]): string {
  const extra = session as unknown as { name?: unknown; customPlanId?: unknown; planId?: unknown };
  if (typeof extra.name === "string" && extra.name.trim()) return t(extra.name);
  const wantedPlan = typeof extra.customPlanId === "string" ? extra.customPlanId : typeof extra.planId === "string" ? extra.planId : null;
  if (wantedPlan) {
    const plan = customPlans.find(p => p.id === wantedPlan);
    // User-created plan names stay untouched.
    if (plan?.name.trim()) return plan.name;
  }
  if (customPlans.some(p => p.id === session.dayId) ) {
    const plan = customPlans.find(p => p.id === session.dayId);
    if (plan?.name.trim()) return plan.name;
  }
  if (session.programId && session.dayId) {
    const program = programPlans.find(p => p.id === session.programId);
    const day = program?.days.find(d => d.id === session.dayId);
    if (day?.name) return t(day.name);
  }
  return t("Workout");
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
  const amount = formatAmount(roundWhole(sessionVolume(session, unit)));
  return isApprox(session, unit)
    ? t("≈{amount} {unit}", { amount, unit: unitLabel(unit) })
    : t("{amount} {unit}", { amount, unit: unitLabel(unit) });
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
  return t("Best {load} × {reps}", { load: displayLoad(best.load!, unit).text, reps: best.reps });
}

function weekLabel(start: string): string {
  const end = addDays(start, 6);
  const [, sm, sd] = start.split("-").map(Number);
  const [, em, ed] = end.split("-").map(Number);
  const months = monthNames("short");
  return sm === em
    ? t("{month} {day} – {endDay}", { month: months[sm - 1], day: sd, endDay: ed })
    : t("{month} {day} – {endMonth} {endDay}", { month: months[sm - 1], day: sd, endMonth: months[em - 1], endDay: ed });
}

function prTag(records: LiftRecord[]): string {
  if (records.some(r => r.kind === "heaviest")) return t("Heaviest weight PR");
  if (records.some(r => r.kind === "volume")) return t("Best set volume PR");
  return "";
}

interface MenuActions {
  onCopy: () => void;
  onSavePlan: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

type CloseReason = "escape" | "backdrop" | "tab" | "action";

function SessionMenu({ onClose, ...actions }: MenuActions & { onClose: (reason: CloseReason) => void }) {
  const t = useT();
  const reduced = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Guards against double actions while the exit plays.
  const closingRef = useRef(false);
  const closeReasonRef = useRef<CloseReason>("escape");

  // Focus the first item so keyboard users land inside the menu.
  useEffect(() => {
    itemRefs.current[0]?.focus();
  }, []);

  const requestClose = useCallback((reason: CloseReason) => {
    if (closingRef.current) return;
    closingRef.current = true;
    closeReasonRef.current = reason;
    if (reduced) { onCloseRef.current(reason); return; }
    setClosing(true);
  }, [reduced]);

  // Wait for the actual exit animation after React commits the closing class.
  // This runs in an effect (not inside requestClose) so the exit animation is
  // already applied when we listen — calling getAnimations() synchronously in
  // requestClose would see the finished enter animation and snap the exit off.
  // The cleanup cancels the bounded timeout and listener on unmount so a stale
  // callback cannot close a newer menu or steal focus from a pushed page.
  useEffect(() => {
    if (!closing) return;
    const el = menuRef.current;
    const reason = closeReasonRef.current;
    let cancelled = false;
    let timeoutId: number | null = null;

    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      if (timeoutId !== null) { window.clearTimeout(timeoutId); timeoutId = null; }
      onCloseRef.current(reason);
    };

    // Bounded fallback: if animationend never fires, close anyway.
    // 180ms > 140ms CSS exit duration, leaving buffer for the event.
    timeoutId = window.setTimeout(finish, 180);

    if (!el) {
      return () => {
        cancelled = true;
        if (timeoutId !== null) window.clearTimeout(timeoutId);
      };
    }

    const onAnimEnd = (event: AnimationEvent) => {
      if (event.target === el) finish();
    };
    el.addEventListener("animationend", onAnimEnd);
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      el.removeEventListener("animationend", onAnimEnd);
    };
  }, [closing]);

  // Commit the action immediately, then play the exit. No stale delay.
  const run = (fn: () => void) => () => {
    if (closingRef.current) return;
    fn();
    requestClose("action");
  };

  const runEdit = () => {
    if (closingRef.current) return;
    haptic("selection");
    actions.onEdit();
    requestClose("action");
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Capture phase + stopPropagation so Escape never bubbles to parents.
        event.preventDefault();
        event.stopPropagation();
        requestClose("escape");
        return;
      }
      if (event.key === "Tab") { requestClose("tab"); return; }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = itemRefs.current.filter((el): el is HTMLButtonElement => !!el);
        if (!items.length) return;
        const current = items.findIndex(el => el === document.activeElement);
        const next = event.key === "ArrowDown"
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length;
        items[next]?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [requestClose]);

  return <>
    <button type="button" className="tr-hist-menu-backdrop" aria-label={t("Close menu")} onClick={() => requestClose("backdrop")} tabIndex={-1} />
    <div ref={menuRef} role="menu" aria-label={t("Workout options")} className={"tr-hist-menu" + (closing ? " tr-hist-menu-out" : "")}>
      <button ref={el => { itemRefs.current[0] = el; }} type="button" role="menuitem" className="tr-hist-menu-item" tabIndex={-1} onClick={run(actions.onCopy)}>
        <Icon name="copy" size={20} /> {t("Copy and start")}
      </button>
      <button ref={el => { itemRefs.current[1] = el; }} type="button" role="menuitem" className="tr-hist-menu-item" tabIndex={-1} onClick={run(actions.onSavePlan)}>
        <Icon name="library" size={20} /> {t("Save as custom plan")}
      </button>
      <button ref={el => { itemRefs.current[2] = el; }} type="button" role="menuitem" className="tr-hist-menu-item" tabIndex={-1} onClick={runEdit}>
        <Icon name="edit" size={20} /> {t("Edit workout")}
      </button>
      <div className="tr-hist-menu-line" role="separator" />
      <button ref={el => { itemRefs.current[3] = el; }} type="button" role="menuitem" className="tr-hist-menu-item tr-hist-menu-danger" tabIndex={-1} onClick={run(actions.onDelete)}>
        <Icon name="trash" size={20} /> {t("Delete workout")}
      </button>
    </div>
  </>;
}

export function PastLiftsPage() {
  const t = useT();
  const { data, setData, show, health } = useTraining();
  const { back, push, home } = useTrainNav();
  const { showUndoToast } = useUndoToast();
  const reduced = useReducedMotion();
  const unit = data.settings.unit;
  /** Exercise display name: catalog names through t(), the person's own untouched. */
  const exerciseName = (id: string) => {
    const ex = byId.get(id);
    return ex ? (id.startsWith("custom-") ? ex.name : t(ex.name)) : t("Exercise");
  };
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [leavingIds, setLeavingIds] = useState<ReadonlySet<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const menuButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  const byEndedAtDesc = (a: WorkoutSession, b: WorkoutSession) =>
    (a.endedAt! < b.endedAt! ? 1 : a.endedAt! > b.endedAt! ? -1 : a.date < b.date ? 1 : -1);

  // Live (non-deleted) sessions drive stats, PRs, weeks and the subtitle.
  const timeline = health?.sessions ?? data.sessions;
  const everything = useMemo(() => liveSessions(timeline).sort(byEndedAtDesc), [timeline]);
  // Apple Health sits behind a source pill, on phones that have it.
  const sources = !!health && health.status !== "hidden";
  const [source, setSource] = useState<"all" | "mike" | "health">("all");
  const fromHealth = health?.byId;
  const live = useMemo(() => source === "all" ? everything
    : everything.filter(s => (source === "health") === !!fromHealth?.has(s.id)), [everything, source, fromHealth]);

  // The render list also keeps recently-deleted sessions just long enough to
  // play their cosmetic exit; they are inert and excluded from all stats.
  const sessions = useMemo(() => {
    if (!leavingIds.size) return live;
    const leaving = data.sessions.filter(s => s.deletedAt && s.endedAt && leavingIds.has(s.id));
    return [...live, ...leaving].sort(byEndedAtDesc);
  }, [live, data.sessions, leavingIds]);

  const recordsBySession = useMemo(() => {
    const map = new Map<string, LiftRecord[]>();
    for (const s of live) {
      if (!s.exercises.length) continue;
      // Deleted sessions never count toward another session's PRs.
      const history = data.sessions.filter(h => !h.deletedAt && h.endedAt && s.endedAt && h.endedAt < s.endedAt);
      map.set(s.id, sessionPRs(s, history));
    }
    return map;
  }, [live, data.sessions]);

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
    if (!live.length) return "";
    const latest = live[0]!;
    const month = Number(latest.date.slice(5, 7));
    const inMonth = live.filter(s => Number(s.date.slice(5, 7)) === month && s.date.slice(0, 4) === latest.date.slice(0, 4)).length;
    return t("{count, plural, one {# workout} other {# workouts}} · {inMonth} in {month}", { count: live.length, inMonth, month: monthNames("long")[month - 1] });
  }, [live, t]);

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
      variant: "train", message: t("Saved to My plans"), durationMs: 6000,
      onUndo: () => {
        haptic("light");
        setData(old => ({ ...old, plans: old.plans.filter(p => p.id !== plan.id) }));
      },
    });
  };

  const applyDelete = (id: string) => {
    const now = new Date().toISOString();
    setData(old => ({
      ...old,
      sessions: old.sessions.map(s => s.id === id
        ? { ...s, deletedAt: now, updatedAt: now, editVersion: (s.editVersion ?? 0) + 1 } : s),
    }));
    showUndoToast({
      variant: "train", message: t("Workout deleted"), durationMs: 6000,
      onUndo: () => {
        haptic("light");
        const at = new Date().toISOString();
        // Drop any in-flight exit so a restored session is fully interactive.
        setLeavingIds(old => { const next = new Set(old); next.delete(id); return next; });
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
    // Commit the delete immediately so navigation can never lose it.
    applyDelete(session.id);
    // The exit below is purely cosmetic; the data is already committed.
    const el = cardRefs.current.get(session.id);
    const canAnimate = !reduced && el && typeof el.animate === "function";
    if (!canAnimate) return;
    setLeavingIds(old => new Set(old).add(session.id));
    const height = el!.offsetHeight;
    try {
      el!.animate(
        [{ height: height + "px", opacity: 1, marginBottom: "12px" }, { height: "0px", opacity: 0, marginBottom: "0px" }],
        { duration: 220, easing: EASE, fill: "backwards" },
      );
    } catch { /* cosmetic only */ }
    window.setTimeout(() => {
      setLeavingIds(old => { const next = new Set(old); next.delete(session.id); return next; });
    }, 230);
  };

  const openMenu = (id: string) => {
    if (openMenuId === id) { setOpenMenuId(null); return; }
    haptic("medium");
    setOpenMenuId(id);
  };

  // The list grows as its end comes near, whichever element is scrolling.
  const end = useRef<HTMLDivElement>(null);
  const total = sessions.length;
  useEffect(() => {
    const el = end.current;
    if (!el || visibleCount >= total) return;
    if (typeof IntersectionObserver !== "function") { setVisibleCount(total); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setVisibleCount(c => c + PAGE_SIZE);
    }, { rootMargin: "0px 0px 900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visibleCount, total]);

  let remaining = visibleCount;

  return <div className="tr tr-page tr-history">
    <header className="tr-hist-head">
      <button type="button" className="tr-hist-back" onClick={() => back()}>
        <Icon name="chevronLeft" size={20} /> {t("Train")}
      </button>
      <h1>{t("History")}</h1>
      {subtitle && <p className="tr-hist-sub">{subtitle}</p>}
    </header>
    {sources && <PillTabs label={t("Source")} testId="train-history-source" value={source}
      onChange={next => { setSource(next); setVisibleCount(PAGE_SIZE); setOpenMenuId(null); }}
      items={[{ id: "all", label: t("All") }, { id: "mike", label: "Mike" }, { id: "health", label: "Apple Health" }]}/>}
    <div className="tr-scroll tr-hist-list" key={source}>
      {source === "health" && <HealthStatus/>}
      {!live.length && source !== "health" && <section className="tr-card tr-hist-empty">
        <span className="tr-hist-empty-tile" aria-hidden="true"><Icon name="history" size={24} /></span>
        <h2>{t("No past lifts yet")}</h2>
        <p>{t("Finish your first workout and it will show up here. You can repeat or delete any session anytime.")}</p>
        <button type="button" className="tr-primary" onClick={() => home()}>{t("Start workout")}</button>
        <button type="button" className="tr-hist-import" onClick={() => { haptic("selection"); push({ name: "import" }); }}>{t("Import workouts")}</button>
      </section>}
      {weeks.map(week => {
        const shown = week.sessions.slice(0, Math.max(0, remaining));
        remaining -= shown.length;
        if (!shown.length) return null;
        const weekVolume = roundWhole(week.sessions.reduce((sum, s) => sum + sessionVolume(s, unit), 0));
        const weekApprox = week.sessions.some(s => isApprox(s, unit));
        const anyHealth = week.sessions.some(s => !s.exercises.length);
        return <section key={week.start} className="tr-hist-week">
          <div className="tr-hist-week-head">
            <span>{weekLabel(week.start)}</span>
            <span>{anyHealth
              ? t("{count, plural, one {# workout} other {# workouts}}", { count: week.sessions.length })
              : t("{count, plural, one {# lift} other {# lifts}}", { count: week.sessions.length })}{weekVolume > 0 && <> · {weekApprox
              ? t("≈{amount} {unit}", { amount: formatAmount(weekVolume), unit: unitLabel(unit) })
              : t("{amount} {unit}", { amount: formatAmount(weekVolume), unit: unitLabel(unit) })}</>}</span>
          </div>
          {shown.map(session => {
            const row = health?.byId.get(session.id);
            if (row && !session.exercises.length) return <div key={session.id} className="tr-card tr-health-history">
              <HealthRow row={row}/>
            </div>;
            const name = sessionName(session, data.plans);
            const records = recordsBySession.get(session.id) ?? [];
            const note = loggedNote(session, unit);
            const shownExercises = session.exercises.slice(0, 3);
            const extra = session.exercises.slice(3);
            return <div key={session.id} className="tr-hist-cardwrap" ref={el => { if (el) cardRefs.current.set(session.id, el); else cardRefs.current.delete(session.id); }}>
              <article className={"tr-card tr-hist-card" + (leavingIds.has(session.id) ? " tr-hist-leaving" : "")} aria-hidden={leavingIds.has(session.id) || undefined} {...(leavingIds.has(session.id) ? { inert: "" } : {})}>
                <div className="tr-hist-card-top">
                  <div className="tr-hist-card-title">
                    <h2>{name}</h2>
                    {row && <small>{row.source} · {healthMetrics(row)}</small>}
                    {/* Each fact stays on one line; the line wraps only between facts. */}
                    <p className="tr-hist-meta">
                      <span>{formatShort(session.date)}</span> · {!row && <><span>{sessionDurationLabel(session)}</span> · </>}<span>{t("{count, plural, one {# set} other {# sets}}", { count: setCount(session) })}</span> · <span>{sessionVolumeText(session, unit)}</span>
                      {records.length ? <> · <span className="tr-hist-pr">{t("{count, plural, one {# PR} other {# PRs}}", { count: records.length })}</span></> : null}
                    </p>
                    {note ? <p className="tr-hist-note">{note}</p> : null}
                  </div>
                  <button type="button" className="tr-hist-more" aria-label={t("Workout options")} aria-haspopup="menu" aria-expanded={openMenuId === session.id}
                    ref={el => { if (el) menuButtonRefs.current.set(session.id, el); else menuButtonRefs.current.delete(session.id); }}
                    onClick={() => openMenu(session.id)}>
                    <Icon name="more" size={20} />
                  </button>
                  {openMenuId === session.id ? <SessionMenu
                    onClose={(reason) => {
                      setOpenMenuId(null);
                      // Restore focus to the trigger only for deliberate
                      // dismissals (Escape, backdrop). Tab keeps its natural
                      // focus movement; actions may navigate away (edit pushes
                      // a page) and must not be overridden.
                      if (reason === "escape" || reason === "backdrop") {
                        menuButtonRefs.current.get(session.id)?.focus();
                      }
                    }}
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
                        <span>{t("{count} × {name}", { count: exerciseSets(exercise).length, name: exerciseName(exercise.exerciseId) })}</span>
                      </span>
                      {best ? <span className="tr-hist-best">{best}</span> : null}
                    </li>;
                  })}
                </ul>
                {extra.length ? <p className="tr-hist-more-line">{t("+ {count} more ({names})", { count: extra.length, names: extra.map(e => exerciseName(e.exerciseId)).join(", ") })}</p> : null}
                <div className="tr-hist-rule" />
                <div className="tr-hist-card-actions">
                  <button type="button" className="tr-hist-copy" onClick={() => copyAndStart(session, name)}>
                    <Icon name="copy" size={20} /> {t("Copy and start")}
                  </button>
                  <button type="button" className="tr-hist-details" onClick={() => push({ name: "session", id: session.id })}>
                    {t("Details")} <Icon name="chevronRight" size={20} />
                  </button>
                </div>
              </article>
            </div>;
          })}
        </section>;
      })}
      <div ref={end} aria-hidden="true"/>
    </div>
  </div>;
}

export function SessionPage() {
  const t = useT();
  const { data, setData, show } = useTraining();
  const nav = useTrainNav();
  const { route, back, push } = nav;
  const { showUndoToast } = useUndoToast();
  const unit = data.settings.unit;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const id = route.name === "session" ? route.id : "";
  const session = data.sessions.find(s => s.id === id);
  /** Exercise display name: catalog names through t(), the person's own untouched. */
  const exerciseName = (id: string) => {
    const ex = byId.get(id);
    return ex ? (id.startsWith("custom-") ? ex.name : t(ex.name)) : t("Exercise");
  };

  const records = useMemo(() => {
    if (!session?.endedAt) return [];
    const endedAt = session.endedAt;
    // Deleted sessions never count toward this session's PRs.
    const history = data.sessions.filter(h => !h.deletedAt && h.endedAt && h.endedAt < endedAt);
    return sessionPRs(session, history);
  }, [session, data.sessions]);

  if (!session || session.deletedAt || !session.endedAt) {
    return <div className="tr tr-page tr-history">
      <header className="tr-hist-head">
        <button type="button" className="tr-hist-back" onClick={() => back()}>
          <Icon name="chevronLeft" size={20} /> {nav.backLabel ?? t("History")}
        </button>
      </header>
      <div className="tr-scroll"><p className="tr-hist-missing">{t("This workout is no longer here.")}</p></div>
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
      variant: "train", message: t("Saved to My plans"), durationMs: 6000,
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
      variant: "train", message: t("Workout deleted"), durationMs: 6000,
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
          <Icon name="chevronLeft" size={20} /> {nav.backLabel ?? t("History")}
        </button>
        <span className="tr-hist-headrow-actions">
          <button type="button" className="tr-hist-edit-btn" onClick={() => { haptic("selection"); push({ name: "edit-session", id: session.id }); }}>
            <Icon name="edit" size={16} /> {t("Edit")}
          </button>
          <span className="tr-hist-menu-anchor">
            <button type="button" className="tr-hist-more" aria-label={t("Workout options")} aria-haspopup="menu" aria-expanded={menuOpen}
              ref={menuButtonRef}
              onClick={() => { if (!menuOpen) haptic("medium"); setMenuOpen(v => !v); }}>
              <Icon name="more" size={20} />
            </button>
            {menuOpen ? <SessionMenu onClose={(reason) => {
              setMenuOpen(false);
              if (reason === "escape" || reason === "backdrop") menuButtonRef.current?.focus();
            }} onCopy={copyAndStart} onSavePlan={saveAsPlan} onEdit={() => push({ name: "edit-session", id: session.id })} onDelete={deleteSession} /> : null}
          </span>
        </span>
      </div>
      <h1>{name}</h1>
      <p className="tr-hist-sub">
        {formatShort(session.date)} · {sessionDurationLabel(session)} · {t("{count, plural, one {# set} other {# sets}}", { count: setCount(session) })} · {sessionVolumeText(session, unit)}
      </p>
      {note ? <p className="tr-hist-note">{note}</p> : null}
    </header>
    <div className="tr-scroll">
      {session.note ? <p className="tr-hist-usernote">{session.note}</p> : null}
      {session.exercises.map((exercise, exerciseIndex) => {
        const exRecords = records.filter(r => r.exerciseId === exercise.exerciseId);
        const prSetIds = new Set(exRecords.map(r => r.set.id));
        const tag = prTag(exRecords);
        return <section key={exercise.exerciseId + exerciseIndex} className="tr-card tr-hist-detail-card">
          <div className="tr-hist-detail-head">
            <ExerciseThumb exerciseId={exercise.exerciseId} size={34} />
            <button type="button" className="tr-hist-exname" onClick={() => push({ name: "exercise", id: exercise.exerciseId })}>
              {exerciseName(exercise.exerciseId)}
            </button>
            {tag ? <span className="tr-hist-prtag">{tag}</span> : null}
          </div>
          <div className="tr-hist-table" role="table" aria-label={byId.get(exercise.exerciseId) ? exerciseName(exercise.exerciseId) : t("Exercise sets")}>
            <div className="tr-hist-trow tr-hist-thead" role="row">
              <span role="columnheader">{t("Set")}</span><span role="columnheader">{t("Weight")}</span><span role="columnheader">{t("Reps")}</span><span role="columnheader">{t("Volume")}</span>
            </div>
            {exercise.sets.map((set, i) => {
              const isPr = prSetIds.has(set.id);
              const vol = set.load ? volumeIn([set], unit) : 0;
              const volApprox = set.load && set.load.unit !== unit;
              return <div key={set.id} role="row" className={"tr-hist-trow" + (isPr ? " tr-hist-prrow" : "")}>
                <span role="cell"><SetBadge index={i + 1} kind={set.kind}/></span>
                <span role="cell">{set.load ? displayLoad(set.load, unit).text : "—"}</span>
                <span role="cell">{set.reps > 0 ? set.reps : "—"}</span>
                <span role="cell" className="tr-hist-vol">{isPr ? <Icon name="trophy" size={16} /> : null}{set.load
                  ? volApprox
                    ? t("≈{amount} {unit}", { amount: formatAmount(roundWhole(vol)), unit: unitLabel(unit) })
                    : t("{amount} {unit}", { amount: formatAmount(roundWhole(vol)), unit: unitLabel(unit) })
                  : "—"}</span>
              </div>;
            })}
          </div>
          {exercise.note ? <p className="tr-hist-usernote">{exercise.note}</p> : null}
        </section>;
      })}
    </div>
    <footer className="tr-hist-sticky">
      <button type="button" className="tr-primary" onClick={copyAndStart}>
        <Icon name="copy" size={20} /> {t("Copy and start")}
      </button>
    </footer>
  </div>;
}
