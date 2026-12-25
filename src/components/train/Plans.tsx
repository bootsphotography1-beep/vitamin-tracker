import { SetNumber, useSetTypeMenu } from "./SetType";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { t, useT } from "../../i18n";
import { PillTabs } from "./PillTabs";
import { haptic } from "../../lib/haptics";
import { canSavePlan, draftFromPlan, move, newPlan, newPlanExercise, newPlanSet, planSummary, programToCustomPlan, type CustomPlan, type PlanExercise } from "../../lib/train/plans";
import type { Program, WeightUnit } from "../../lib/train/types";
import { unitLabel } from "../../lib/train/units";
import { byId, clock, groups, plans as programPlans, restInput, startHintedDraft } from "../../lib/train/workout";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon, type IconName } from "../ui/Icon";
import { ExercisePicker } from "./Exercises";
import { ExerciseThumb } from "./ExerciseThumb";
import { useTrainNav } from "./nav";
import { Sheet } from "./shared";
import { createWeightSwitcher } from "./unitSwitchModel";
import { useTraining } from "./TrainingContext";
import "./plans.css";

/* Plans & programs (frames 02–05, motion board 15): custom plans next to
 * Mike's free library, and the full-page plan editor with drag reorder. */

export function PopMenu({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const t = useT();
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const requestClose = useCallback(() => {
    setClosing(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onCloseRef.current(), 130);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") requestClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); window.clearTimeout(timer.current); };
  }, [requestClose]);

  return <>
    <button type="button" className="tr-plan-menu-backdrop" aria-label={t("Close menu")} onClick={requestClose} />
    <div role="menu" aria-label={label} className={"tr-plan-menu" + (closing ? " tr-plan-menu-out" : "")}
      onClickCapture={(event) => { if ((event.target as HTMLElement).closest("button")) requestClose(); }}>
      {children}
    </div>
  </>;
}

function MenuItem({ icon, label, danger = false, onClick }: { icon: IconName; label: string; danger?: boolean; onClick: () => void }) {
  return <button type="button" role="menuitem" className={"tr-plan-menu-item" + (danger ? " tr-plan-menu-danger" : "")}
    onClick={() => { haptic(danger ? "warning" : "selection"); onClick(); }}>
    <Icon name={icon} size={20} />{label}
  </button>;
}

export function PlansPage() {
  const t = useT();
  const { data, setData, show } = useTraining();
  const { back, push } = useTrainNav();
  const { showUndoToast } = useUndoToast();
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [preview, setPreview] = useState<Program>();
  const [day, setDay] = useState(0);

  const current = programPlans.find(p => p.id === data.planId);
  /** Exercise display name for preview slots; "" when the id no longer resolves, as before. */
  const slotExerciseName = (id: string) => {
    const ex = byId.get(id);
    return ex ? (id.startsWith("custom-") ? ex.name : t(ex.name)) : "";
  };

  const startCustom = (plan: CustomPlan) => {
    if (data.draft) { show("logger"); return; }
    const draft = draftFromPlan(plan, data.settings.unit, data.sessions);
    setData(old => old.draft ? old : { ...old, draft });
    show("logger");
  };

  const startProgram = (program: Program, index: number) => {
    haptic("success");
    setPreview(undefined);
    if (data.draft) { show("logger"); return; }
    const draft = startHintedDraft(data.settings.unit, data.sessions, program, index);
    setData(old => old.draft ? old : { ...old, draft, planId: program.id, programPicked: true, day: index });
    show("logger");
  };

  const editProgramCopy = (program: Program, index: number) => {
    haptic("selection");
    const copy = programToCustomPlan(program, index, data.settings.unit);
    setData(old => ({ ...old, plans: [...old.plans, copy] }));
    setPreview(undefined);
    push({ name: "plan", id: copy.id });
  };

  const duplicatePlan = (plan: CustomPlan) => {
    const at = new Date().toISOString();
    const copy: CustomPlan = {
      ...plan, id: crypto.randomUUID(), name: t("{name} copy", { name: plan.name }), createdAt: at, updatedAt: at,
      exercises: plan.exercises.map(e => ({
        ...e, id: crypto.randomUUID(),
        sets: e.sets.map(s => ({ ...s, id: crypto.randomUUID() })),
      })),
    };
    setData(old => {
      const plans = [...old.plans];
      const i = plans.findIndex(p => p.id === plan.id);
      if (i >= 0) plans.splice(i + 1, 0, copy); else plans.push(copy);
      return { ...old, plans };
    });
    showUndoToast({
      variant: "train", message: t("Plan duplicated"), durationMs: 6000,
      onUndo: () => {
        haptic("light");
        setData(old => ({ ...old, plans: old.plans.filter(p => p.id !== copy.id) }));
      },
    });
  };

  const deletePlan = (plan: CustomPlan) => {
    setOpenMenuId(null);
    const index = data.plans.findIndex(p => p.id === plan.id);
    setData(old => ({ ...old, plans: old.plans.filter(p => p.id !== plan.id) }));
    showUndoToast({
      variant: "train", message: t("Plan deleted"), durationMs: 6000,
      onUndo: () => {
        haptic("light");
        setData(old => {
          const plans = [...old.plans];
          plans.splice(Math.min(Math.max(index, 0), plans.length), 0, plan);
          return { ...old, plans };
        });
      },
    });
  };

  const toggleGroup = (i: number) => {
    haptic("selection");
    setExpanded(open => open === i ? null : i);
  };

  return <div className="tr tr-page tr-plans-page">
    <header className="tr-plans-head">
      <button type="button" className="tr-plans-back" onClick={() => back()}>
        <Icon name="chevronLeft" size={20} /> {t("Train")}
      </button>
      <h1>{t("Plans & programs")}</h1>
      <p>{t("Your custom plans and Mike’s free library.")}</p>
    </header>
    <div className="tr-scroll">
      <div className="tr-plan-section-head">
        <h2>{t("My plans")}</h2>
        <button type="button" className="tr-plan-new" onClick={() => push({ name: "plan" })}>
          <Icon name="plus" size={16} /> {t("New plan")}
        </button>
      </div>

      {!data.plans.length ? (
        <section className="tr-card tr-plan-emptycard">
          <span className="tr-plan-empty-tile" aria-hidden="true"><Icon name="library" size={20} /></span>
          <span className="tr-plan-empty-text">
            <strong>{t("No custom plans yet")}</strong>
            <small>{t("Build a repeatable lift with your own exercises, sets and rest times.")}</small>
          </span>
          <button type="button" className="tr-primary tr-plan-create" onClick={() => push({ name: "plan" })}>
            <Icon name="plus" size={20} /> {t("Create a plan")}
          </button>
        </section>
      ) : data.plans.map(plan => (
        <div className="tr-card tr-plan-card" key={plan.id}>
          <button type="button" className="tr-plan-card-main" onClick={() => push({ name: "plan", id: plan.id })}>
            <span className="tr-plan-tile" aria-hidden="true"><Icon name="train" size={20} /></span>
            <span className="tr-plan-card-text">
              <strong>{plan.name}</strong>
              <small>{planSummary(plan)}</small>
            </span>
          </button>
          <span className="tr-plan-menu-anchor">
            <button type="button" className="tr-plan-more" aria-label={t("Plan options")} aria-haspopup="menu"
              aria-expanded={openMenuId === plan.id}
              onClick={() => {
                if (openMenuId !== plan.id) haptic("medium");
                setOpenMenuId(open => open === plan.id ? null : plan.id);
              }}>
              <Icon name="more" size={20} />
            </button>
            {openMenuId === plan.id && <PopMenu label={t("Plan options")} onClose={() => setOpenMenuId(null)}>
              <MenuItem icon="play" label={data.draft ? t("Resume workout") : t("Start")} onClick={() => startCustom(plan)} />
              <MenuItem icon="edit" label={t("Edit")} onClick={() => push({ name: "plan", id: plan.id })} />
              <MenuItem icon="copy" label={t("Duplicate")} onClick={() => duplicatePlan(plan)} />
              <div className="tr-plan-menu-line" role="separator" />
              <MenuItem icon="trash" label={t("Delete")} danger onClick={() => deletePlan(plan)} />
            </PopMenu>}
          </span>
          <Icon name="chevronRight" size={20} className="tr-plan-card-chev" />
        </div>
      ))}

      <div className="tr-plan-section-head tr-plan-library-head">
        <h2>{t("Program library")}</h2>
        <span>{t("All free")}</span>
      </div>

      <div className="tr-groups tr-plan-groups">{groups.map((g, i) => (
        <section className="tr-card" key={g.icon}>
          <button type="button" className="tr-line" aria-expanded={expanded === i} onClick={() => toggleGroup(i)}>
            <span className="tr-tile"><Icon name={g.icon as IconName} /></span>
            <span>{g.name}<small>{t("{count} programs", { count: g.plans.length })}{current && g.plans.includes(current) ? t(" · you’re on {name} {count}-day", { name: t(current.name), count: current.days.length }) : ""}</small></span>
            <Icon name="chevronDown" className="tr-caret" />
          </button>
          <div className="tr-collapse" data-open={expanded === i} {...(expanded !== i ? { inert: "" } : {})}><div>
            {g.plans.map(p => (
              <button type="button" key={p.id} className="tr-line" onClick={() => { setDay(current?.id === p.id ? data.day : 0); setPreview(p); }}>
                <span>{t(p.name)}<small>{p.days.length > 1 ? t("{days} days a week · {minutes} min", { days: p.daysPerWeek, minutes: p.sessionMinutes }) : t(p.summary)}</small></span>
                <Icon name="chevronRight" />
              </button>
            ))}
          </div></div>
        </section>
      ))}</div>
    </div>

    <Sheet open={!!preview} close={() => setPreview(undefined)} label={t("Program detail")}>
      {preview && <>
        <h2>{t(preview.name)}</h2><p>{t(preview.summary)}</p>
        <PillTabs label={t("Program days")} testId="program-day-tabs" value={day} onChange={setDay}
          items={preview.days.map((d, i) => ({ id: i, label: t(d.name) }))}/>
        {(preview.days[day] ?? preview.days[0]).slots.map(s => (
          <div className="tr-detail" key={s.id}>{slotExerciseName(s.exerciseId)} <span>{t("{sets} × {min}–{max}", { sets: s.sets, min: s.reps.min, max: s.reps.max })}</span></div>
        ))}
        <button type="button" className="tr-primary" onClick={() => startProgram(preview, day)}>
          {data.draft ? t("Resume workout") : t("Start this program")}
        </button>
        <button type="button" className="tr-secondary tr-plan-edit-copy" onClick={() => editProgramCopy(preview, day)}>
          <Icon name="edit" size={16} /> {t("Edit a copy")}
        </button>
      </>}
    </Sheet>
  </div>;
}

interface DragState { id: string; from: number; dy: number; target: number; step: number; settling: boolean }
interface DragInfo { from: number; startY: number; step: number; midpoints: number[] }

function clonePlan(plan: CustomPlan): CustomPlan {
  return JSON.parse(JSON.stringify(plan)) as CustomPlan;
}

/** The editor always shows the unit from Settings; a plan typed in the other
 *  one is converted when it opens and stays as it was unless it is saved. */
function planInUnit(plan: CustomPlan, unit: WeightUnit): CustomPlan {
  if (plan.unit === unit) return plan;
  const convertWeight = createWeightSwitcher();
  return { ...plan, unit, exercises: plan.exercises.map(ex => ({
    ...ex, sets: ex.sets.map(s => ({ ...s, weight: convertWeight(s.id, { weight: s.weight, unit: plan.unit }, unit) })),
  })) };
}

function formatRest(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(-4);
  return digits.length < 3 ? digits : digits.slice(0, -2) + ":" + digits.slice(-2);
}

/** Collapsed-card summary, e.g. "3 sets · 8–12 reps" (typed reps only). */
function exerciseSummary(exercise: PlanExercise): string {
  const count = exercise.sets.length;
  const sets = t("{count, plural, one {# set} other {# sets}}", { count });
  const reps = exercise.sets.map(s => parseInt(s.reps, 10)).filter(n => Number.isFinite(n) && n > 0);
  if (!reps.length) return sets;
  const min = Math.min(...reps), max = Math.max(...reps);
  return t("{sets} · {reps}", {
    sets,
    reps: min === max
      ? t("{count, plural, one {# rep} other {# reps}}", { count: min })
      : t("{min}–{max} reps", { min, max }),
  });
}

export function PlanEditorPage() {
  const t = useT();
  const { data, setData } = useTraining();
  const { route, back } = useTrainNav();
  const { showUndoToast, dismissUndoToast } = useUndoToast();
  // An Undo for an edit inside this editor can't act once the editor is gone.
  const editorToast = useRef(false);
  useEffect(() => () => { if (editorToast.current) dismissUndoToast(); }, [dismissUndoToast]);
  const reduced = useReducedMotion();
  const id = route.name === "plan" ? route.id : undefined;
  const existing = id ? data.plans.find(p => p.id === id) : undefined;
  const missing = !!id && !existing;

  const setMenu = useSetTypeMenu();
  const [plan, setPlan] = useState<CustomPlan>(() => existing ? planInUnit(clonePlan(existing), data.settings.unit) : newPlan(data.settings.unit));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>({});
  const [restDraft, setRestDraft] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState<DragState | null>(null);
  const [settleId, setSettleId] = useState<string | null>(null);
  // Exercise cards start collapsed; only the last one added in this edit
  // session opens expanded (see addExercises). Manual toggles are kept here.
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragInfoRef = useRef<DragInfo | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  const applyDrag = (next: DragState | null) => { dragRef.current = next; setDrag(next); };

  const updateExercise = useCallback((exerciseId: string, fn: (e: PlanExercise) => PlanExercise) => {
    setPlan(p => ({ ...p, exercises: p.exercises.map(e => e.id === exerciseId ? fn(e) : e) }));
  }, []);

  const openPicker = () => { haptic("medium"); setPickerOpen(true); };

  const addExercises = (ids: string[]) => {
    if (ids.length) {
      const added = ids.map(exerciseId => newPlanExercise(exerciseId));
      const last = added[added.length - 1]!;
      setPlan(p => ({ ...p, exercises: [...p.exercises, ...added] }));
      // Just added: the last one opens (the only card open), scrolls into view.
      setExpandedIds({ [last.id]: true });
      setPendingScrollId(last.id);
    }
    setPickerOpen(false);
  };

  useEffect(() => {
    if (!pendingScrollId) return;
    const target = pendingScrollId;
    setPendingScrollId(null);
    try {
      cardRefs.current.get(target)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
    } catch { /* scrolling is best effort */ }
  }, [pendingScrollId, plan.exercises, reduced]);

  const toggleExercise = (exerciseId: string) => {
    haptic("selection");
    setExpandedIds(s => ({ ...s, [exerciseId]: !s[exerciseId] }));
  };

  const removeExercise = (exercise: PlanExercise, index: number) => {
    const wasExpanded = !!expandedIds[exercise.id];
    setPlan(p => ({ ...p, exercises: p.exercises.filter(e => e.id !== exercise.id) }));
    setExpandedIds(s => { const next = { ...s }; delete next[exercise.id]; return next; });
    editorToast.current = true;
    showUndoToast({
      variant: "train", message: t("Exercise removed"), durationMs: 6000,
      onUndo: () => {
        haptic("light");
        if (wasExpanded) setExpandedIds(s => ({ ...s, [exercise.id]: true }));
        setPlan(p => {
          const exercises = [...p.exercises];
          exercises.splice(Math.min(Math.max(index, 0), exercises.length), 0, exercise);
          return { ...p, exercises };
        });
      },
    });
  };

  const toggleNotes = (exerciseId: string) => {
    haptic("selection");
    setOpenNotes(s => ({ ...s, [exerciseId]: !s[exerciseId] }));
  };

  const save = () => {
    if (!canSavePlan(plan)) return;
    haptic("success");
    const saved: CustomPlan = { ...plan, name: plan.name.trim(), updatedAt: new Date().toISOString() };
    setData(old => {
      const i = old.plans.findIndex(p => p.id === saved.id);
      if (i < 0) return { ...old, plans: [...old.plans, saved] };
      const plans = [...old.plans];
      plans[i] = saved;
      return { ...old, plans };
    });
    back();
  };

  const deletePlan = () => {
    if (!existing) return;
    const index = data.plans.findIndex(p => p.id === existing.id);
    const removed = existing;
    setData(old => ({ ...old, plans: old.plans.filter(p => p.id !== removed.id) }));
    back();
    showUndoToast({
      variant: "train", message: t("Plan deleted"), durationMs: 6000,
      onUndo: () => {
        haptic("light");
        setData(old => {
          const plans = [...old.plans];
          plans.splice(Math.min(Math.max(index, 0), plans.length), 0, removed);
          return { ...old, plans };
        });
      },
    });
  };

  /* Drag reorder: pointer on the handle lifts the card, it follows 1:1
   * (transform only), siblings shift across midpoints, release settles. */
  const onHandleDown = (event: ReactPointerEvent<HTMLButtonElement>, index: number, exercise: PlanExercise) => {
    if (event.button > 0) return;
    const rects = plan.exercises.map(e => cardRefs.current.get(e.id)?.getBoundingClientRect());
    const mine = rects[index];
    if (!mine || rects.some(r => !r)) return;
    const gap = plan.exercises.length > 1 && rects[1] && rects[0]
      ? Math.max(0, rects[1].top - rects[0].bottom) : 12;
    const step = mine.height > 0 ? mine.height + gap : 0;
    dragInfoRef.current = {
      from: index, startY: event.clientY, step,
      midpoints: rects.map(r => r!.top + r!.height / 2),
    };
    haptic("medium");
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointer capture is best effort */ }
    applyDrag({ id: exercise.id, from: index, dy: 0, target: index, step, settling: false });
  };

  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const info = dragInfoRef.current;
    const currentDrag = dragRef.current;
    if (!info || !currentDrag || currentDrag.settling) return;
    const dy = event.clientY - info.startY;
    const center = info.midpoints[info.from]! + dy;
    let target = info.from;
    info.midpoints.forEach((mid, j) => {
      if (j === info.from) return;
      if (dy > 0 && center > mid) target = Math.max(target, j);
      if (dy < 0 && center < mid) target = Math.min(target, j);
    });
    if (target !== currentDrag.target) haptic("selection");
    applyDrag({ ...currentDrag, dy, target });
  };

  const finishDrag = () => {
    const info = dragInfoRef.current;
    const currentDrag = dragRef.current;
    dragInfoRef.current = null;
    if (!info || !currentDrag || currentDrag.settling) return;
    const { from, target, dy, step, id: dragId } = currentDrag;
    if (target !== from) {
      setPlan(p => ({ ...p, exercises: move(p.exercises, from, target) }));
    }
    if (reduced) { applyDrag(null); return; }
    const settleDy = dy - (target - from) * step;
    setSettleId(dragId);
    applyDrag({ ...currentDrag, from: target, dy: settleDy, settling: true });
    window.setTimeout(() => {
      if (dragRef.current?.id === dragId && dragRef.current.settling) applyDrag(null);
    }, 48);
    window.setTimeout(() => setSettleId(cur => cur === dragId ? null : cur), 470);
  };

  const onHandleKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const to = Math.max(0, Math.min(plan.exercises.length - 1, index + (event.key === "ArrowUp" ? -1 : 1)));
    if (to === index) return;
    haptic("selection");
    setPlan(p => ({ ...p, exercises: move(p.exercises, index, to) }));
  };

  if (missing) {
    return <div className="tr tr-page tr-plan-editor">
      <header className="tr-plan-edit-head">
        <button type="button" className="tr-plan-x" aria-label={t("Close")} onClick={() => back()}><Icon name="close" size={20} /></button>
        <h2>{t("Edit plan")}</h2>
        <span className="tr-plan-head-spacer" aria-hidden="true" />
      </header>
      <div className="tr-scroll"><p className="tr-plan-missing">{t("This plan is no longer here.")}</p></div>
    </div>;
  }

  const dragging = drag && !drag.settling ? drag : null;

  return <div className="tr tr-page tr-plan-editor">
    <header className="tr-plan-edit-head">
      <button type="button" className="tr-plan-x" aria-label={t("Close")} onClick={() => back()}><Icon name="close" size={20} /></button>
      <h2>{existing ? t("Edit plan") : t("New plan")}</h2>
      <button type="button" className="tr-plan-save" disabled={!canSavePlan(plan)} onClick={save}>{t("Save")}</button>
    </header>
    <div className="tr-scroll">
      <input className="tr-plan-name-input" aria-label={t("Plan name")} placeholder={t("Plan name (e.g. Upper push)")}
        value={plan.name} onChange={e => setPlan(p => ({ ...p, name: e.target.value }))} />
      <input className="tr-plan-name-input" aria-label={t("Plan notes")} placeholder={t("Notes (optional)")}
        value={plan.note ?? ""} onChange={e => setPlan(p => ({ ...p, note: e.target.value }))} />

      {!plan.exercises.length ? (
        <section className="tr-card tr-plan-first">
          <span className="tr-plan-first-tile" aria-hidden="true"><Icon name="train" size={24} /></span>
          <h3>{t("Add your first exercise")}</h3>
          <p>{t("Pick lifts, then type target weights, reps and rest times.")}</p>
          <button type="button" className="tr-primary" onClick={openPicker}><Icon name="plus" size={20} /> {t("Add exercise")}</button>
        </section>
      ) : <>
        {plan.exercises.map((exercise, index) => {
          const ex = byId.get(exercise.exerciseId);
          const name = ex ? (exercise.exerciseId.startsWith("custom-") ? ex.name : t(ex.name)) : t("Exercise");
          const isDragged = drag?.id === exercise.id;
          const settled = settleId === exercise.id;
          let style: CSSProperties | undefined;
          if (isDragged && drag) {
            style = { transform: "translateY(" + drag.dy + "px)" + (drag.settling || reduced ? "" : " scale(1.02)"), zIndex: 3 };
          } else if (dragging && exercise.id !== dragging.id) {
            let shift = 0;
            if (dragging.from < dragging.target && index > dragging.from && index <= dragging.target) shift = -dragging.step;
            if (dragging.from > dragging.target && index < dragging.from && index >= dragging.target) shift = dragging.step;
            if (shift) style = { transform: "translateY(" + shift + "px)" };
          }
          const notesShown = !!openNotes[exercise.id] || !!exercise.note;
          const isOpen = !!expandedIds[exercise.id];
          return (
            <article key={exercise.id}
              ref={el => { if (el) cardRefs.current.set(exercise.id, el); else cardRefs.current.delete(exercise.id); }}
              className={"tr-card tr-plan-ex" + (isDragged && dragging ? " tr-plan-ex-drag" : "") + (isDragged && drag?.settling || settled ? " tr-plan-ex-settle" : "") + (style && !isDragged ? " tr-plan-ex-shift" : "")}
              style={style}>
              <div className="tr-plan-ex-head">
                <button type="button" className="tr-plan-handle" aria-label={t("Reorder {name}", { name })}
                  onPointerDown={e => onHandleDown(e, index, exercise)}
                  onPointerMove={onHandleMove}
                  onPointerUp={finishDrag}
                  onPointerCancel={finishDrag}
                  onKeyDown={e => onHandleKey(e, index)}>
                  <span className="tr-plan-grip" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
                </button>
                <button type="button" className="tr-plan-ex-toggle" aria-expanded={isOpen}
                  onClick={() => toggleExercise(exercise.id)}>
                  <ExerciseThumb exerciseId={exercise.exerciseId} size={36} />
                  <span className="tr-plan-ex-headtext">
                    <h3 className="tr-plan-ex-name">{name}</h3>
                    {!isOpen && <small className="tr-plan-ex-summary">{exerciseSummary(exercise)}</small>}
                  </span>
                  <Icon name="chevronDown" size={20} className="tr-plan-ex-chev" />
                </button>
                <span className="tr-plan-menu-anchor">
                  <button type="button" className="tr-plan-more" aria-label={t("{name} options", { name })} aria-haspopup="menu"
                    aria-expanded={openMenuId === exercise.id}
                    onClick={() => {
                      if (openMenuId !== exercise.id) haptic("medium");
                      setOpenMenuId(open => open === exercise.id ? null : exercise.id);
                    }}>
                    <Icon name="more" size={20} />
                  </button>
                  {openMenuId === exercise.id && <PopMenu label={t("{name} options", { name })} onClose={() => setOpenMenuId(null)}>
                    <MenuItem icon="edit" label={t("Notes")} onClick={() => setOpenNotes(s => ({ ...s, [exercise.id]: true }))} />
                    <div className="tr-plan-menu-line" role="separator" />
                    <MenuItem icon="trash" label={t("Remove exercise")} danger onClick={() => removeExercise(exercise, index)} />
                  </PopMenu>}
                </span>
              </div>

              <div className="tr-collapse tr-plan-ex-collapse" data-open={isOpen} {...(isOpen ? {} : { inert: "" })}><div>
              <div className="tr-plan-setrow tr-plan-sethead" aria-hidden="true">
                <span>{t("Set")}</span><span>{t("Weight")}</span><span>{t("Reps")}</span><span>{t("Rest")}</span>
              </div>
              {exercise.sets.map((set, setIndex) => (
                <div className="tr-plan-setrow" key={set.id}>
                  <SetNumber index={setIndex + 1} kind={set.kind} onClick={() => setMenu.open({
                    kind: set.kind,
                    change: kind => updateExercise(exercise.id, ex => ({
                      ...ex, sets: ex.sets.map(s => s.id === set.id ? { ...s, kind } : s),
                    })),
                    remove: () => {
                      haptic("warning");
                      updateExercise(exercise.id, ex => ({ ...ex, sets: ex.sets.filter(s => s.id !== set.id) }));
                    },
                  })}/>
                  <label className="tr-plan-field">
                    <input aria-label={t("Weight for {name} set {number}", { name, number: setIndex + 1 })} inputMode="decimal"
                      value={set.weight} placeholder="0"
                      onChange={e => updateExercise(exercise.id, ex => ({
                        ...ex, sets: ex.sets.map(s => s.id === set.id ? { ...s, weight: /^\d{0,4}([.,]\d{0,2})?$/.test(e.target.value) ? e.target.value.replace(",", ".") : s.weight } : s),
                      }))} />
                    <span>{unitLabel(plan.unit)}</span>
                  </label>
                  <label className="tr-plan-field">
                    <input aria-label={t("Reps for {name} set {number}", { name, number: setIndex + 1 })} inputMode="numeric"
                      value={set.reps} placeholder="0"
                      onChange={e => updateExercise(exercise.id, ex => ({
                        ...ex, sets: ex.sets.map(s => s.id === set.id ? { ...s, reps: e.target.value.replace(/\D/g, "").slice(0, 3) } : s),
                      }))} />
                  </label>
                  <label className="tr-plan-field">
                    <Icon name="timer" size={16} />
                    <input aria-label={t("Rest for {name} set {number}", { name, number: setIndex + 1 })} inputMode="numeric"
                      value={restDraft[set.id] ?? clock(set.rest)}
                      onChange={e => {
                        const text = formatRest(e.target.value);
                        setRestDraft(s => ({ ...s, [set.id]: text }));
                        const seconds = restInput(text);
                        if (seconds !== null && text.includes(":")) {
                          updateExercise(exercise.id, ex => ({
                            ...ex, sets: ex.sets.map(s => s.id === set.id ? { ...s, rest: seconds } : s),
                          }));
                        }
                      }}
                      onBlur={e => {
                        const seconds = restInput(e.target.value);
                        if (seconds !== null) {
                          updateExercise(exercise.id, ex => ({
                            ...ex, sets: ex.sets.map(s => s.id === set.id ? { ...s, rest: seconds } : s),
                          }));
                        }
                        setRestDraft(s => { const next = { ...s }; delete next[set.id]; return next; });
                      }} />
                  </label>
                </div>
              ))}

              <div className="tr-plan-ex-foot">
                <button type="button" className="tr-plan-addset"
                  onClick={() => {
                    haptic("selection");
                    updateExercise(exercise.id, ex => {
                      const prev = ex.sets[ex.sets.length - 1];
                      const next = prev ? newPlanSet(prev.rest, prev.weight, prev.reps) : newPlanSet();
                      return { ...ex, sets: [...ex.sets, next] };
                    });
                  }}>
                  <Icon name="plus" size={16} /> {t("Add set")}
                </button>
                <button type="button" className="tr-plan-notesbtn" aria-expanded={notesShown}
                  aria-label={t("Notes for {name}", { name })} onClick={() => toggleNotes(exercise.id)}>
                  <Icon name="edit" size={16} /> {t("Notes")}
                </button>
              </div>
              {notesShown && (
                <textarea className="tr-plan-ex-note" aria-label={t("Notes for {name}", { name })} placeholder={t("Notes (optional)")} rows={2}
                  value={exercise.note ?? ""}
                  onChange={e => updateExercise(exercise.id, ex => ({ ...ex, note: e.target.value }))} />
              )}
              </div></div>
            </article>
          );
        })}
        <button type="button" className="tr-secondary tr-plan-add-ex" onClick={openPicker}>
          <Icon name="plus" size={20} /> {t("Add exercise")}
        </button>
      </>}

      {existing && (
        <button type="button" className="tr-plan-delete" onClick={() => { haptic("warning"); deletePlan(); }}>{t("Delete plan")}</button>
      )}
    </div>

    {setMenu.sheet}
    <Sheet open={pickerOpen} close={() => setPickerOpen(false)} label={t("Add exercise")}>
      <ExercisePicker confirmAdd={addExercises} onClose={() => setPickerOpen(false)} />
    </Sheet>
  </div>;
}
