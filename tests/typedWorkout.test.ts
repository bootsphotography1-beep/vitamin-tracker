import { describe, expect, it } from "vitest";
import { parseTypedWorkout, suggestExercises } from "../src/lib/train/typedWorkout";
import { finishDraft } from "../src/lib/train/workout";

function rowsOf(draft: NonNullable<ReturnType<typeof parseTypedWorkout>["draft"]>) {
  return draft.lifts.map((l) => ({
    exerciseId: l.slot.exerciseId,
    rows: l.rows.map((r) => ({ weight: r.weight, reps: r.reps, kind: r.kind, unit: r.unit, done: Boolean(r.done) })),
  }));
}

describe("parseTypedWorkout: basic forms", () => {
  it("parses multiple exercises, one per line, into completed finishable rows", () => {
    const { draft, errors } = parseTypedWorkout(
      "bench press 100kg 3x5\nsquat 140kg 3x5\ndeadlift 180kg 1x5",
      "kg",
    );
    expect(errors).toEqual([]);
    expect(draft).not.toBeNull();
    expect(draft!.unit).toBe("kg");
    expect(rowsOf(draft!)).toEqual([
      {
        exerciseId: "barbell-bench-press",
        rows: [
          { weight: "100", reps: "5", kind: "working", unit: undefined, done: true },
          { weight: "100", reps: "5", kind: "working", unit: undefined, done: true },
          { weight: "100", reps: "5", kind: "working", unit: undefined, done: true },
        ],
      },
      {
        exerciseId: "barbell-back-squat",
        rows: Array.from({ length: 3 }, () => ({ weight: "140", reps: "5", kind: "working", unit: undefined, done: true })),
      },
      {
        exerciseId: "barbell-deadlift",
        rows: [{ weight: "180", reps: "5", kind: "working", unit: undefined, done: true }],
      },
    ]);
    const finished = finishDraft(draft!);
    expect(finished).not.toBeNull();
    expect(finished!.exercises[0].sets[0].load).toEqual({ amount: 100, unit: "kg" });
    expect(finished!.exercises[2].sets[0].reps).toBe(5);
  });

  it("handles per-set lists, weight×reps and reps lists", () => {
    const a = parseTypedWorkout("bench: 100x5, 100x5, 110x4", "kg");
    expect(a.errors).toEqual([]);
    expect(a.draft!.lifts[0].rows.map((r) => [r.weight, r.reps])).toEqual([
      ["100", "5"],
      ["100", "5"],
      ["110", "4"],
    ]);

    const b = parseTypedWorkout("squat 120kg: 5,5,4", "kg");
    expect(b.errors).toEqual([]);
    expect(b.draft!.lifts[0].rows.map((r) => [r.weight, r.reps])).toEqual([
      ["120", "5"],
      ["120", "5"],
      ["120", "4"],
    ]);

    const c = parseTypedWorkout("bench press 90kg 8 reps, 8 reps, 6 reps", "kg");
    expect(c.errors).toEqual([]);
    expect(c.draft!.lifts[0].rows.map((r) => r.reps)).toEqual(["8", "8", "6"]);
  });

  it("handles sentence forms and reversed reps/sets forms", () => {
    const a = parseTypedWorkout("seated cable row 5 reps for 3 sets @ 60kg", "kg");
    expect(a.errors).toEqual([]);
    expect(a.draft!.lifts[0].slot.exerciseId).toBe("seated-cable-row");
    expect(a.draft!.lifts[0].rows.map((r) => [r.weight, r.reps])).toEqual([
      ["60", "5"],
      ["60", "5"],
      ["60", "5"],
    ]);

    const b = parseTypedWorkout("bench press 3 sets of 5 at 100kg", "kg");
    expect(b.errors).toEqual([]);
    expect(b.draft!.lifts[0].rows.map((r) => [r.weight, r.reps])).toEqual([
      ["100", "5"],
      ["100", "5"],
      ["100", "5"],
    ]);

    const c = parseTypedWorkout("bench press: 5 reps @ 100kg, 5 reps @ 105kg", "kg");
    expect(c.errors).toEqual([]);
    expect(c.draft!.lifts[0].rows.map((r) => r.weight)).toEqual(["100", "105"]);
  });

  it("gives a trailing weight to earlier weightless sets", () => {
    const { draft, errors } = parseTypedWorkout("bench press 3x5 100kg", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts[0].rows.map((r) => r.weight)).toEqual(["100", "100", "100"]);
  });

  it("appends a digit-only continuation line to the previous exercise", () => {
    const { draft, errors } = parseTypedWorkout("bench 100kg 3x5\n5,5", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts).toHaveLength(1);
    expect(draft!.lifts[0].rows.map((r) => [r.weight, r.reps])).toEqual([
      ["100", "5"],
      ["100", "5"],
      ["100", "5"],
      ["100", "5"],
      ["100", "5"],
    ]);
    expect(draft!.lifts[0].slot.sets).toBe(5);
  });

  it("splits two exercises written on one line after a comma", () => {
    const { draft, errors } = parseTypedWorkout("bench 100kg 3x5, squat 140kg 3x5", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts.map((l) => l.slot.exerciseId)).toEqual(["barbell-bench-press", "barbell-back-squat"]);
  });

  it("marks warmup sets warmup and keeps them finishable", () => {
    const { draft, errors } = parseTypedWorkout("bench press warmup 60kg x5, 100kg 3x5", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts[0].rows[0]).toMatchObject({ kind: "warmup", weight: "60", reps: "5" });
    expect(draft!.lifts[0].rows.slice(1).every((r) => r.kind === "working")).toBe(true);
    expect(finishDraft(draft!)!.exercises[0].sets[0].kind).toBe("warmup");
  });
});

