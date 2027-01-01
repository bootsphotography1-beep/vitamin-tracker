import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sessionPRs } from "../../lib/train/stats";
import { rowCounts } from "../../lib/train/suggestions";
import { finishDraft, needsSetDetails, type Draft, type Row, type Training } from "../../lib/train/workout";

/** Reconstruct what Past Lifts would have awarded at each check, in completion
 * order. A later, stronger set doesn't take the earlier set's gold away.
 * No flags to persist or reconcile when a set is edited, undone or restored. */
export function setRecords(draft: Draft, sessions: Training["sessions"]) {
  const completed = draft.lifts.flatMap(lift => lift.rows.filter(rowCounts).map(row => ({ lift, row })))
    .sort((a, b) => a.row.done!.localeCompare(b.row.done!));
  const records = new Map<string, number>();
  const groups = new Map<string, { rows: Row[]; history: Training["sessions"] }>();
  for (const [index, { lift, row }] of completed.entries()) {
    if (needsSetDetails(draft, lift, row)) continue;
    const exercise = lift.slot.exerciseId;
    let group = groups.get(exercise);
    if (!group) {
      const history = sessions.filter(s => !s.deletedAt && s.endedAt && s.endedAt < row.done! &&
        s.exercises.some(e => e.exerciseId === exercise));
      group = { rows: [], history };
      groups.set(exercise, group);
    }
    group.rows.push(row);
    const session = finishDraft({ ...draft, lifts: [{ ...lift, rows: group.rows }] });
    if (session && sessionPRs(session, group.history).some(pr => pr.set.id === row.id)) {
      records.set(row.id, index);
    }
  }
  return records;
}

export function useSetRecord(draft: Draft | undefined, sessions: Training["sessions"]) {
  const records = useMemo(() => draft && setRecords(draft, sessions), [draft, sessions]);
  const previous = useRef(draft);
  const [glint, setGlint] = useState<{ rowId: string; start: number }>();

  // Only the glint is transient. Opening a saved draft already shows the final fills.
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = draft;
    if (!draft || before?.id !== draft.id) {
      setGlint(undefined);
      return;
    }
    if (before.lifts === draft.lifts) return;
    const old = new Map(before.lifts.flatMap(l => l.rows.map(r => [r.id, r.done] as const)));
    let completed: string | undefined;
    for (const lift of draft.lifts) for (const row of lift.rows) {
      if (!row.done) continue;
      if (old.has(row.id) && !old.get(row.id)) completed = row.id;
      old.delete(row.id);
    }
    if (completed || [...old.values()].some(Boolean)) {
      setGlint(completed && records?.has(completed) && !document.hidden
        ? { rowId: completed, start: performance.now() } : undefined);
    }
  }, [draft, records]);

  useEffect(() => {
    if (!glint) return;
    const clear = () => setGlint(undefined);
    const timer = window.setTimeout(clear, 1120);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [glint]);
  return { records, glint };
}
