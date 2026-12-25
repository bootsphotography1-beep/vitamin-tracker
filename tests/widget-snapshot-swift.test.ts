import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import type { DiaryEntry } from "../src/lib/storage";
import { buildTodayWidgetSnapshot } from "../src/lib/todayWidgetSnapshot";
import { initialTraining, newLift, startDraft } from "../src/lib/train/workout";
import { buildTrainingWidgetSnapshot } from "../src/lib/trainingWidgetSnapshot";

/* The widgets read what the app writes. A field with another name, or a fraction where Swift wants a whole number, makes the
 * whole snapshot unreadable and every widget blank, and no compiler sees it. So the values are held against the Swift structs. */

const swift = (name: string) => readFileSync(join(__dirname, "../native/ios/App/MikeWidgets", name), "utf8").replace(/\r\n/g, "\n");

/** Each struct in the file with its own stored fields, by name and type. */
function structs(source: string): Record<string, Record<string, string>> {
  const found: Record<string, Record<string, string>> = {}, open: { name: string | null }[] = [];
  for (const line of source.split("\n")) {
    const code = line.replace(/\/\/.*$/, ""), top = open.at(-1);
    const field = code.match(/^\s*(?:let|var) (\w+): ([\w.[\]?]+)(?: = \w+)?\s*$/);
    if (field && top?.name) found[top.name]![field[1]!] = field[2]!;
    const named = code.match(/\bstruct (\w+)/)?.[1];
    for (const brace of code.match(/[{}]/g) ?? []) {
      if (brace === "}") open.pop();
      else open.push({ name: named && !(named in found) ? (found[named] = {}, named) : null });
    }
  }
  return found;
}

function expectFits(value: unknown, type: string, all: ReturnType<typeof structs>, at: string): void {
  if (type.endsWith("?")) return value === null ? undefined : expectFits(value, type.slice(0, -1), all, at);
  if (type.startsWith("[")) {
    expect(Array.isArray(value), `${at} is a list`).toBe(true);
    (value as unknown[]).forEach((item, i) => expectFits(item, type.slice(1, -1), all, `${at}[${i}]`));
    return;
  }
  if (type === "String") return expect(typeof value, at).toBe("string");
  if (type === "Bool") return expect(typeof value, at).toBe("boolean");
  if (type === "Int") return expect(Number.isInteger(value), `${at} is a whole number: ${value}`).toBe(true);
  if (type === "Double") return expect(Number.isFinite(value), `${at} is a number: ${value}`).toBe(true);
  const fields = all[type];
  expect(fields, `${at}: Swift has no struct ${type}`).toBeDefined();
  expect(Object.keys(value as object).sort(), at).toEqual(Object.keys(fields!).sort());
  for (const [name, field] of Object.entries(fields!)) expectFits((value as Record<string, unknown>)[name], field, all, `${at}.${name}`);
}

const NOW = new Date(2026, 11, 23, 12, 0), date = "2026-12-23";
const food = (per100g: Food["per100g"]): Food => ({ id: "f", name: "F", source: "label", servings: [{ label: "S", grams: 100 }], per100g });
const plate = food({ energy: 450.4, protein: 62.3, carbohydrates: 156.7, totalFat: 42.1, vitaminD: 8, magnesium: 210, calcium: 325 });
const eaten = (grams: number): DiaryEntry[] => [{ id: "e", name: "F", foodId: "f", grams, date, meal: "lunch", addedAt: 1 }];

describe("what the app writes is what the widgets read", () => {
  it("for food: nothing yet, on the way, past the goal, no goals, and unknown amounts", () => {
    const all = structs(swift("TodayWidgetSnapshot.swift"));
    const goals = { energy: 2000.5, protein: 150.4, carbohydrates: 200.6, totalFat: 65.2 };
    const day = (entries: DiaryEntry[], of = plate, targets: typeof goals | null = goals) => buildTodayWidgetSnapshot(entries, () => of, {}, targets, date, 3, NOW.getTime());
    const days = { empty: day([]), usual: day(eaten(100)), past: day(eaten(700)), free: day(eaten(100), plate, null), unknown: day(eaten(100), food({ vitaminD: 8 } as Food["per100g"])) };
    for (const [name, value] of Object.entries(days)) expectFits(value, "TodayWidgetSnapshot", all, name);
    // The days above fill every optional part at least once.
    expect(days.past.ring.mark).not.toBeNull();
    expect(days.usual.ring.arcs).toHaveLength(3);
    expect(days.usual.calories?.target).toBeTruthy();
    expect(days.usual.lowest.length).toBeGreaterThan(0);
    expect(days.unknown.ring.macros[0]!.grams).toBeNull();
  });

  it("for training: a quiet week, a full one, and a workout in progress", () => {
    const all = structs(swift("TrainingWidgetSnapshot.swift"));
    const at = `${date}T10:00:00.000Z`, base = initialTraining();
    const session = { id: "s", date, startedAt: at, endedAt: `${date}T11:00:00.000Z`, updatedAt: at, editVersion: 1, deletedAt: null, deload: false,
      exercises: [{ exerciseId: "barbell-bench-press", sets: [1, 2, 3].map((n) => ({ id: `x${n}`, kind: "working" as const, completedAt: at, reps: 10, load: { amount: 62.5, unit: "kg" as const } })) }] };
    const draft = { ...startDraft("kg"), lifts: [newLift("barbell-bench-press")] };
    const full = buildTrainingWidgetSnapshot({ ...base, sessions: [session], draft }, "female", NOW, 3);
    expectFits(buildTrainingWidgetSnapshot(base, "male", NOW, 0), "TrainingWidgetSnapshot", all, "quiet");
    expectFits(full, "TrainingWidgetSnapshot", all, "full");
    expect(full.muscles.length).toBeGreaterThan(0);
    expect(full.running).not.toBeNull();
    // What Swift's own check of a snapshot asks for (isValid).
    expect([full.letters.length, full.days.length, full.bars.length]).toEqual([7, 7, 7]);
    expect(["male", "female"]).toContain(full.body);
  });

  it("and the check sees a renamed field and a fraction", () => {
    const all = structs("struct A: Codable {\n    static let key = \"x\"\n    let sets: Int\n    /// Words: here\n    let name: String?\n}\n");
    expect(all).toEqual({ A: { sets: "Int", name: "String?" } });
    expect(() => expectFits({ sets: 1, title: "x" }, "A", all, "a")).toThrow();
    expect(() => expectFits({ sets: 1.5, name: null }, "A", all, "a")).toThrow();
    expect(() => expectFits({ sets: 1, name: null }, "A", all, "a")).not.toThrow();
  });
});