describe("parseTypedWorkout: shorthand, aliases and units", () => {
  it("resolves conventional shorthand defaults", () => {
    const { draft, errors } = parseTypedWorkout(
      "bp 100kg 3x5\nsquat 140kg 3x5\nohp 60kg 3x8\ndl 180kg 1x5",
      "kg",
    );
    expect(errors).toEqual([]);
    expect(draft!.lifts.map((l) => l.slot.exerciseId)).toEqual([
      "barbell-bench-press",
      "barbell-back-squat",
      "barbell-overhead-press",
      "barbell-deadlift",
    ]);
  });

  it("keeps explicit units per row and never converts amounts", () => {
    const { draft, errors } = parseTypedWorkout("bench press 225lb 3x5", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts[0].rows[0]).toMatchObject({ weight: "225", unit: "lb" });
    expect(finishDraft(draft!)!.exercises[0].sets[0].load).toEqual({ amount: 225, unit: "lb" });

    const lbs = parseTypedWorkout("db curl 15kg 3x10", "lb");
    expect(lbs.errors).toEqual([]);
    expect(lbs.draft!.lifts[0].rows[0]).toMatchObject({ weight: "15", unit: "kg" });
    expect(finishDraft(lbs.draft!)!.exercises[0].sets[0].load).toEqual({ amount: 15, unit: "kg" });
  });

  it("accepts unit words and decimal weights", () => {
    const { draft, errors } = parseTypedWorkout(
      "incline dumbbell press 27.5 kilograms 3x10\nbench 100 kilos 3 sets of 5",
      "kg",
    );
    expect(errors).toEqual([]);
    expect(draft!.lifts[0].rows[0].weight).toBe("27.5");
    expect(draft!.lifts[1].rows).toHaveLength(3);
  });

  it("accepts a unitless barbell weight before a scheme", () => {
    const { draft, errors } = parseTypedWorkout("squat 140 3x5\nbench 100 5,5,5", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts[0].rows[0].weight).toBe("140");
    expect(draft!.lifts[1].rows.map((r) => [r.weight, r.reps])).toEqual([
      ["100", "5"],
      ["100", "5"],
      ["100", "5"],
    ]);
  });

  it("parses bodyweight and weighted bodyweight-plus exercises", () => {
    const { draft, errors } = parseTypedWorkout(
      "push-ups 3x15\npull-ups 3x8\nchin-ups +10kg 3x5",
      "kg",
    );
    expect(errors).toEqual([]);
    expect(draft!.lifts.map((l) => l.slot.exerciseId)).toEqual(["push-up", "pull-up", "chin-up"]);
    expect(draft!.lifts[0].rows[0].weight).toBe("");
    expect(draft!.lifts[1].rows[0].weight).toBe("");
    expect(draft!.lifts[2].rows[0]).toMatchObject({ weight: "10", reps: "5" });
    const finished = finishDraft(draft!)!;
    expect(finished.exercises[0].sets[0].load).toBeNull();
    expect(finished.exercises[2].sets[0].load).toEqual({ amount: 10, unit: "kg" });
  });

  it("normalises plurals and joined words", () => {
    const { draft, errors } = parseTypedWorkout("pullups 3x8\nsquats 100kg 3x5", "kg");
    expect(errors).toEqual([]);
    expect(draft!.lifts.map((l) => l.slot.exerciseId)).toEqual(["pull-up", "barbell-back-squat"]);
  });
});

