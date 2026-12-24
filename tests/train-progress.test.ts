import { describe, expect, it } from "vitest";
import {
  LB_TO_KG,
  epleyE1rm,
  liveSetRecords,
  newRecords,
  nextTarget,
  toKg,
  trend,
} from "../src/lib/train/progress";
import type {
  ExerciseSlot,
  LoggedSet,
  TypedLoad,
  WeightUnit,
  WorkoutSession,
} from "../src/lib/train/types";

let setSeq = 0;

function makeSet(
  overrides: Partial<LoggedSet> & {
    amount?: number | null;
    unit?: WeightUnit;
  } = {},
): LoggedSet {
  setSeq++;
  const { amount, unit = "kg", load, ...rest } = overrides;
  let resolvedLoad: TypedLoad | null;
  if (load !== undefined) {
    resolvedLoad = load;
  } else if (amount === null) {
    resolvedLoad = null;
  } else {
    resolvedLoad = { amount: amount ?? 100, unit };
  }

  return {
    id: `set-${setSeq}`,
    kind: "working",
    load: resolvedLoad,
    reps: 8,
    completedAt: "2026-01-01T10:00:00Z",
    ...rest,
  };
}

function makeSession(options: {
  id: string;
  date: string;
  exerciseId?: string;
  sets?: LoggedSet[];
  exercises?: WorkoutSession["exercises"];
  deload?: boolean;
  endedAt?: string | null;
  deletedAt?: string | null;
}): WorkoutSession {
  const exercises =
    options.exercises ??
    [
      {
        exerciseId: options.exerciseId ?? "barbell-bench-press",
        sets: options.sets ?? [makeSet(), makeSet(), makeSet()],
      },
    ];

  return {
    id: options.id,
    startedAt: `${options.date}T09:00:00Z`,
    endedAt: options.endedAt === undefined ? `${options.date}T10:00:00Z` : options.endedAt,
    date: options.date,
    exercises,
    deload: options.deload ?? false,
    updatedAt: `${options.date}T10:00:00Z`,
    editVersion: 1,
    deletedAt: options.deletedAt === undefined ? null : options.deletedAt,
  };
}

function makeSlot(overrides: Partial<ExerciseSlot> = {}): ExerciseSlot {
  return {
    id: "slot-bench",
    exerciseId: "barbell-bench-press",
    role: "main",
    sets: 3,
    reps: { min: 8, max: 12 },
    targetRir: 2,
    restSeconds: 120,
    progression: "double",
    ...overrides,
  };
}

function workingSets(
  amount: number,
  repsList: number[],
  opts: { unit?: WeightUnit; rir?: number; rirs?: Array<number | undefined>; pain?: boolean } = {},
): LoggedSet[] {
  return repsList.map((reps, i) =>
    makeSet({
      amount,
      unit: opts.unit ?? "kg",
      reps,
      rir: opts.rirs ? opts.rirs[i] : opts.rir,
      pain: opts.pain,
    }),
  );
}

describe("live set records", () => {
  const exerciseId = "barbell-bench-press";
  const past = makeSession({ id: "past", date: "2026-01-01", sets: workingSets(50, [10, 10, 10]) });
  const logged = (id: string, amount: number, reps: number) =>
    makeSet({ id, amount, reps, completedAt: `2026-01-02T10:0${id}:00Z` });

  it("keeps each crossing in log order across reordered, repeated exercises", () => {
    const a = { exerciseId, sets: [logged("2", 55, 8), logged("4", 55, 10), logged("6", 55, 10)] };
    const b = { exerciseId, sets: [logged("1", 52, 5), logged("3", 55, 8), logged("5", 52, 5)] };
    const expected = [["1", "load"], ["2", "load"], ["4", "set"]];
    expect([...liveSetRecords("draft", [past], [a, b])]).toEqual(expected);
    expect([...liveSetRecords("draft", [past], [b, a])]).toEqual(expected);
  });

  it("recognizes a session volume crossing only once and ignores tied single sets", () => {
    const sets = ["1", "2", "3", "4", "5"].map(id => logged(id, 50, 10));
    expect([...liveSetRecords("draft", [past], [{ exerciseId, sets }])]).toEqual([["4", "session"]]);
  });

  it("requires a prior live baseline, a positive load and completed work, and compares mixed units", () => {
    const sets = [makeSet({ kind: "warmup", amount: 120 }), makeSet({ amount: null }),
      makeSet({ amount: 90, completedAt: "" }), makeSet({ reps: 0, amount: 100 }),
      makeSet({ id: "lb", unit: "lb", amount: 110 }), makeSet({ id: "kg", amount: 51 })];
    const invalid = [{ ...past, deletedAt: past.endedAt }, { ...past, endedAt: null }, { ...past, id: "draft" }];
    expect(liveSetRecords("draft", invalid, [{ exerciseId, sets }]).size).toBe(0);
    expect([...liveSetRecords("draft", [past], [{ exerciseId, sets }])]).toEqual([["kg", "load"]]);
  });
});

