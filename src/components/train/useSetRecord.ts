import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { sessionPRs } from "../../lib/train/stats";
import { finishDraft, needsSetDetails, type Draft, type Training } from "../../lib/train/workout";

export type SetRecord = { rowId: string; start: number };

/** Only a new check can start a celebration. A restored draft is already at rest.
 * Use the same logged sets and PR attribution as Past Lifts, without saving a session. */
export function useSetRecord(draft: Draft | undefined, sessions: Training["sessions"]) {
  const previous = useRef(draft);
  const [record, setRecord] = useState<SetRecord>();

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = draft;
    if (!draft || before?.id !== draft.id) {
      setRecord(undefined);
      return;
    }
    if (before.lifts === draft.lifts) return;
    const old = new Map(before.lifts.flatMap(l => l.rows.map(r => [r.id, r.done] as const)));
    let completed: { id: string; exercise: string } | undefined;
    for (const lift of draft.lifts) for (const row of lift.rows) {
      if (!row.done) continue;
      if (old.has(row.id) && !old.get(row.id)) completed = { id: row.id, exercise: lift.slot.exerciseId };
      old.delete(row.id);
    }
    // Any previously completed row left over was unchecked or removed.
    if (!completed || document.hidden) {
      if ([...old.values()].some(Boolean) || document.hidden) setRecord(undefined);
      return;
    }
    const { id, exercise } = completed;
    const lifts = draft.lifts.filter(l => l.slot.exerciseId === exercise)
      .map(l => ({ ...l, rows: l.rows.filter(r => !needsSetDetails(draft, l, r)) }))
      .filter(l => l.rows.length);
    const session = finishDraft({ ...draft, lifts });
    const hit = session && sessionPRs(session, sessions.filter(s => s.endedAt && s.endedAt < session.endedAt!))
      .some(pr => pr.set.id === id);
    setRecord(hit ? { rowId: id, start: performance.now() } : undefined);
  }, [draft, sessions]);

  useEffect(() => {
    if (!record) return;
    const clear = () => setRecord(undefined);
    const timer = window.setTimeout(clear, 2040);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [record]);
  return record;
}