describe("parseTypedWorkout: rejects instead of guessing", () => {
  it("rejects ranges for reps and weight", () => {
    const reps = parseTypedWorkout("bench press 100kg 3x5-8", "kg");
    expect(reps.draft).toBeNull();
    expect(reps.errors.join(" ")).toMatch(/range/i);

    const weight = parseTypedWorkout("squat 100-110kg 3x5", "kg");
    expect(weight.draft).toBeNull();
    expect(weight.errors.join(" ")).toMatch(/range/i);

    const words = parseTypedWorkout("bench press 100kg 3 sets of 5 to 8 reps", "kg");
    expect(words.draft).toBeNull();
  });

  it("rejects ambiguous exercises and names the candidates", () => {
    const incline = parseTypedWorkout("incline press 40kg 3x10", "kg");
    expect(incline.draft).toBeNull();
    expect(incline.errors.join(" ")).toMatch(/Incline dumbbell press/);

    const legCurl = parseTypedWorkout("leg curl 30kg 3x10", "kg");
    expect(legCurl.draft).toBeNull();
    expect(legCurl.errors.join(" ")).toMatch(/Seated leg curl/);

    const rdl = parseTypedWorkout("rdl 80kg 3x8", "kg");
    expect(rdl.draft).toBeNull();
    expect(rdl.errors.join(" ")).toMatch(/Romanian deadlift/);

    const row = parseTypedWorkout("row 60kg 3x10", "kg");
    expect(row.draft).toBeNull();
    expect(row.errors.join(" ")).toMatch(/could be/);
  });

  it("still accepts the qualified versions of ambiguous names", () => {
    const { draft, errors } = parseTypedWorkout(
      "barbell rdl 80kg 3x8\nincline dumbbell press 40kg 3x10\nseated leg curl 30kg 3x10",
      "kg",
    );
    expect(errors).toEqual([]);
    expect(draft!.lifts.map((l) => l.slot.exerciseId)).toEqual([
      "barbell-rdl",
      "incline-dumbbell-press",
      "seated-leg-curl",
    ]);
  });

  it("rejects unknown exercises instead of inventing one", () => {
    const { draft, errors } = parseTypedWorkout("zonk press 100kg 3x5", "kg");
    expect(draft).toBeNull();
    expect(errors.join(" ")).toMatch(/Unknown exercise "zonk press"/);
  });

  it("is all-or-nothing: one bad line voids the whole draft", () => {
    const { draft, errors } = parseTypedWorkout(
      "bench press 100kg 3x5\nzonk press 100kg 3x5",
      "kg",
    );
    expect(draft).toBeNull();
    expect(errors.length).toBeGreaterThan(0);
  });

  it("rejects incomplete lines", () => {
    for (const text of [
      "",
      "   ",
      "bench press",
      "bench press 100kg",
      "bench press 3x5",
      "bench press 100kg 3x",
      "bench press 100kg x",
    ]) {
      const { draft, errors } = parseTypedWorkout(text, "kg");
      expect(draft, text).toBeNull();
      expect(errors.length, text).toBeGreaterThan(0);
    }
  });

  it("rejects invalid numbers and unreadable junk", () => {
    for (const text of [
      "bench press 0kg 3x5",
      "bench press -20kg 3x5",
      "bench press 20kg -3x5",
      "bench press 100kg 3x5" + " ".repeat(500),
      "bench press 100kg 3x5.5",
      "bench press 100kg 3x1000",
      "bench press 100st 3x5",
      "bench press 100kg 3x5 banana",
      "push-ups 10kg 3x15",
    ]) {
      const { draft } = parseTypedWorkout(text, "kg");
      expect(draft, text).toBeNull();
    }
  });

  it("rejects sets with no exercise", () => {
    const { draft, errors } = parseTypedWorkout("3x5 @ 100kg", "kg");
    expect(draft).toBeNull();
    expect(errors.join(" ")).toMatch(/no exercise/i);
  });
});

describe("suggestExercises", () => {
  it("ranks exact and shorthand matches first", () => {
    expect(suggestExercises("bench")[0]).toBe("Barbell bench press");
    expect(suggestExercises("ohp")[0]).toBe("Barbell overhead press");
    expect(suggestExercises("squat")[0]).toBe("Barbell back squat");
    expect(suggestExercises("incline db")[0]).toBe("Incline dumbbell press");
    expect(suggestExercises("lat pull")[0]).toBe("Lat pulldown");
  });

  it("finds close spellings and returns only names", () => {
    const names = suggestExercises("benche press");
    expect(names).toContain("Barbell bench press");
    expect(names.every((n) => typeof n === "string" && n.length > 0)).toBe(true);
    expect(names.length).toBeLessThanOrEqual(8);
  });

  it("returns nothing for blank or noise queries", () => {
    expect(suggestExercises("")).toEqual([]);
    expect(suggestExercises("100kg 3x5")).toEqual([]);
    expect(suggestExercises("zzzzzz")).toEqual([]);
  });
});

describe("parseTypedWorkout: draft shape", () => {
  it("produces unique ids and a started-at timestamp", () => {
    const { draft } = parseTypedWorkout("bench 100kg 3x5\nsquat 140kg 3x5", "kg");
    expect(draft).not.toBeNull();
    // newLift shares one id between a lift and its slot; everything else is unique.
    const ids = [draft!.id, ...draft!.lifts.flatMap((l) => [l.id, ...l.rows.map((r) => r.id)])];
    expect(new Set(ids).size).toBe(ids.length);
    expect(typeof draft!.start).toBe("number");
    expect(draft!.name).toBe("Workout");
  });
});
