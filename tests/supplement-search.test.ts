import { describe, expect, it } from "vitest";
import { SUPPLEMENTS, supplementDef } from "../src/lib/supplements/catalog";
import { buildSupplementEntry, supplementFoodId } from "../src/lib/supplements/foods";
import {
  hasExactMatch,
  historyBoost,
  normalize,
  parseSupplementQuery,
  searchSupplements,
  supplementHistory,
  textScore,
} from "../src/lib/supplements/search";
import type { DiaryEntry } from "../src/lib/storage";

let seq = 0;

function makeDiaryEntry(overrides: Partial<DiaryEntry> & Pick<DiaryEntry, "foodId" | "name" | "grams">): DiaryEntry {
  seq += 1;
  return {
    id: `s-${seq}`,
    date: "2026-12-01",
    meal: "snacks",
    addedAt: seq * 1000,
    ...overrides,
  };
}

function buildD3Entries(count: number, amount: number, startAt = 1000): DiaryEntry[] {
  const def = supplementDef("vitamin-d3")!;
  return Array.from({ length: count }, (_, i) => {
    const built = buildSupplementEntry(
      { def, name: def.name, amount, unit: "IU", strength: null },
      { id: `d3-${startAt}-${i}`, date: "2026-12-01", addedAt: startAt + i },
    );
    if (!built.ok) throw new Error(`Failed to build D3 entry: ${built.reason}`);
    return built.entry;
  });
}

describe("historyBoost", () => {
  it.each([
    [0, 0],
    [1, 24],
    [2, 38],
    [3, 48],
    [7, 70],
    [100, 70],
  ])("maps count %i -> %i", (count, expected) => {
    expect(historyBoost(count)).toBe(expected);
  });
});

describe("parseSupplementQuery", () => {
  it.each<[string, { text: string; dose: { amount: number; unit: string | null } | null }]>([
    ["Vitamin D3 5000 IU", { text: "vitamin d3", dose: { amount: 5000, unit: "IU" } }],
    ["vitamin d3 5000iu", { text: "vitamin d3", dose: { amount: 5000, unit: "IU" } }],
    ["magnesium 400mg", { text: "magnesium", dose: { amount: 400, unit: "mg" } }],
    ["2 caps magnesium", { text: "magnesium", dose: { amount: 2, unit: "capsule" } }],
    ["omega 3", { text: "omega 3", dose: null }],
    ["b 12", { text: "b 12", dose: null }],
    ["coq10", { text: "coq10", dose: null }],
    ["d3", { text: "d3", dose: null }],
    ["creatine 5", { text: "creatine", dose: { amount: 5, unit: null } }],
    ["fish oil 1000 mg", { text: "fish oil", dose: { amount: 1000, unit: "mg" } }],
    ["vitamin d 5000 i.u.", { text: "vitamin d", dose: { amount: 5000, unit: "IU" } }],
    ["zinc 2 tabs", { text: "zinc", dose: { amount: 2, unit: "tablet" } }],
    ["", { text: "", dose: null }],
  ])("parses %j", (raw, expected) => {
    expect(parseSupplementQuery(raw)).toEqual(expected);
  });

  it("keeps number part of b 12 with dose null", () => {
    expect(parseSupplementQuery("b 12").dose).toBeNull();
  });
});

