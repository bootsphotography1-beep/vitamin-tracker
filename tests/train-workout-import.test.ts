import { beforeEach, describe, expect, it, vi } from "vitest";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { workoutExportGuides } from "../src/lib/train/exportGuides";
import { matchWorkoutExercise } from "../src/lib/train/exerciseMatch";
import { parseWorkoutCsv } from "../src/lib/train/workoutCsv";
import { applyWorkoutImport, previewWorkoutImport, saveWorkoutImport } from "../src/lib/train/workoutImport";
import { byId, initialTraining, readTraining } from "../src/lib/train/workout";
import { isSessionBody } from "../src/lib/train/workoutItems";
import { localItems } from "../src/lib/train/workoutSync";

const strong = '\uFEFFDate,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\r\n'
  + '2026-12-01 21:30:40,"Push, pull",1h 10m,Bench Press (Barbell),W,20,12,,,"brace, ""pause""",Good,7\r\n'
  + '2026-12-01 21:30:40,"Push, pull",1h 10m,Bench Press (Barbell),1,60,8,,,"line 1\nline 2",Good,8\r\n';
const hevy = 'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_lbs,reps,distance_miles,duration_seconds,rpe\n'
  + 'Push,"2 Apr 2026, 17:35","2 Apr 2026, 18:10",Great,Incline Bench Press (Dumbbell),,,0,normal,45,8,,,\n'
  + 'Push,"2 Apr 2026, 17:35","2 Apr 2026, 18:10",Great,Incline Bench Press (Dumbbell),,,1,dropset,30,10,,,\n';
const fit = 'Date,Exercise,Category,Weight (kgs),Reps,Distance,Distance Unit,Time,Comment\n'
  + '2026-02-01,My odd lift,Other,15.5,12,,,,\n'.repeat(2)
  + '2026-01-04,Push Ups,Chest,0,20,,,,\n';

beforeEach(() => { localStorage.removeItem(COACH_STORAGE_KEY); readTraining(); });