describe("helpers: toKg and epleyE1rm", () => {
  it("normalizes kg and lb to kg", () => {
    expect(toKg({ amount: 100, unit: "kg" })).toBe(100);
    expect(toKg({ amount: 100, unit: "lb" })).toBeCloseTo(100 * LB_TO_KG, 6);
  });

  it("computes Epley e1RM for 1..12 reps and returns null above 12 reps", () => {
    expect(epleyE1rm(100, 1)).toBe(100);
    expect(epleyE1rm(100, 6)).toBeCloseTo(120, 6);
    expect(epleyE1rm(100, 12)).toBeCloseTo(140, 6);
    expect(epleyE1rm(100, 13)).toBeNull();
    expect(epleyE1rm(0, 5)).toBeNull();
    expect(epleyE1rm(100, 0)).toBeNull();
  });
});

describe("newRecords", () => {
  it("reports heaviest, set volume, and session volume PRs on first exposure", () => {
    const s1 = makeSet({ amount: 100, reps: 5 });
    const s2 = makeSet({ amount: 100, reps: 6 });
    const session = makeSession({ id: "s1", date: "2026-01-01", sets: [s1, s2] });

    const records = newRecords(session, []);
    expect(records).toHaveLength(3);
    expect(records).toEqual([
      {
        exerciseId: "barbell-bench-press",
        kind: "heaviest",
        basis: "load",
        value: 100,
        previous: 0,
        set: s2,
      },
      {
        exerciseId: "barbell-bench-press",
        kind: "volume",
        basis: "set",
        value: 600,
        previous: 0,
        set: s2,
      },
      {
        exerciseId: "barbell-bench-press",
        kind: "volume",
        basis: "session",
        value: 1100,
        previous: 0,
        set: s2,
      },
    ]);
  });

  it("ignores exact ties", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(100, [8, 8, 8]),
    });
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets: workingSets(100, [8, 8, 8]),
    });

    expect(newRecords(curr, [prev])).toEqual([]);
  });

  it("reports heaviest PR alone when volume does not improve", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(100, [8, 8, 8]),
    });
    const heavySet = makeSet({ amount: 110, reps: 3 });
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets: [heavySet],
    });

    const records = newRecords(curr, [prev]);
    expect(records).toEqual([
      {
        exerciseId: "barbell-bench-press",
        kind: "heaviest",
        basis: "load",
        value: 110,
        previous: 100,
        set: heavySet,
      },
    ]);
  });

  it("reports single-set volume PR alone when session total is lower", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(100, [5, 5, 5]), // best set 500, session 1500
    });
    const bigSet = makeSet({ amount: 90, reps: 8 }); // 720
    const backOff = makeSet({ amount: 90, reps: 4 }); // 360 -> session 1080
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets: [bigSet, backOff],
    });

    const records = newRecords(curr, [prev]);
    expect(records).toEqual([
      {
        exerciseId: "barbell-bench-press",
        kind: "volume",
        basis: "set",
        value: 720,
        previous: 500,
        set: bigSet,
      },
    ]);
  });

  it("reports session volume PR alone when best single set ties", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(100, [8, 8]), // best set 800, session 1600
    });
    const sets = workingSets(100, [8, 8, 8]); // best set 800 (tie), session 2400
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets,
    });

    const records = newRecords(curr, [prev]);
    expect(records).toEqual([
      {
        exerciseId: "barbell-bench-press",
        kind: "volume",
        basis: "session",
        value: 2400,
        previous: 1600,
        set: sets[2],
      },
    ]);
  });

  it("reports both set and session volume bases when both improve", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(100, [5, 5]), // best load 100, best set 500, session 1000
    });
    const set1 = makeSet({ amount: 90, reps: 8 }); // 720
    const set2 = makeSet({ amount: 90, reps: 8 }); // 720, session 1440
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets: [set1, set2],
    });

    const records = newRecords(curr, [prev]);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      kind: "volume",
      basis: "set",
      value: 720,
      previous: 500,
      set: set1,
    });
    expect(records[1]).toMatchObject({
      kind: "volume",
      basis: "session",
      value: 1440,
      previous: 1000,
      set: set2,
    });
  });

  it("uses completed loaded working sets only", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: [
        makeSet({ kind: "warmup", amount: 200, reps: 10 }),
        makeSet({ kind: "drop", amount: 200, reps: 10 }),
        makeSet({ kind: "failure", amount: 200, reps: 10 }),
        makeSet({ amount: 80, reps: 8 }),
      ],
    });

    const validSet = makeSet({ amount: 85, reps: 8 });
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets: [
        makeSet({ kind: "warmup", amount: 150, reps: 5 }),
        makeSet({ kind: "drop", amount: 150, reps: 5 }),
        makeSet({ kind: "failure", amount: 150, reps: 5 }),
        makeSet({ amount: null, reps: 20 }),
        makeSet({ amount: 0, reps: 10 }),
        makeSet({ amount: 150, reps: 0 }),
        makeSet({ amount: 150, reps: 5, completedAt: "" }),
        validSet,
      ],
    });

    const records = newRecords(curr, [prev]);
    expect(records.map((r) => [r.kind, r.basis, r.value, r.previous])).toEqual([
      ["heaviest", "load", 85, 80],
      ["volume", "set", 680, 640],
      ["volume", "session", 680, 640],
    ]);
  });

  it("ignores deleted and unfinished sessions in history and current session", () => {
    const validPrev = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(80, [5]),
    });
    const deletedPrev = makeSession({
      id: "s2",
      date: "2026-01-02",
      sets: workingSets(200, [10]),
      deletedAt: "2026-01-02T12:00:00Z",
    });
    const unfinishedPrev = makeSession({
      id: "s3",
      date: "2026-01-03",
      sets: workingSets(200, [10]),
      endedAt: null,
    });

    const curr = makeSession({
      id: "s4",
      date: "2026-01-04",
      sets: workingSets(90, [5]),
    });

    const records = newRecords(curr, [validPrev, deletedPrev, unfinishedPrev]);
    expect(records.find((r) => r.basis === "load")).toMatchObject({
      value: 90,
      previous: 80,
    });

    const deletedCurr = makeSession({
      id: "s5",
      date: "2026-01-05",
      sets: workingSets(300, [5]),
      deletedAt: "2026-01-05T12:00:00Z",
    });
    const unfinishedCurr = makeSession({
      id: "s6",
      date: "2026-01-06",
      sets: workingSets(300, [5]),
      endedAt: null,
    });

    expect(newRecords(deletedCurr, [validPrev])).toEqual([]);
    expect(newRecords(unfinishedCurr, [validPrev])).toEqual([]);
  });

  it("normalizes mixed lb and kg units to kg", () => {
    const prevLb = makeSession({
      id: "s1",
      date: "2026-01-01",
      sets: workingSets(220, [5], { unit: "lb" }), // ~99.7903214 kg
    });
    const currKg = makeSession({
      id: "s2",
      date: "2026-01-04",
      sets: workingSets(100, [5], { unit: "kg" }),
    });

    const records = newRecords(currKg, [prevLb]);
    const heaviest = records.find((r) => r.kind === "heaviest");
    expect(heaviest).toBeDefined();
    expect(heaviest!.value).toBe(100);
    expect(heaviest!.previous).toBeCloseTo(220 * LB_TO_KG, 6);

    const heavierLb = makeSession({
      id: "s3",
      date: "2026-01-07",
      sets: workingSets(225, [5], { unit: "lb" }), // ~102.05828325 kg
    });
    const lbRecords = newRecords(heavierLb, [prevLb, currKg]);
    const lbHeaviest = lbRecords.find((r) => r.kind === "heaviest");
    expect(lbHeaviest).toBeDefined();
    expect(lbHeaviest!.value).toBeCloseTo(225 * LB_TO_KG, 6);
    expect(lbHeaviest!.previous).toBe(100);
  });

  it("evaluates multiple exercises independently in one session", () => {
    const prev = makeSession({
      id: "s1",
      date: "2026-01-01",
      exercises: [
        { exerciseId: "barbell-back-squat", sets: workingSets(120, [5]) },
        { exerciseId: "barbell-bench-press", sets: workingSets(80, [5]) },
      ],
    });
    const curr = makeSession({
      id: "s2",
      date: "2026-01-04",
      exercises: [
        { exerciseId: "barbell-back-squat", sets: workingSets(120, [5]) }, // tie
        { exerciseId: "barbell-bench-press", sets: workingSets(82.5, [5]) }, // PR
      ],
    });

    const records = newRecords(curr, [prev]);
    expect(records.every((r) => r.exerciseId === "barbell-bench-press")).toBe(true);
    expect(records).toHaveLength(3);
  });
});