describe("supplementHistory", () => {
  it("groups 30 D3 rows at 5000 IU plus 2 newer rows at 2000 IU into one item with usual 5000 IU", () => {
    const diary: DiaryEntry[] = [
      ...buildD3Entries(30, 5000, 1000),
      ...buildD3Entries(2, 2000, 50000),
    ];
    const history = supplementHistory(diary);
    expect(history).toHaveLength(1);
    expect(history[0].foodId).toBe(supplementFoodId(supplementDef("vitamin-d3")!));
    expect(history[0].count).toBe(32);
    expect(history[0].usual.amount).toBe(5000);
    expect(history[0].usual.unit).toBe("IU");
    expect(history[0].usual.basisPerUnit).toBeCloseTo(0.025, 9);
  });

  it("groups manual supp-other rows by normalized name with a pipe-delimited key", () => {
    const diary: DiaryEntry[] = [
      makeDiaryEntry({
        foodId: "supp-other",
        name: "Super Greens",
        grams: 1,
        amount: 1,
        unit: "scoop",
        addedAt: 1000,
      }),
      makeDiaryEntry({
        foodId: "supp-other",
        name: "super greens ",
        grams: 1,
        amount: 1,
        unit: "scoop",
        addedAt: 2000,
      }),
    ];
    const history = supplementHistory(diary);
    expect(history).toHaveLength(1);
    expect(history[0].count).toBe(2);
    expect(history[0].key).toContain("|");
  });

  it("ignores non-supplement diary rows", () => {
    const diary: DiaryEntry[] = [
      makeDiaryEntry({ foodId: "usda-1", name: "Apple", grams: 150, addedAt: 1000 }),
      makeDiaryEntry({ foodId: "supp-zinc", name: "Zinc", grams: 30, amount: 30, unit: "mg", addedAt: 2000 }),
    ];
    const history = supplementHistory(diary);
    expect(history).toHaveLength(1);
    expect(history[0].foodId).toBe("supp-zinc");
  });
});

describe("textScore", () => {
  it("scores exact > prefix > token prefix > fuzzy > no match", () => {
    const exact = textScore("zinc", "zinc");
    const prefix = textScore("zinc", "zinc gluconate");
    const tokenPrefix = textScore("mag gly", "magnesium glycinate");
    const fuzzy = textScore("magnesuim", "magnesium");
    const none = textScore("xyzzy", "zinc");
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(tokenPrefix);
    expect(tokenPrefix).toBeGreaterThan(fuzzy);
    expect(fuzzy).toBeGreaterThan(0);
    expect(none).toBe(0);
  });
});

describe("searchSupplements autocomplete (no history)", () => {
  it.each<[string, string]>([
    ["mag gly", "magnesium-glycinate"],
    ["b12", "vitamin-b12"],
    ["cobalamin", "vitamin-b12"],
    ["omega 3", "fish-oil"],
    ["fish oil", "fish-oil"],
    ["zinc", "zinc"],
    ["d3", "vitamin-d3"],
    ["vitamin d3 5000 iu", "vitamin-d3"],
    ["coq10", "coq10"],
    ["creatine", "creatine"],
  ])("ranks %j first as %s", (query, expectedId) => {
    const results = searchSupplements(query);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].def.id).toBe(expectedId);
    for (const r of results) expect(r.score).toBeGreaterThan(0);
  });

  it("handles typos for magnesium and turmeric", () => {
    const mag = searchSupplements("magnesuim");
    expect(mag.length).toBeGreaterThan(0);
    expect(mag[0].def.id.startsWith("magnesium")).toBe(true);
    for (const r of mag) expect(r.score).toBeGreaterThan(0);

    const turm = searchSupplements("tumeric");
    expect(turm.map((r) => r.def.id)).toContain("turmeric");
    for (const r of turm) expect(r.score).toBeGreaterThan(0);
  });

  it("returns [] for unmatched query and respects limit option", () => {
    expect(searchSupplements("xyzzy")).toEqual([]);
    const limited = searchSupplements("mag", { limit: 2 });
    expect(limited).toHaveLength(2);
    for (const r of limited) expect(r.score).toBeGreaterThan(0);
  });

  it("only returns entries whose name or alias has a word starting with 'vit' for query 'vit' without history", () => {
    const results = searchSupplements("vit");
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      const candidates = [r.def.name, ...r.def.aliases];
      const matchesWordPrefix = candidates.some((c) =>
        normalize(c).split(" ").some((w) => w.startsWith("vit")),
      );
      expect(matchesWordPrefix, `Expected ${r.def.id} (${r.def.name}) name or alias to have a word starting with "vit"`).toBe(true);
    }
  });
});