describe("workout CSV preview", () => {
  it("preserves Strong quoting, duration, implicit units and warm-ups", () => {
    const p = previewWorkoutImport(initialTraining(), "strong", strong, { defaultUnit: "kg" });
    expect(p).toMatchObject({ sets: 2, workouts: 1, assumedUnitSets: 2, problems: [], unmatched: [] });
    const s = p.sessions[0];
    expect(s).toMatchObject({ name: "Push, pull", date: "2026-12-01", note: "Good" });
    expect(Date.parse(s.endedAt!) - Date.parse(s.startedAt)).toBe(70 * 60000);
    expect(s.exercises[0]).toMatchObject({ exerciseId: "barbell-bench-press", note: 'brace, "pause"\nline 1\nline 2',
      sets: [{ kind: "warmup", reps: 12 }, { kind: "working", load: { amount: 60, unit: "kg" } }] });
    expect(isSessionBody(s)).toBe(true);
  });

  it("reads Strong Android semicolons, decimal comma, per-row unit and explicit date order", () => {
    const csv = "Workout #;Date;Workout Name;Workout Duration;Exercise Name;Set Order;Weight;Weight Unit;Reps\n"
      + "5;02/04/2026 8:05 PM;A;00:45:00;Squat;1;42,5;kg;10\n"
      + "5;02/04/2026 8:05 PM;A;00:45:00;Squat;F;90;lbs;8";
    const p = previewWorkoutImport(initialTraining(), "strong", csv, { dateOrder: "DMY" });
    expect(p.sessions[0]).toMatchObject({ date: "2026-04-02", exercises: [{ exerciseId: "barbell-back-squat",
      sets: [{ load: { amount: 42.5, unit: "kg" } }, { kind: "failure", load: { amount: 90, unit: "lb" } }] }] });
    expect(p.assumedUnitSets).toBe(0);
  });

  it("uses Hevy's index to discard repeated rows and keeps per-set kinds", () => {
    const p = previewWorkoutImport(initialTraining(), "hevy", hevy + hevy.split("\n")[1]);
    expect(p).toMatchObject({ workouts: 1, sets: 2, problems: [{ line: 4, reason: "duplicate" }] });
    expect(p.sessions[0]).toMatchObject({ date: "2026-04-02", exercises: [{ exerciseId: "incline-dumbbell-press",
      sets: [{ kind: "working", load: { amount: 45, unit: "lb" } }, { kind: "drop" }] }] });
    expect(parseWorkoutCsv("hevy", hevy.replace("weight_lbs", "weight_kg"), "lb").sets[0].load?.unit).toBe("kg");
  });

  it("keeps Hevy sets when a later exercise block restarts its indices", () => {
    const header = hevy.split("\n")[0].split(",").map(k => '"' + k + '"').join(",");
    const row = (lift: string, index: number, kind: string, reps = "7") =>
      '"Circuit \u{1f31f}, B","29 Feb 2032, 23:54","1 Mar 2032, 00:12","go ""easy""",' +
      lift + ',,"note\ncontinued",' + index + ',' + kind + ',37.25,' + reps + ',,,';
    const block = [row("Seated V Grip Cable Row", 0, "warmup"), row("Seated V Grip Cable Row", 1, "failure")];
    const csv = [header, ...block, row("Weighted Pull-Up", 0, "dropset"), ...block,
      row("Timed hold", 0, "normal", ""), row("Missed attempt", 0, "failure", "0")].join("\r\n");
    const p = previewWorkoutImport(initialTraining(), "hevy", csv, { defaultUnit: "kg" });
    expect(p).toMatchObject({ workouts: 1, sets: 5, assumedUnitSets: 0, unmatched: [],
      problems: [{ reason: "reps" }, { reason: "reps" }] });
    expect(p.sessions[0]).toMatchObject({ name: "Circuit \u{1f31f}, B", date: "2032-02-29", note: 'go "easy"' });
    expect(p.sessions[0].exercises[0].sets.map(s => s.kind)).toEqual(["warmup", "failure", "warmup", "failure"]);
    expect(p.sessions[0].exercises[1]).toMatchObject({ exerciseId: "pull-up", sets: [{ kind: "drop", load: { amount: 37.25, unit: "lb" } }] });
  });

  it("distinguishes machine variants and avoids guessing unsupported variations", () => {
    expect(matchWorkoutExercise("Machine Plates - Shoulder Press")?.id).toBe("plate-loaded-shoulder-press");
    expect(matchWorkoutExercise("Machine Seated Shoulder Press")?.id).toBe("machine-shoulder-press");
    expect(matchWorkoutExercise("Cable Row - V Grip (Seated Cable)")?.id).toBe("seated-cable-row");
    expect(matchWorkoutExercise("Reverse single-arm band fly")).toBeUndefined();
  });

  it("keeps equal FitNotes sets, reports unknown names and supports re-mapping", () => {
    const data = initialTraining();
    const p = previewWorkoutImport(data, "fitnotes", fit);
    expect(p).toMatchObject({ workouts: 2, sets: 3, unmatched: ["My odd lift"],
      dateRange: { from: "2026-01-04", to: "2026-02-01" } });
    expect(p.sessions[0].exercises[0].sets[0].load).toBeNull();
    expect(p.sessions[1].exercises[0].sets).toHaveLength(2);
    expect(p.sessions[1].exercises[0].sets[0].load).toEqual({ amount: 15.5, unit: "kg" });
    expect(byId.has(p.customExercises[0].id)).toBe(false);
    expect(data.sessions).toHaveLength(0);
    const corrected = previewWorkoutImport(data, "fitnotes", fit, { matches: new Map([["My odd lift", "leg-press"]]) });
    expect(corrected.unmatched).toEqual([]);
    expect(corrected.sessions[1].exercises[0].exerciseId).toBe("leg-press");
  });

  it("rejects bad headers and reports malformed records without losing good sets", () => {
    expect(parseWorkoutCsv("strong", hevy, "kg").problems[0].reason).toBe("header");
    const parsed = parseWorkoutCsv("fitnotes", "Date,Exercise,Reps,Weight,Unit\n"
      + "2026-02-29,Row,8,20,kg\n2024-02-29,,8,20,lb\n2024-02-29,Run,,0,kg\n"
      + "2024-02-29,Row,8,-2,kg\n2024-02-29,Row,8,2,oz\n2024-02-29,Row,8,20,kg\n"
      + '2024-02-29,"Oops,8,20,kg', "lb");
    expect(parsed.problems.map(p => p.reason)).toEqual(["date", "exercise", "reps", "weight", "unit", "columns"]);
    expect(parsed.sets).toHaveLength(1);
  });

  it("matches reordered names, aliases and conservative typos", () => {
    expect(matchWorkoutExercise("Romanian Deadlift (BB)")?.id).toBe("barbell-rdl");
    expect(matchWorkoutExercise("Barbell Bench Pres")?.id).toBe("barbell-bench-press");
    expect(matchWorkoutExercise("Squat (Barbell)")?.id).toBe("barbell-back-squat");
    expect(matchWorkoutExercise("Press")).toBeUndefined();
  });
});

