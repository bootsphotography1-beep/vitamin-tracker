import { describe, expect, it } from "vitest";
import { weekStats } from "../src/lib/train/stats";
import { lastSets } from "../src/lib/train/suggestions";
import { newRecords } from "../src/lib/train/progress";
import type { LoggedSet, WorkoutSession } from "../src/lib/train/types";

let seq = 0;
function set(amount: number, reps: number): LoggedSet {
  return {
    id: `set-${++seq}`,
    kind: "working",
    load: { amount, unit: "kg" },
    reps,
    completedAt: "2026-12-07T10:00:00.000Z",
  };
}

function session(id: string, date: string, amount: number, reps: number): WorkoutSession {
  return {
    id,
    startedAt: `${date}T09:00:00.000Z`,
    endedAt: `${date}T10:00:00.000Z`,
    date,
    exercises: [{ exerciseId: "barbell-back-squat", sets: [set(amount, reps)] }],
    deload: false,
    updatedAt: `${date}T10:00:00.000Z`,
    editVersion: 1,
    deletedAt: null,
  };
}

/** Soft delete / undo at the data level: deletedAt set vs null. Originals are never mutated. */
const softDelete = (s: WorkoutSession): WorkoutSession => ({ ...s, deletedAt: "2026-12-16T12:00:00.000Z" });
const restore = (s: WorkoutSession): WorkoutSession => ({ ...s, deletedAt: null });

describe("delete / undo at the data level", () => {
  // Prior week: 80 kg x5 on Mon Dec 7 (400 kg). Target week: 100 kg x5 on Mon Dec 14 (500 kg).
  const prior = session("prior", "2026-12-07", 80, 5);
  const target = session("target", "2026-12-14", 100, 5);
  const later = session("later", "2026-12-15", 90, 5);

  it("weekStats: deleting the target removes it, restoring brings back identical numbers", () => {
    const before = weekStats([prior, target], "2026-12-14", "kg");
    expect(before.volume).toBe(500);
    expect(before.workouts).toBe(1);
    expect(before.sets).toBe(1);
    expect(before.minutes).toBe(60);
    expect(before.delta).toBe(100); // 500 - 400 (prior week)
    expect(before.days[0]).toBe(500);

    const deleted = weekStats([prior, softDelete(target)], "2026-12-14", "kg");
    expect(deleted.volume).toBe(0);
    expect(deleted.workouts).toBe(0);
    expect(deleted.sets).toBe(0);
    expect(deleted.minutes).toBe(0);
    expect(deleted.delta).toBe(-400); // 0 - 400 (prior week still counts for delta)
    expect(deleted.days).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(deleted.muscles.size).toBe(0);
    expect(deleted.regions.every((r) => r.sets === 0)).toBe(true);

    const restored = weekStats([prior, restore(softDelete(target))], "2026-12-14", "kg");
    expect(restored.volume).toBe(before.volume);
    expect(restored.delta).toBe(before.delta);
    expect(restored.workouts).toBe(before.workouts);
    expect(restored.sets).toBe(before.sets);
    expect(restored.minutes).toBe(before.minutes);
    expect(restored.average).toBe(before.average);
    expect(restored.days).toEqual(before.days);
    expect(restored.regions).toEqual(before.regions);
    expect([...restored.muscles].sort()).toEqual([...before.muscles].sort());
    expect(restored.prs).toEqual(before.prs);
  });

  it("lastSets: deleting the newest session falls back to the prior one; restoring brings it back", () => {
    const all = [prior, target];
    expect(lastSets("barbell-back-squat", all)?.map((s) => s.load?.amount)).toEqual([100]);

    const withDeleted = [prior, softDelete(target)];
    expect(lastSets("barbell-back-squat", withDeleted)?.map((s) => s.load?.amount)).toEqual([80]);

    const restored = [prior, restore(softDelete(target))];
    expect(lastSets("barbell-back-squat", restored)?.map((s) => s.load?.amount)).toEqual([100]);

    // The stored sessions themselves were never mutated by the helpers above.
    expect(target.deletedAt).toBeNull();
    expect(prior.deletedAt).toBeNull();
  });

  it("newRecords history: a deleted session no longer blocks a PR; restoring blocks it again", () => {
    // Later: 90 kg x5. Vs prior 80 kg alone it is a heaviest PR; vs target 100 kg it is not.
    const vsPriorOnly = newRecords(later, [prior]);
    expect(vsPriorOnly.find((r) => r.kind === "heaviest")).toMatchObject({ value: 90, previous: 80 });

    const vsDeletedTarget = newRecords(later, [prior, softDelete(target)]);
    expect(vsDeletedTarget.find((r) => r.kind === "heaviest")).toMatchObject({ value: 90, previous: 80 });

    const vsRestoredTarget = newRecords(later, [prior, restore(softDelete(target))]);
    expect(vsRestoredTarget.find((r) => r.kind === "heaviest")).toBeUndefined();

    // And the target itself: PR vs prior when live, nothing when deleted.
    expect(newRecords(target, [prior]).find((r) => r.kind === "heaviest")).toMatchObject({
      value: 100,
      previous: 80,
    });
    expect(newRecords(softDelete(target), [prior])).toEqual([]);
  });

  it("deleting one session leaves the other week's stats untouched", () => {
    const priorWeekBefore = weekStats([prior, target], "2026-12-07", "kg");
    const priorWeekAfterDelete = weekStats([prior, softDelete(target)], "2026-12-07", "kg");
    expect(priorWeekAfterDelete.volume).toBe(priorWeekBefore.volume);
    expect(priorWeekBefore.volume).toBe(400);
    expect(priorWeekAfterDelete.workouts).toBe(1);
  });
});
