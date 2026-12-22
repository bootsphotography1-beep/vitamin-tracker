import { useT } from "../../i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { sessionDurationLabel } from "../../lib/train/stats";
import type { LoggedSet, SessionExercise, WeightUnit, WorkoutSession } from "../../lib/train/types";
import { unitLabel } from "../../lib/train/units";
import { byId, replaceSession } from "../../lib/train/workout";
import { Icon } from "../ui/Icon";
import { useUndoToast } from "../motion/UndoToast";
import { useReducedMotion } from "../motion/useReducedMotion";
import { ExerciseThumb } from "./ExerciseThumb";
import { ExercisePicker } from "./Exercises";
import { Sheet } from "./shared";
import { healthMetrics } from "./HealthWorkouts";
import { sessionName } from "./PastLifts";
import { useTrainNav } from "./nav";
import { UnitSwitch } from "./UnitSwitch";
import { createWeightSwitcher } from "./unitSwitchModel";
import { useTraining } from "./TrainingContext";
import "./edit.css";

/** A set being edited: weight/reps as typed strings, shown in the picked unit. */
interface DraftSet {
  id: string;
  kind: LoggedSet["kind"];
  weight: string;
  unit: WeightUnit;
  reps: string;
  completedAt: string;
  pain?: boolean;
  rir?: number;
}

interface DraftExercise {
  /** Unique within this editing session; exerciseId alone is not (a session
   *  can list the same exercise twice). */
  key: string;
  exerciseId: string;
  slotId?: string;
  supersetId?: string;
  swappedFrom?: string;
  note?: string;
  sets: DraftSet[];
}

let draftKeySeq = 0;
function nextDraftKey(): string {
  draftKeySeq += 1;
  return "dx-" + draftKeySeq;
}

function toDraft(session: WorkoutSession, displayUnit: WeightUnit): DraftExercise[] {
  return session.exercises.map(exercise => ({
    key: nextDraftKey(),
    exerciseId: exercise.exerciseId,
    slotId: exercise.slotId,
    supersetId: exercise.supersetId,
    swappedFrom: exercise.swappedFrom,
    note: exercise.note,
    sets: exercise.sets.map(set => ({
      id: set.id,
      kind: set.kind,
      weight: set.load ? String(set.load.amount) : "",
      unit: set.load?.unit ?? displayUnit,
      reps: set.reps > 0 ? String(set.reps) : "",
      completedAt: set.completedAt,
      pain: set.pain,
      rir: set.rir,
    })),
  }));
}