describe("import confirmation", () => {
  it("commits once, survives reload and uses only ordinary opt-in sync items", () => {
    const data = initialTraining();
    const preview = previewWorkoutImport(data, "fitnotes", fit);
    const saved = saveWorkoutImport(data, preview);
    expect(byId.get(preview.customExercises[0].id)?.name).toBe("My odd lift");
    const loaded = readTraining();
    expect(loaded.sessions).toEqual(saved.sessions);
    expect([...localItems(loaded).values()].map(x => x.kind)).toEqual(["session", "session", "exercise"]);
    expect(applyWorkoutImport(loaded, preview)).toBe(loaded);
    loaded.sessions[0].deletedAt = "2026-03-01";
    expect(previewWorkoutImport(loaded, "fitnotes", fit)).toMatchObject({
      duplicateWorkouts: 2, sets: 0, dateRange: null, workouts: 0, unmatched: [],
    });
  });

  it("does not register exercises or alter state on a storage error", () => {
    const data = initialTraining();
    const preview = previewWorkoutImport(data, "fitnotes", fit);
    const setItem = vi.fn(() => { throw new Error("quota"); });
    expect(() => saveWorkoutImport(data, preview, { setItem })).toThrow("quota");
    expect(byId.has(preview.customExercises[0].id)).toBe(false);
    expect(data.sessions).toEqual([]);
  });

  it("provides vendor sources and platform-specific steps", () => {
    expect(workoutExportGuides.strong.map(g => g.steps[1])).toEqual(["Tap Export Strong Data.", "Tap Export Data."]);
    expect(workoutExportGuides.fitnotes[0].steps.join(" ")).toContain("Spreadsheet Export");
    expect(workoutExportGuides.hevy[0].steps.join(" ")).toContain("Export Workouts");
    for (const g of Object.values(workoutExportGuides).flat()) expect(g.sourceUrl).toMatch(/^https:\/\//);
  });
});

it("keeps RPE as reps in reserve and retains Hevy superset groups", () => {
  const sets = parseWorkoutCsv("strong", strong, "lb").sets;
  expect(sets.map(s => s.rir)).toEqual([3, 2]);
  const csv = hevy.replaceAll("Dumbbell),,,", "Dumbbell),2,,");
  expect(previewWorkoutImport(initialTraining(), "hevy", csv).sessions[0].exercises[0].supersetId).toBe("2");
});

it("deduplicates equivalent sessions even if a second app uses a different title", () => {
  const data = initialTraining();
  const imported = applyWorkoutImport(data, previewWorkoutImport(data, "strong", strong));
  expect(previewWorkoutImport(imported, "strong", strong.replaceAll("Push, pull", "Renamed")).workouts).toBe(0);
  expect(parseWorkoutCsv("fitnotes", fit.replace("(kgs)", "(oz)"), "kg").problems[0].reason).toBe("unit");
});
