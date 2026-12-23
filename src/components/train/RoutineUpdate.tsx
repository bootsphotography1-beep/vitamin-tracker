import { useMemo, useState } from "react";
import { formatList, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { applyRoutineDiffToTraining, diffRoutineSession } from "../../lib/train/engines";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { routineChanges, type RoutineChange } from "../../lib/train/routineChanges";
import type { WorkoutSession } from "../../lib/train/types";
import { unitLabel } from "../../lib/train/units";
import { Icon } from "../ui/Icon";
import { InlineReveal } from "../motion/InlineReveal";
import { useUndoToastOptional } from "../motion/UndoToast";
import { ExerciseThumb } from "./ExerciseThumb";
import { useTraining } from "./TrainingContext";
import "./routineUpdate.css";

/** After a workout that strayed from its routine: tick what the routine should remember. */
export function RoutineUpdate({ session }: { session: WorkoutSession }) {
  const { data } = useTraining();
  // The routine as it stood when the summary opened, so updating it doesn't empty the list mid-exit.
  const [plan] = useState(() => data.plans.find(p => p.id === session.customPlanId));
  const diff = useMemo(() => plan && diffRoutineSession(plan, session), [plan, session]);
  const groups = useMemo(() => plan && diff ? routineChanges(plan, diff) : [], [plan, diff]);
  if (!plan || !diff || !groups.length) return null;
  return <UpdateCard plan={plan} diff={diff} groups={groups}/>;
}

function UpdateCard({ plan, diff, groups }: {
  plan: ReturnType<typeof useTraining>["data"]["plans"][number]; diff: ReturnType<typeof diffRoutineSession>; groups: ReturnType<typeof routineChanges>;
}) {
  const t = useT();
  const { setData } = useTraining();
  const toast = useUndoToastOptional();
  const changes = groups.flatMap(g => g.changes);
  const [ticked, setTicked] = useState<ReadonlySet<RoutineChange>>(() => new Set(changes.filter(c => c.on)));
  const [state, setState] = useState<"open" | "saved" | "kept">("open");
  // The saved version these changes build on. Undo moves it on.
  const [base, setBase] = useState(plan.updatedAt);
  const name = plan.name.trim() || t("Routine");
  const toggle = (change: RoutineChange) => {
    haptic("selection");
    setTicked(old => { const next = new Set(old); if (!next.delete(change)) next.add(change); return next; });
  };
  const update = () => {
    const selected = new Set([...ticked].flatMap(c => c.ids));
    haptic("success");
    setData(old => applyRoutineDiffToTraining(old, { ...diff, planUpdatedAt: base }, selected));
    setState("saved");
    toast?.showUndoToast({ variant: "train", message: t("{routine} updated", { routine: name }), durationMs: 6000, onUndo: () => {
      haptic("light");
      // Stamped as a new edit: with its old time, workout sync would take the undone version back from the account.
      const at = new Date().toISOString();
      setData(old => ({ ...old, plans: old.plans.map(p => p.id === plan.id ? { ...plan, updatedAt: at } : p) }));
      setBase(at);
      setState("open");
    } });
  };
  const line = (c: RoutineChange) => {
    switch (c.kind) {
      case "swap": return t("Instead of {exercise}", { exercise: exerciseLabel(c.replaced!) });
      case "added": return t("Add with {count, plural, one {# set} other {# sets}}", { count: Number(c.to) });
      case "removed": return t("Skipped today. Remove it");
      case "sets": return t("Sets");
      case "weight": return c.sets ? t("{count, plural, one {Weight, set {sets}} other {Weight, sets {sets}}}", { count: c.sets.length, sets: formatList(c.sets.map(String)) }) : t("Weight");
      case "reps": return c.sets ? t("{count, plural, one {Reps, set {sets}} other {Reps, sets {sets}}}", { count: c.sets.length, sets: formatList(c.sets.map(String)) }) : t("Reps");
    }
  };
  return <InlineReveal>{state === "open" && <section className="tr-card tr-routine" data-testid="routine-update" aria-label={t("Update {routine}?", { routine: name })}>
    <h3>{t("Update {routine}?", { routine: name })}</h3>
    <p>{t("Today went a little differently. Tick what to keep for next time.")}</p>
    {groups.map(g => <div key={g.key} className="tr-routine-lift">
      <div className="tr-routine-name"><ExerciseThumb exerciseId={g.exerciseId} size={32}/><b>{exerciseLabel(g.exerciseId)}</b></div>
      {g.changes.map(c => <button key={c.kind} type="button" role="checkbox" aria-checked={ticked.has(c)} onClick={() => toggle(c)}>
        <span className="tr-routine-box" aria-hidden="true"><Icon name="check" size={16}/></span>
        <span>{line(c)}</span>
        {c.from !== undefined && <small><span className="sr-only">{t("from {from} to {to}", { from: c.from, to: c.to! })}</span>
          <span aria-hidden="true">{c.from}<Icon name="arrow" size={16}/><b>{c.kind === "weight" ? t("{amount} {unit}", { amount: c.to!, unit: unitLabel(plan.unit) }) : c.to}</b></span></small>}
      </button>)}
    </div>)}
    <button type="button" className="tr-secondary" disabled={!ticked.size} onClick={update}>{t("Update routine")}</button>
    <button type="button" className="tr-routine-keep" onClick={() => { haptic("light"); setState("kept"); }}>{t("Keep it as it was")}</button>
  </section>}</InlineReveal>;
}