function newSetId(): string {
  try { return crypto.randomUUID(); } catch { return "set-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10); }
}

export function EditSessionPage() {
  const t = useT();
  const { data, setData, health } = useTraining();
  const { route, back } = useTrainNav();
  const { showUndoToast } = useUndoToast();
  const reduced = useReducedMotion();
  const unit = data.settings.unit;
  const id = route.name === "edit-session" ? route.id : "";
  const row = health?.byId.get(id);
  const saved = data.sessions.find(s => s.id === id);
  const session = saved ?? row?.session;
  const [picking, setPicking] = useState(false);

  const [initial] = useState<DraftExercise[]>(() => (session ? toDraft(session, unit) : []));
  const [draft, setDraft] = useState<DraftExercise[]>(initial);
  /** The unit the switch starts in: the first logged load's unit, so the
   *  switch reflects what the sets actually show, else the settings unit. */
  const [displayUnit, setDisplayUnit] = useState<WeightUnit>(() => {
    if (!session) return unit;
    return session.exercises.flatMap(e => e.sets).find(s => s.load)?.load?.unit ?? unit;
  });
  /** Ids of sets the person explicitly typed in (weight or reps). New sets count
   *  as touched. Unit switches alone never mark a set touched. */
  const [switchWeight] = useState(createWeightSwitcher);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [nameDraft, setNameDraft] = useState(() => (session ? sessionName(session, data.plans) : ""));
  const [initialName] = useState(() => (session ? sessionName(session, data.plans) : ""));
  const [noteDraft, setNoteDraft] = useState(() => session?.note ?? "");
  const [initialNote] = useState(() => session?.note ?? "");
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [entering, setEntering] = useState<ReadonlySet<string>>(new Set());
  const leaveTimers = useRef(new Map<string, number>());
  const enterTimers = useRef(new Map<string, number>());

  useEffect(() => () => {
    leaveTimers.current.forEach(t => window.clearTimeout(t));
    enterTimers.current.forEach(t => window.clearTimeout(t));
  }, []);

  const changed = useMemo(() => {
    const live = draft.map(ex => ({ ...ex, sets: ex.sets.filter(s => !leaving.has(s.id)) }));
    return JSON.stringify(live) !== JSON.stringify(initial)
      || nameDraft !== initialName
      || noteDraft !== initialNote;
  }, [draft, initial, leaving, nameDraft, initialName, noteDraft, initialNote]);

  if (!session || session.deletedAt || !session.endedAt) {
    return <div className="tr tr-page tr-edit">
      <header className="tr-edit-head">
        <button type="button" className="tr-edit-back" onClick={() => back()}>
          <Icon name="chevronLeft" size={20} /> {t("Back")}
        </button>
      </header>
      <div className="tr-scroll"><p className="tr-edit-missing">{t("This workout is no longer here.")}</p></div>
    </div>;
  }

  const name = nameDraft.trim() || sessionName(session, data.plans);
  const nameChanged = nameDraft.trim() !== initialName.trim();
  const noteChanged = noteDraft.trim() !== initialNote.trim();
  const addExercises = (ids: string[]) => {
    const additions = ids.map(exerciseId => ({
      exerciseId,
      set: { id: newSetId(), kind: "working" as const, weight: "", reps: "", unit: displayUnit, completedAt: session.endedAt! },
    }));
    setTouched(old => {
      const next = new Set(old);
      for (const { set } of additions) next.add(set.id);
      return next;
    });
    setDraft(old => {
      const next = [...old];
      for (const { exerciseId, set } of additions) {
        const index = next.findIndex(ex => ex.exerciseId === exerciseId);
        if (index < 0) next.push({ key: nextDraftKey(), exerciseId, sets: [set] });
        else next[index] = { ...next[index], sets: [...next[index].sets, set] };
      }
      return next;
    });
    setPicking(false);
  };
  const activeSets = draft.flatMap(ex => ex.sets).filter(set => !leaving.has(set.id));

  /** A set blocks Save only when the person typed in it (or it is new) and it
   *  has no reps. A pre-existing set stored with 0 reps that was never touched
   *  never blocks unrelated edits and is preserved on save. */
  const missingReps = activeSets.some(set => !Number(set.reps) && touched.has(set.id));
  /** Pre-existing untouched sets stored with 0 reps: kept on save, not dropped. */
  const preservedSetIds = new Set(activeSets.filter(set => !Number(set.reps) && !touched.has(set.id)).map(set => set.id));

  const updateSet = (exerciseKey: string, setId: string, patch: Partial<DraftSet>) => {
    if (patch.weight !== undefined || patch.reps !== undefined) {
      setTouched(old => old.has(setId) ? old : new Set(old).add(setId));
    }
    setDraft(d => d.map(ex => ex.key !== exerciseKey ? ex : {
      ...ex,
      sets: ex.sets.map(s => s.id === setId ? { ...s, ...patch } : s),
    }));
  };

  const switchUnit = (to: WeightUnit) => {
    setDisplayUnit(to);
    setDraft(d => d.map(ex => ({
      ...ex,
      sets: ex.sets.map(s => ({ ...s, weight: switchWeight(s.id, s, to), unit: to })),
    })));
  };

  const commitLeave = (exerciseKey: string, setId: string) => {
    leaveTimers.current.delete(setId);
    setLeaving(old => { const next = new Set(old); next.delete(setId); return next; });
    setDraft(d => d.map(ex => ex.key !== exerciseKey ? ex : {
      ...ex, sets: ex.sets.filter(s => s.id !== setId),
    }));
  };

  const deleteSet = (exercise: DraftExercise, set: DraftSet, index: number) => {
    haptic("warning");
    const exerciseKey = exercise.key;
    const restore = () => {
      haptic("light");
      const timer = leaveTimers.current.get(set.id);
      if (timer != null) {
        window.clearTimeout(timer);
        leaveTimers.current.delete(set.id);
        setLeaving(old => { const next = new Set(old); next.delete(set.id); return next; });
        return;
      }
      setDraft(d => d.map(ex => {
        if (ex.key !== exerciseKey || ex.sets.some(s => s.id === set.id)) return ex;
        const sets = [...ex.sets];
        sets.splice(Math.min(index, sets.length), 0, set);
        return { ...ex, sets };
      }));
    };
    showUndoToast({
      variant: "train", message: t("Set deleted"), durationMs: 6000,
      onUndo: restore,
    });
    if (reduced) {
      setDraft(d => d.map(ex => ex.key !== exerciseKey ? ex : {
        ...ex, sets: ex.sets.filter(s => s.id !== set.id),
      }));
      return;
    }
    setLeaving(old => new Set(old).add(set.id));
    const timer = window.setTimeout(() => commitLeave(exerciseKey, set.id), 190);
    leaveTimers.current.set(set.id, timer);
  };

  const addSet = (exercise: DraftExercise) => {
    haptic("light");
    const previous = [...exercise.sets].reverse().find(s => !leaving.has(s.id))
      ?? [...exercise.sets].reverse()[0];
    const next: DraftSet = previous ? {
      id: newSetId(),
      kind: previous.kind,
      weight: previous.weight,
      unit: previous.unit,
      reps: previous.reps,
      completedAt: previous.completedAt,
      pain: previous.pain,
      rir: previous.rir,
    } : {
      id: newSetId(),
      kind: "working",
      weight: "",
      unit: displayUnit,
      reps: "",
      completedAt: session.endedAt ?? session.startedAt,
    };
    setTouched(old => new Set(old).add(next.id));
    setDraft(d => d.map(ex => ex.key !== exercise.key ? ex : {
      ...ex, sets: [...ex.sets, next],
    }));
    setEntering(old => new Set(old).add(next.id));
    const timer = window.setTimeout(() => {
      enterTimers.current.delete(next.id);
      setEntering(old => { const copy = new Set(old); copy.delete(next.id); return copy; });
    }, 230);
    enterTimers.current.set(next.id, timer);
  };

  const save = () => {
    const detach = !!saved && !!row && id.startsWith("health:") && !activeSets.length && !nameChanged && !noteChanged;
    const exercises: SessionExercise[] = draft
        .map(ex => ({
          exerciseId: ex.exerciseId,
          slotId: ex.slotId,
          supersetId: ex.supersetId,
          swappedFrom: ex.swappedFrom,
          note: ex.note,
          sets: ex.sets.filter(s => !leaving.has(s.id)).map((s): LoggedSet => {
            const amount = Number(s.weight.replace(",", "."));
            return {
              id: s.id,
              kind: s.kind,
              load: Number.isFinite(amount) && amount > 0 ? { amount, unit: s.unit } : null,
              reps: /^\d+$/.test(s.reps) ? Number(s.reps) : 0,
              ...(s.rir != null ? { rir: s.rir } : {}),
              completedAt: s.completedAt,
              ...(s.pain ? { pain: true } : {}),
            };
          })}));
    const edited: WorkoutSession = {
      ...session,
      exercises,
      // The field shows a translated or plan-derived name; store it only once it is really edited.
      ...(nameChanged ? { name: nameDraft.trim() || undefined } : {}),
      ...(noteChanged ? { note: noteDraft.trim() || undefined } : {}),
    };
    haptic("success");
    setData(d => {
      if (detach) return { ...d, sessions: d.sessions.filter(s => s.id !== id) };
      // A Health-only row becomes a local lift only on explicit save.
      const base = d.sessions.some(s => s.id === id) ? d.sessions : [...d.sessions, session];
      return { ...d, sessions: replaceSession(base, edited, new Date().toISOString(), preservedSetIds) };
    });
    back();
    showUndoToast({
      variant: "train", message: t("Workout updated"), durationMs: 4000,
      onUndo: () => {
        haptic("light");
        setData(d => {
          if (!saved) return { ...d, sessions: d.sessions.filter(s => s.id !== id || s.editVersion !== 1) };
          if (detach && !d.sessions.some(s => s.id === id)) return { ...d, sessions: [...d.sessions, saved] };
          return { ...d, sessions: replaceSession(d.sessions, saved) };
        });
      },
    });
  };

  return <div className="tr tr-page tr-edit">
    <header className="tr-edit-head">
      <button type="button" className="tr-edit-back" onClick={() => back()}>
        <Icon name="chevronLeft" size={20} /> {t("Back")}
      </button>
      <h1>{name}</h1>
      <p className="tr-edit-sub">{formatShort(session.date)} · {row ? t("{source} · {metrics}", { source: row.source, metrics: healthMetrics(row) }) : sessionDurationLabel(session)}</p>
      {row && <small>{t("Sets and reps stay in Mike. Your Apple Health workout won’t change.")}</small>}
    </header>
    <div className="tr-scroll">
      <div className="tr-edit-meta">
        <input className="tr-edit-name-input" aria-label={t("Workout name")} placeholder={t("Workout name")}
          value={nameDraft} onChange={e => setNameDraft(e.target.value)} />
        <input className="tr-edit-name-input" aria-label={t("Notes (optional)")} placeholder={t("Notes (optional)")}
          value={noteDraft} onChange={e => setNoteDraft(e.target.value)} />
        <div className="tr-edit-unitrow">
          <span>{t("Weight unit")}</span>
          <UnitSwitch value={displayUnit} onChange={switchUnit} label={t("Weight unit")} />
        </div>
      </div>
      {draft.map(exercise => {
        const catalogEx = byId.get(exercise.exerciseId);
        const exName = catalogEx ? t(catalogEx.name) : t("Exercise");
        return <section key={exercise.key} className="tr-card tr-edit-card">
          <div className="tr-edit-exhead">
            <ExerciseThumb exerciseId={exercise.exerciseId} size={34} />
            <span className="tr-edit-exname">{exName}</span>
          </div>
          <div className="tr-edit-row tr-edit-rowhead" aria-hidden="true">
            <span>{t.ctx("workout", "Set")}</span><span>{t("Weight")}</span><span>{t("Reps")}</span><span />
          </div>
          {exercise.sets.map((set, setIndex) => {
            const isLeaving = leaving.has(set.id);
            const displayIndex = isLeaving ? setIndex : exercise.sets.filter(s => !leaving.has(s.id)).indexOf(set) + 1;
            return <div key={set.id} className={"tr-edit-rowwrap" + (entering.has(set.id) ? " tr-edit-row-enter" : "")}
              data-leaving={isLeaving || undefined}>
              <div className="tr-edit-rowwrap-in">
                <div className="tr-edit-row">
                  <span className="tr-edit-setno">{displayIndex}</span>
                  <label className="tr-edit-field">
                    <input aria-label={t("Weight for {exercise} set {index}", { exercise: exName, index: displayIndex })} inputMode="decimal"
                      value={set.weight} placeholder="—"
                      disabled={isLeaving}
                      onChange={e => {
                        const weight = /^\d{0,4}([.,]\d{0,2})?$/.test(e.target.value) ? e.target.value.replace(",", ".") : set.weight;
                        updateSet(exercise.key, set.id, { weight });
                      }} />
                    <span>{unitLabel(set.unit)}</span>
                  </label>
                  <label className="tr-edit-field">
                    <input aria-label={t("Reps for {exercise} set {index}", { exercise: exName, index: displayIndex })} inputMode="numeric"
                      value={set.reps} placeholder="0"
                      disabled={isLeaving}
                      onChange={e => updateSet(exercise.key, set.id, {
                        reps: e.target.value.replace(/\D/g, "").slice(0, 3),
                      })} />
                  </label>
                  <button type="button" className="tr-edit-delset"
                    aria-label={t("Delete set {index} for {exercise}", { index: displayIndex, exercise: exName })}
                    disabled={isLeaving}
                    onClick={() => deleteSet(exercise, set, setIndex)}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>
            </div>;
          })}
          <button type="button" className="tr-edit-addset" onClick={() => addSet(exercise)}>
            <Icon name="plus" size={16} /> {t("Add set")}
          </button>
        </section>;
      })}
      <button type="button" className="tr-secondary tr-edit-add" onClick={() => { haptic("light"); setPicking(true); }}>
        <Icon name="plus" size={20}/> {t("Add exercises")}
      </button>
    </div>
    <Sheet open={picking} close={() => setPicking(false)} label={t("Add exercises")}>
      <ExercisePicker onClose={() => setPicking(false)} confirmAdd={addExercises}/>
    </Sheet>
    <footer className="tr-edit-sticky">
      {missingReps && <small role="status">{t("Enter reps for each set or remove the empty row.")}</small>}
      <button type="button" className="tr-primary" disabled={!changed || missingReps || (!saved && !activeSets.length && !nameChanged && !noteChanged)} onClick={save}>
        {t("Save changes")}
      </button>
    </footer>
  </div>;
}