describe("frequency boost with history", () => {
  it("boosts daily Vitamin D3 to the top on 'vit' with its usual 5000 IU dose", () => {
    const history = supplementHistory(buildD3Entries(30, 5000));
    const results = searchSupplements("vit", { history });
    expect(results[0].def.id).toBe("vitamin-d3");
    expect(results[0].history?.usual.amount).toBe(5000);
    expect(results[0].history?.usual.unit).toBe("IU");
  });

  it("does not throw on single-letter query 'v'", () => {
    const history = supplementHistory(buildD3Entries(30, 5000));
    expect(() => searchSupplements("v", { history })).not.toThrow();
  });

  it("boosts frequently logged zinc picolinate above generic zinc on 'zinc'", () => {
    const diary: DiaryEntry[] = Array.from({ length: 10 }, (_, i) =>
      makeDiaryEntry({
        foodId: "supp-zinc-picolinate",
        name: "Zinc picolinate",
        grams: 30,
        amount: 30,
        unit: "mg",
        addedAt: 1000 + i,
      }),
    );
    const history = supplementHistory(diary);
    const results = searchSupplements("zinc", { history });
    expect(results[0].def.id).toBe("zinc-picolinate");
  });

  it("does not let unrelated history (30x D3) beat exact match 'vitamin c'", () => {
    const history = supplementHistory(buildD3Entries(30, 5000));
    const results = searchSupplements("vitamin c", { history });
    expect(results[0].def.id).toBe("vitamin-c");
    expect(results.some((r) => r.def.id === "vitamin-d3")).toBe(false);
  });
});

describe("empty query", () => {
  it("shows history items first in history order, then popular catalog entries without duplicates", () => {
    const magDef = supplementDef("magnesium-glycinate")!;
    const diary: DiaryEntry[] = [
      ...buildD3Entries(30, 5000, 1000),
      ...Array.from({ length: 3 }, (_, i) =>
        makeDiaryEntry({
          foodId: supplementFoodId(magDef),
          name: magDef.name,
          grams: 200,
          amount: 200,
          unit: "mg",
          addedAt: 5000 + i,
        }),
      ),
    ];
    const history = supplementHistory(diary);
    const results = searchSupplements("", { history });
    expect(results.length).toBeLessThanOrEqual(8);
    expect(results[0].def.id).toBe("vitamin-d3");
    expect(results[1].def.id).toBe("magnesium-glycinate");

    const ids = results.map((r) => r.def.id);
    expect(new Set(ids).size).toBe(ids.length);

    const rest = results.slice(2);
    for (let i = 0; i < rest.length; i++) {
      expect(rest[i].def.popular).toBeDefined();
      if (i > 0) expect(rest[i].def.popular!).toBeGreaterThanOrEqual(rest[i - 1].def.popular!);
    }
  });

  it("without history sorts popular catalog entries ascending and respects default limit 8", () => {
    const results = searchSupplements("");
    expect(results.length).toBeLessThanOrEqual(8);
    const expectedPopular = SUPPLEMENTS
      .filter((def) => def.popular !== undefined)
      .sort((a, b) => (a.popular ?? 99) - (b.popular ?? 99))
      .slice(0, 8)
      .map((def) => def.id);
    expect(results.map((r) => r.def.id)).toEqual(expectedPopular);
  });
});

describe("manual entries in history", () => {
  it("finds manual supp-other entries by their own logged name", () => {
    const diary: DiaryEntry[] = Array.from({ length: 3 }, (_, i) =>
      makeDiaryEntry({
        foodId: "supp-other",
        name: "Super Greens",
        grams: 1,
        amount: 1,
        unit: "scoop",
        addedAt: 1000 + i,
      }),
    );
    const history = supplementHistory(diary);
    const results = searchSupplements("greens", { history });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].name).toBe("Super Greens");
    expect(results[0].def.id).toBe("other");
  });
});

describe("hasExactMatch", () => {
  it("returns true for exact match 'Zinc' and false for prefix 'zin'", () => {
    const results = searchSupplements("zinc");
    expect(hasExactMatch("Zinc", results)).toBe(true);
    expect(hasExactMatch("zin", results)).toBe(false);
  });
});
