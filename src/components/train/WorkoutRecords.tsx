import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { liveSetRecords, type LiftRecord } from "../../lib/train/progress";
import { needsSetDetails, type Draft } from "../../lib/train/workout";
import type { WorkoutSession } from "../../lib/train/types";
import { usePresence } from "../motion/usePresence";
import { Icon } from "../ui/Icon";

export function useWorkoutRecords(draft: Draft, history: WorkoutSession[]) {
  return useMemo(() => {
    const exercises = draft.lifts.map(lift => ({
      exerciseId: lift.slot.exerciseId,
      sets: lift.rows.filter(r => !needsSetDetails(draft, lift, r)).map(r => ({
        id: r.id, kind: r.kind, reps: +r.reps, completedAt: r.done!,
        load: +r.weight ? { amount: +r.weight, unit: r.unit ?? draft.unit } : null,
      })),
    }));
    const records = liveSetRecords(draft.id, history, exercises);
    return { records, completed: new Map(exercises.flatMap(e => e.sets.map(s => [s.id, s.completedAt] as const))) };
  }, [draft, history]);
}

type Notice = { id: string; basis: LiftRecord["basis"] };

export function WorkoutRecords({ result, open }: {
  result: ReturnType<typeof useWorkoutRecords>; open: boolean;
}) {
  const t = useT();
  const { completed, records } = result;
  const previous = useRef(completed);
  const [queue, setQueue] = useState<Notice[]>([]);
  const [closing, setClosing] = useState(false);
  const current = queue[0];
  const visible = open && !!current && records.has(current.id) && !closing;
  const { mounted, panelRef, phase } = usePresence(visible);

  // Restoring a draft paints the badges silently. Only a new completion
  // (including an auto-log whose missing details just arrived) earns a toast.
  useEffect(() => {
    const before = previous.current;
    previous.current = completed;
    if (!open) return;
    const added: Notice[] = [];
    for (const [id, basis] of records) {
      if (before.get(id) !== completed.get(id)) added.push({ id, basis });
    }
    if (added.length) setQueue(items => [...items, ...added]);
  }, [open, records, completed]);
  useEffect(() => {
    if (current && !visible && !mounted) {
      setQueue(items => items.slice(1));
      setClosing(false);
      return;
    }
    if (!visible) return;
    const timer = window.setTimeout(() => setClosing(true), 2800);
    return () => window.clearTimeout(timer);
  }, [current, visible, mounted]);

  if (!mounted || !current) return null;
  const detail = current.basis === "load" ? t("Heaviest weight")
    : current.basis === "set" ? t("Best set volume") : t("Best session volume");
  return <div className="tr-pr-toast" ref={panelRef} data-state={phase} role="status" aria-atomic="true">
    <Icon name="trophy" size={24}/>
    <div><strong>{t("New personal record!")}</strong><small>{detail}</small></div>
  </div>;
}