describe("trend", () => {
  it("returns building when fewer than 4 qualifying exposures exist", () => {
    const history = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [8, 8, 8]) }),
    ];

    expect(trend("barbell-bench-press", [], 3, 0)).toBe("building");
    expect(trend("barbell-bench-press", history.slice(0, 1), 3, 0)).toBe("building");
    expect(trend("barbell-bench-press", history, 3, 0)).toBe("building");
  });

  it("returns progressing when load, reps, e1RM, or volume PR increases", () => {
    const history = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [9, 8, 8]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [9, 9, 8]) }),
      makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(100, [9, 9, 9]) }),
    ];

    expect(trend("barbell-bench-press", history, 3, 0)).toBe("progressing");
  });

  it("returns stalled after 3 flat exposures and plateau after 6 flat or after a reset", () => {
    const makeFlat = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeSession({
          id: `s${i + 1}`,
          date: `2026-01-${String(1 + i * 3).padStart(2, "0")}`,
          sets: workingSets(100, [8, 8, 8]),
        }),
      );

    // 1 baseline + 3 flat = 4 exposures
    const stalledHistory = makeFlat(4);
    expect(trend("barbell-bench-press", stalledHistory, 3, 0)).toBe("stalled");
    expect(trend("barbell-bench-press", stalledHistory, 3, 1)).toBe("plateau");

    // 1 baseline + 6 flat = 7 exposures
    const plateauHistory = makeFlat(7);
    expect(trend("barbell-bench-press", plateauHistory, 3, 0)).toBe("plateau");
  });

  it("returns regressing when top-set e1RM drops 5% or more over 2 exposures", () => {
    // 100x10 e1RM = 133.33, 100x9 = 130 (-2.5%), 100x8 = 126.67 (-5.0%)
    const gradualDrop = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [10, 10, 10]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [10, 10, 10]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [9, 9, 9]) }),
      makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(100, [8, 8, 8]) }),
    ];
    expect(trend("barbell-bench-press", gradualDrop, 3, 0)).toBe("regressing");

    // Single bad day does NOT trigger regressing
    const singleBadDay = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(95, [10, 10, 10]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [10, 10, 10]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [10, 10, 10]) }),
      makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(100, [7, 7, 7]) }),
    ];
    expect(trend("barbell-bench-press", singleBadDay, 3, 0)).toBe("progressing");
  });

  it("ignores deloads, <50% completion, deleted, and unfinished sessions", () => {
    const history = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s2", date: "2026-01-03", sets: workingSets(70, [8, 8, 8]), deload: true }),
      makeSession({ id: "s3", date: "2026-01-05", sets: workingSets(100, [8]) }), // 1/3 < 50%
      makeSession({
        id: "s4",
        date: "2026-01-06",
        sets: workingSets(100, [8, 8, 8]),
        deletedAt: "2026-01-06T12:00:00Z",
      }),
      makeSession({
        id: "s5",
        date: "2026-01-07",
        sets: workingSets(100, [8, 8, 8]),
        endedAt: null,
      }),
      makeSession({ id: "s6", date: "2026-01-08", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s7", date: "2026-01-11", sets: workingSets(100, [8, 8, 8]) }),
    ];

    // Only s1, s6, s7 qualify -> 3 exposures -> building
    expect(trend("barbell-bench-press", history, 3, 0)).toBe("building");

    // 50% exact completion (2 of 4 planned sets) counts
    const halfComplete = [
      makeSession({ id: "h1", date: "2026-01-01", sets: workingSets(100, [8, 8]) }),
      makeSession({ id: "h2", date: "2026-01-04", sets: workingSets(100, [8, 8]) }),
      makeSession({ id: "h3", date: "2026-01-07", sets: workingSets(100, [8, 8]) }),
      makeSession({ id: "h4", date: "2026-01-10", sets: workingSets(100, [8, 8]) }),
    ];
    expect(trend("barbell-bench-press", halfComplete, 4, 0)).toBe("stalled");
  });

  it("resets exposure streak after >14 day gap but preserves <=14 day gap", () => {
    const base = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [8, 8, 8]) }),
    ];

    // 14-day gap (Jan 7 -> Jan 21): keeps streak -> 4 flat -> stalled
    const exact14 = [
      ...base,
      makeSession({ id: "s4", date: "2026-01-21", sets: workingSets(100, [8, 8, 8]) }),
    ];
    expect(trend("barbell-bench-press", exact14, 3, 0)).toBe("stalled");

    // 15-day gap (Jan 7 -> Jan 22): resets streak -> 1 exposure -> building
    const gap15 = [
      ...base,
      makeSession({ id: "s4", date: "2026-01-22", sets: workingSets(100, [8, 8, 8]) }),
    ];
    expect(trend("barbell-bench-press", gap15, 3, 0)).toBe("building");
  });

  it("recognizes rebuilding progress after a load reset", () => {
    const history = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(100, [8, 8, 8]) }),
      makeSession({ id: "s5", date: "2026-01-13", sets: workingSets(90, [8, 8, 8]) }),
      makeSession({ id: "s6", date: "2026-01-16", sets: workingSets(92.5, [8, 8, 8]) }),
      makeSession({ id: "s7", date: "2026-01-19", sets: workingSets(95, [8, 8, 8]) }),
    ];

    expect(trend("barbell-bench-press", history, 3, 1)).toBe("progressing");
  });

  it("handles >12 rep sets without Epley e1RM and recognizes session volume PRs", () => {
    const highRepStall = [
      makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(12, [15, 15, 15]) }),
      makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(12, [15, 15, 15]) }),
      makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(12, [15, 15, 15]) }),
      makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(12, [15, 15, 15]) }),
    ];
    expect(trend("barbell-bench-press", highRepStall, 3, 0)).toBe("stalled");

    // Same top load (100x5), same total reps (15), but higher back-off load -> session volume PR
    const volumePr = [
      makeSession({
        id: "v1",
        date: "2026-01-01",
        sets: [
          makeSet({ amount: 100, reps: 5 }),
          makeSet({ amount: 80, reps: 5 }),
          makeSet({ amount: 80, reps: 5 }),
        ],
      }),
      makeSession({
        id: "v2",
        date: "2026-01-04",
        sets: [
          makeSet({ amount: 100, reps: 5 }),
          makeSet({ amount: 80, reps: 5 }),
          makeSet({ amount: 80, reps: 5 }),
        ],
      }),
      makeSession({
        id: "v3",
        date: "2026-01-07",
        sets: [
          makeSet({ amount: 100, reps: 5 }),
          makeSet({ amount: 80, reps: 5 }),
          makeSet({ amount: 80, reps: 5 }),
        ],
      }),
      makeSession({
        id: "v4",
        date: "2026-01-10",
        sets: [
          makeSet({ amount: 100, reps: 5 }),
          makeSet({ amount: 90, reps: 5 }),
          makeSet({ amount: 90, reps: 5 }),
        ],
      }),
    ];
    expect(trend("barbell-bench-press", volumePr, 3, 0)).toBe("progressing");
  });
});

