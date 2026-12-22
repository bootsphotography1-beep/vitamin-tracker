import { describe, expect, it } from "vitest";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { draftFromSession } from "../src/lib/train/plans";
import { finishDraft, initialTraining, newLift, readTraining, startDraft } from "../src/lib/train/workout";
import { reorderWorkout, workoutGroups } from "../src/lib/train/workoutOrder";

describe("active workout order", () => {
  it("moves instances independently and leaves stale moves and the original draft untouched", () => {
    const a = newLift("push-up"), b = newLift("plank"), c = newLift("push-up");
    const draft = { ...startDraft("kg"), lifts: [a, b, c] };
    const moved = reorderWorkout(draft, c.id, a.id);
    expect(moved.lifts).toEqual([c, a, b]);
    expect(moved.lifts[0]).toBe(c);
    expect(draft.lifts).toEqual([a, b, c]);
    expect(reorderWorkout(draft, a.id, a.id)).toBe(draft);
    expect(reorderWorkout(draft, "gone", a.id)).toBe(draft);
    expect(reorderWorkout(draft, a.id, "gone")).toBe(draft);
  });

  it("recovers a rearranged program across midnight before the first set", () => {
    const a = newLift("push-up"), b = newLift("plank");
    const draft = reorderWorkout({ ...startDraft("kg"), start: Date.now() - 86400000, lifts: [a, b] }, a.id, b.id);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft }));
    expect(readTraining().draft?.lifts.map(l => l.id)).toEqual([b.id, a.id]);
  });

  it("keeps a superset together through moves, recovery, finish and copy", () => {
    const a = newLift("barbell-bench-press"), b = newLift("push-up"), c = newLift("plank");
    a.slot.supersetId = b.slot.supersetId = "pair";
    a.note = "Pause at the bottom";
    const done = new Date().toISOString();
    Object.assign(a.rows[0], { done, weight: "72.5", unit: "kg", reps: "8", autoLogged: true, pain: true });
    for (const lift of [b, c]) Object.assign(lift.rows[0], { done, reps: "12" });
    const timer = { id: a.rows[0].id, endAt: Date.now() + 60000, seconds: 60 };
    const draft = { ...startDraft("lb"), lifts: [a, b, c], activeLiftId: a.id, timer, mergedSets: ["detected"] };
    expect(reorderWorkout(draft, a.id, b.id)).toBe(draft);
    const moved = reorderWorkout(draft, b.id, c.id);
    expect(moved.lifts).toEqual([c, a, b]);
    expect(moved.lifts[1]).toBe(a);
    expect(moved.timer).toBe(timer);
    expect(reorderWorkout(moved, c.id, a.id).lifts).toEqual([a, b, c]);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...initialTraining(), draft: moved }));
    const recovered = readTraining().draft!;
    expect(recovered).toEqual(moved);
    const session = finishDraft(recovered)!;
    expect(session.exercises.map(e => e.slotId)).toEqual([c.slot.id, a.slot.id, b.slot.id]);
    expect(session.exercises[1]).toMatchObject({
      note: a.note, supersetId: "pair",
      sets: [{ id: a.rows[0].id, completedAt: done, reps: 8, load: { amount: 72.5, unit: "kg" }, pain: true }],
    });
    const copy = draftFromSession(session, "Copy", "kg", [session]);
    expect(workoutGroups(copy.lifts).map(g => g.map(l => l.slot.exerciseId))).toEqual([
      ["plank"], ["barbell-bench-press", "push-up"],
    ]);
  });
});