describe("nextTarget", () => {
  it("returns first-time target with null load when there is no history", () => {
    const slot = makeSlot();
    const target = nextTarget(slot, [], 2.5, "kg", 0);

    expect(target).toEqual({
      exerciseId: "barbell-bench-press",
      slotId: "slot-bench",
      load: null,
      reps: { min: 8, max: 12 },
      sets: 3,
      reason: "first-time",
    });
  });

  it("holds load with hold-after-pain when most recent session had a pain flag", () => {
    const slot = makeSlot();
    const history = [
      makeSession({
        id: "s1",
        date: "2026-01-01",
        sets: workingSets(80, [12, 12, 12], { rir: 1, pain: true }),
      }),
    ];

    const target = nextTarget(slot, history, 2.5, "kg", 0);
    expect(target).toEqual({
      exerciseId: "barbell-bench-press",
      slotId: "slot-bench",
      load: { amount: 80, unit: "kg" },
      reps: { min: 8, max: 12 },
      sets: 3,
      reason: "hold-after-pain",
    });

    // Pain on an incomplete session (stopped early due to pain) still holds
    const stoppedEarly = [
      makeSession({
        id: "s1",
        date: "2026-01-01",
        sets: workingSets(80, [10, 10, 10]),
      }),
      makeSession({
        id: "s2",
        date: "2026-01-04",
        sets: [makeSet({ amount: 80, reps: 4, pain: true })],
      }),
    ];
    expect(nextTarget(slot, stoppedEarly, 2.5, "kg", 0).reason).toBe("hold-after-pain");

    // Once a subsequent pain-free session is completed, progression resumes
    const recovered = [
      ...history,
      makeSession({
        id: "s2",
        date: "2026-01-04",
        sets: workingSets(80, [12, 12, 12], { rir: 2 }),
      }),
    ];
    const next = nextTarget(slot, recovered, 2.5, "kg", 0);
    expect(next.reason).toBe("add-load");
    expect(next.load).toEqual({ amount: 82.5, unit: "kg" });
  });

  describe("double progression", () => {
    const slot = makeSlot({ progression: "double", sets: 3, reps: { min: 8, max: 12 }, targetRir: 2 });

    it("adds increment and returns to min reps when all working sets hit >= max at RIR <= target", () => {
      const history = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          sets: workingSets(80, [12, 12, 12], { rirs: [2, 2, 1] }),
        }),
      ];

      expect(nextTarget(slot, history, 2.5, "kg", 0)).toEqual({
        exerciseId: "barbell-bench-press",
        slotId: "slot-bench",
        load: { amount: 82.5, unit: "kg" },
        reps: { min: 8, max: 12 },
        sets: 3,
        reason: "add-load",
      });
    });

    it("holds load and adds 1 rep to weakest set when not all sets hit max", () => {
      const history = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          sets: workingSets(80, [12, 10, 9], { rir: 2 }),
        }),
      ];

      expect(nextTarget(slot, history, 2.5, "kg", 0)).toEqual({
        exerciseId: "barbell-bench-press",
        slotId: "slot-bench",
        load: { amount: 80, unit: "kg" },
        reps: { min: 10, max: 12 },
        sets: 3,
        reason: "add-reps",
      });
    });

    it("holds load when RIR exceeds targetRir even if all sets hit max reps", () => {
      const history = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          sets: workingSets(80, [12, 12, 12], { rirs: [2, 3, 2] }),
        }),
      ];

      const target = nextTarget(slot, history, 2.5, "kg", 0);
      expect(target.reason).toBe("add-reps");
      expect(target.load).toEqual({ amount: 80, unit: "kg" });
      expect(target.reps).toEqual({ min: 12, max: 12 });
    });

    it("does not add load when fewer than planned working sets were completed", () => {
      const history = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          sets: workingSets(80, [12, 12], { rir: 2 }),
        }),
      ];

      const target = nextTarget(slot, history, 2.5, "kg", 0);
      expect(target.reason).toBe("add-reps");
      expect(target.load).toEqual({ amount: 80, unit: "kg" });
    });
  });

  describe("linear progression", () => {
    const slot = makeSlot({
      id: "slot-squat",
      exerciseId: "barbell-back-squat",
      progression: "linear",
      sets: 3,
      reps: { min: 5, max: 5 },
      targetRir: 2,
    });

    it("adds increment when all working sets hit min reps", () => {
      const history = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          exerciseId: "barbell-back-squat",
          sets: workingSets(100, [5, 5, 5]),
        }),
      ];

      expect(nextTarget(slot, history, 2.5, "kg", 0)).toEqual({
        exerciseId: "barbell-back-squat",
        slotId: "slot-squat",
        load: { amount: 102.5, unit: "kg" },
        reps: { min: 5, max: 5 },
        sets: 3,
        reason: "add-load",
      });
    });

    it("holds load after one miss and resets -10% rounded to increment after two consecutive misses", () => {
      const oneMiss = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          exerciseId: "barbell-back-squat",
          sets: workingSets(95, [5, 5, 5]),
        }),
        makeSession({
          id: "s2",
          date: "2026-01-04",
          exerciseId: "barbell-back-squat",
          sets: workingSets(97.5, [5, 5, 5]),
        }),
        makeSession({
          id: "s3",
          date: "2026-01-07",
          exerciseId: "barbell-back-squat",
          sets: workingSets(100, [5, 5, 4]),
        }),
      ];

      const afterFirstMiss = nextTarget(slot, oneMiss, 2.5, "kg", 0);
      expect(afterFirstMiss.reason).toBe("add-reps");
      expect(afterFirstMiss.load).toEqual({ amount: 100, unit: "kg" });

      const twoMisses = [
        ...oneMiss,
        makeSession({
          id: "s4",
          date: "2026-01-10",
          exerciseId: "barbell-back-squat",
          sets: workingSets(100, [5, 4, 4]),
        }),
      ];

      const afterSecondMiss = nextTarget(slot, twoMisses, 2.5, "kg", 0);
      expect(afterSecondMiss.reason).toBe("reset");
      expect(afterSecondMiss.load).toEqual({ amount: 90, unit: "kg" });
    });

    it("preserves lb loads and rounds reset to lb increment", () => {
      const twoLbMisses = [
        makeSession({
          id: "s1",
          date: "2026-01-01",
          exerciseId: "barbell-back-squat",
          sets: workingSets(135, [5, 5, 4], { unit: "lb" }),
        }),
        makeSession({
          id: "s2",
          date: "2026-01-04",
          exerciseId: "barbell-back-squat",
          sets: workingSets(135, [5, 4, 4], { unit: "lb" }),
        }),
      ];

      // 135 * 0.9 = 121.5 -> rounded to 5 lb increment = 120 lb
      const target = nextTarget(slot, twoLbMisses, 5, "lb", 0);
      expect(target.reason).toBe("reset");
      expect(target.load).toEqual({ amount: 120, unit: "lb" });
    });
  });

  describe("trend overrides", () => {
    const slot = makeSlot({ progression: "double", sets: 3, reps: { min: 8, max: 12 } });

    it("resets -10% rounded to increment when stalled", () => {
      // 80 * 0.9 = 72 -> rounded to 2.5 = 72.5
      const stalled = [
        makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(80, [10, 10, 10]) }),
        makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(80, [10, 10, 10]) }),
        makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(80, [10, 10, 10]) }),
        makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(80, [10, 10, 10]) }),
      ];

      const target = nextTarget(slot, stalled, 2.5, "kg", 0);
      expect(target.reason).toBe("reset");
      expect(target.load).toEqual({ amount: 72.5, unit: "kg" });
      expect(target.reps).toEqual({ min: 8, max: 12 });
    });

    it("holds load without increase or reset when regressing", () => {
      const regressing = [
        makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(100, [10, 10, 10]) }),
        makeSession({ id: "s2", date: "2026-01-04", sets: workingSets(100, [10, 10, 10]) }),
        makeSession({ id: "s3", date: "2026-01-07", sets: workingSets(100, [9, 9, 9]) }),
        makeSession({ id: "s4", date: "2026-01-10", sets: workingSets(100, [8, 8, 8]) }),
      ];

      const target = nextTarget(slot, regressing, 2.5, "kg", 0);
      expect(target.reason).toBe("add-reps");
      expect(target.load).toEqual({ amount: 100, unit: "kg" });
    });

    it("ignores deload sessions when determining next target load", () => {
      const history = [
        makeSession({ id: "s1", date: "2026-01-01", sets: workingSets(80, [12, 12, 12], { rir: 2 }) }),
        makeSession({
          id: "s2",
          date: "2026-01-08",
          sets: workingSets(55, [8, 8, 8]),
          deload: true,
        }),
      ];

      const target = nextTarget(slot, history, 2.5, "kg", 0);
      expect(target.reason).toBe("add-load");
      expect(target.load).toEqual({ amount: 82.5, unit: "kg" });
    });
  });
});
