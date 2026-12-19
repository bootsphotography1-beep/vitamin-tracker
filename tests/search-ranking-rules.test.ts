import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG_FOODS } from "../src/data/catalog";
import type { Food } from "../src/data/foodTypes";
import { explainScore, filterFoods, parseQuery } from "../src/lib/search";

/** A record as the catalogue, a branded label or Open Food Facts builds it. */
function food(id: string, name: string, extra: Partial<Food> = {}): Food {
  return {
    id,
    name,
    source: "usda",
    dataset: "sr-legacy",
    per100g: { energy: 100, protein: 5 },
    servings: [{ label: "100 g", grams: 100 }],
    ...extra,
  };
}

const catalog = () => [...CATALOG_FOODS];
const top = (pool: Food[], query: string, options?: Parameters<typeof filterFoods>[3]) =>
  filterFoods(pool, query, "all", options)[0];
const ids = (pool: Food[], query: string, options?: Parameters<typeof filterFoods>[3]) =>
  filterFoods(pool, query, "all", options).map((f) => f.id);

describe("ranking rule: plain over flavoured", () => {
  const POOL = [
    food("blueberry", "Greek Yogurt, Blueberry", { dataset: "branded", brand: "Chobani" }),
    food("strawberry", "Yogurt, Greek, strawberry, nonfat"),
    food("plain", "Yogurt, Greek, plain, nonfat", { dataset: "foundation" }),
  ];

  it("answers a query that names no flavour with the plain record", () => {
    expect(top(POOL, "greek yog")?.id).toBe("plain");
    expect(top(POOL, "greek yogurt")?.id).toBe("plain");
    expect(top(POOL, "greek")?.id).toBe("plain");
  });

  it("answers a query that names the flavour with the flavoured record", () => {
    expect(top(POOL, "blueberry yog")?.id).toBe("blueberry");
    expect(top(POOL, "greek yogurt straw")?.id).toBe("strawberry");
  });

  it("charges the flavour only when it was not asked for", () => {
    expect(explainScore(POOL[0], parseQuery("greek yog"))?.flavor).toBeLessThan(0);
    expect(explainScore(POOL[0], parseQuery("blueberry yog"))?.flavor).toBe(0);
  });

  it("puts a plain Greek yogurt first for 'greek yog' over the real catalogue", () => {
    const first = top(catalog(), "greek yog");
    expect(first?.name).toMatch(/^Yogurt, Greek, plain/);
    expect(first?.brand).toBeUndefined();
  });

  it("keeps a USDA plain Greek yogurt ahead of online products literally named 'Yog'", () => {
    const off = (code: string, name: string): Food =>
      food(`off-${code}`, name, { source: "label", dataset: "openfoodfacts", brand: "Biokul" });
    const pool = [
      ...catalog(),
      off("8999898972273", "Biokul Greek Yog plain"),
      off("8999898972297", "Biokul Greek Yog blueberry"),
      off("8999898972303", "Biokul Greek Yog strawberry"),
    ];
    const ranked = filterFoods(pool, "greek yog", "all");
    expect(ranked[0]?.name).toMatch(/^Yogurt, Greek, plain/);
    const blueberry = ranked.findIndex((f) => f.name === "Biokul Greek Yog blueberry");
    const plain = ranked.findIndex((f) => /^Yogurt, Greek, plain/.test(f.name));
    expect(blueberry).toBeGreaterThan(plain);
  });
});

describe("ranking rule: the query reads as the start of the name", () => {
  it("reads 'greek yog' as the start of 'Yogurt, Greek, plain' said as 'Greek yogurt, plain'", () => {
    const greek = food("g", "Yogurt, Greek, plain, nonfat");
    expect(explainScore(greek, parseQuery("greek yog"))?.lead).toBe(55);
    // A prefix of the food word names the food ("yog" is "yogurt").
    expect(explainScore(greek, parseQuery("greek yog"))?.identity).toBe(65);
  });

  it("puts the food whose name starts with the typed words ahead of one that only contains them", () => {
    const pool = [
      food("cottonseed", "Seeds, cottonseed kernels, roasted"),
      food("cottage", "Cheese, cottage, creamed, large or small curd"),
    ];
    expect(top(pool, "cottage ch")?.id).toBe("cottage");
    const leading = [food("rice-cake", "Snacks, rice cakes, brown rice"), food("brown-rice", "Rice, brown, long-grain, cooked")];
    expect(top(leading, "brown ri")?.id).toBe("brown-rice");
  });

  it("lets the last word be two letters while it is being typed", () => {
    expect(top(catalog(), "almond mi")?.name).toMatch(/^Almond milk, unsweetened, plain/);
    expect(top(catalog(), "egg wh")?.name).toMatch(/^Egg, white/);
    expect(top(catalog(), "brown ri")?.id).toBe("usda-169704"); // Brown rice, cooked
  });

  it("still needs three letters for an earlier word to act as a prefix", () => {
    expect(ids([food("m", "Almond milk, unsweetened")], "mi almond")).toEqual([]);
  });

  it("reads shorthand as the food it stands for", () => {
    expect(top(catalog(), "pb")?.id).toBe("usda-172470"); // Peanut butter, smooth
  });

  it("treats a complete food word as itself, not as the start of a longer one", () => {
    const pool = [food("breadfruit", "Breadfruit, raw"), food("bread", "Bread, white, commercially prepared")];
    expect(top(pool, "bread")?.id).toBe("bread");
    const eggs = [food("eggplant", "Eggplant, raw"), food("egg", "Egg, whole, raw, fresh")];
    expect(top(eggs, "egg")?.id).toBe("egg");
    // Still found, just later.
    expect(ids(pool, "bread")).toContain("breadfruit");
  });
});

describe("ranking rule: the person's history is strong but bounded", () => {
  const strong = food("oatmeal", "Oatmeal, cooked with water");
  const weak = food("oat-bread", "Bread, oatmeal");

  it("never lifts a weak match over a strong one, however often it is logged or starred", () => {
    const options = { frequency: new Map([[weak.id, 1000]]), favourites: new Set([weak.id]) };
    expect(top([weak, strong], "oatmeal", options)?.id).toBe(strong.id);
    expect(explainScore(weak, parseQuery("oatmeal"), options)?.history).toBe(80);
  });

  it("decides between equally good matches", () => {
    const a = food("rice-a", "Rice, white, long-grain, cooked");
    const b = food("rice-b", "Rice, white, medium-grain, cooked");
    expect(top([a, b], "white ri")?.id).toBe("rice-a");
    expect(top([a, b], "white ri", { frequency: new Map([["rice-b", 3]]) })?.id).toBe("rice-b");
    expect(top([a, b], "white ri", { favourites: new Set(["rice-b"]) })?.id).toBe("rice-b");
  });

  it("lets someone who logs chickpeas get chickpeas for 'chick'", () => {
    expect(top(catalog(), "chick")?.id).toBe("usda-171477"); // Chicken breast, roasted
    const options = { frequency: new Map([["usda-173757", 6]]) };
    expect(top(catalog(), "chick", options)?.id).toBe("usda-173757"); // Chickpeas, cooked
  });
});

describe("ranking rule: unasked words cost", () => {
  it("ranks the name without extra descriptive words first", () => {
    const pool = [food("red-pepper", "Hummus, roasted red pepper, garlic"), food("plain", "Hummus, commercial")];
    expect(top(pool, "hummus")?.id).toBe("plain");
    expect(explainScore(pool[0], parseQuery("hummus"))!.extraWords).toBeLessThan(
      explainScore(pool[1], parseQuery("hummus"))!.extraWords,
    );
  });

  it("does not count USDA fortification boilerplate as an unasked word", () => {
    const milk = food("milk", "Milk, whole, 3.25% milkfat, with added vitamin D");
    expect(explainScore(milk, parseQuery("whole mil"))?.extraWords).toBe(0);
    expect(top([food("millet", "Millet, whole grain"), milk], "whole mil")?.id).toBe("milk");
  });
});

describe("ranking rule: the shorter canonical name wins a tie", () => {
  it("ranks the shorter of two otherwise equal names first", () => {
    const pool = [food("long", "Quinoa, cooked, prepared"), food("short", "Quinoa, cooked")];
    expect(top(pool, "quin")?.id).toBe("short");
    expect(explainScore(pool[0], parseQuery("quin"))!.length).toBeLessThan(
      explainScore(pool[1], parseQuery("quin"))!.length,
    );
  });
});

describe("ranking rule: generic reference records before brands nobody named", () => {
  it("puts the USDA record ahead of a popular brand's label for a query with no brand", () => {
    const pool = [
      food("chobani", "Yogurt, Greek, nonfat, plain, CHOBANI"),
      food("usda", "Yogurt, Greek, plain, nonfat", { dataset: "foundation" }),
    ];
    expect(top(pool, "greek yog")?.id).toBe("usda");
    expect(top(pool, "chobani greek")?.id).toBe("chobani");
  });
});

describe("ranking rule: typos still work", () => {
  it("finds a food through a typo and keeps a clean match above it", () => {
    expect(top(catalog(), "brocoli")?.name).toMatch(/^Broccoli/);
    const pool = [food("typo", "Cocunut Water Spring"), food("exact", "Coconut Water Spring")];
    expect(ids(pool, "coconut water")).toEqual(["exact", "typo"]);
  });
});

describe("the Kirkland case from PR #16", () => {
  const off = (id: string, name: string, brand?: string): Food =>
    food(id, name, { source: "label", dataset: "openfoodfacts", ...(brand ? { brand } : {}) });
  const SIGNATURE = off("off-0096619000001", "Kirkland Signature Coconut Water", "Kirkland Signature");
  const POOL = [
    SIGNATURE,
    off("off-0096602206599", "Kirkland Organic Coconut Water", "Kirkland"),
    off("off-0096619011111", "Kirkland Signature Mayonnaise", "Kirkland Signature"),
    off("off-0011110019479", "Coconut water", "Simple Truth Organic"),
    off("off-0099999000002", "Coconut oil", "Nature's Way"),
  ];

  it.each(["kirkland coconut water", "kirkand cocnut water", "coconut watr kirkland", "kirkland signature coconut water"])(
    "ranks Kirkland Signature Coconut Water first for %j",
    (query) => {
      expect(top(POOL, query)?.id).toBe(SIGNATURE.id);
    },
  );

  it.each(["kirk coco", "kir coc wate", "costco coconut water"])("finds it for %j", (query) => {
    expect(ids(POOL, query)).toContain(SIGNATURE.id);
  });
});

describe("generated lexicon", () => {
  it("matches what scripts/build-search-lexicon.ts derives from the catalogue", () => {
    const root = join(__dirname, "..");
    const out = execFileSync(process.execPath, [join(root, "node_modules/vite-node/vite-node.mjs"), "scripts/build-search-lexicon.ts", "--check"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(out).toContain("searchLexicon.ts is current");
  }, 60_000);
});

describe("privacy", () => {
  it("keeps search text and food names out of analytics: the ranking imports nothing that reports", () => {
    for (const file of ["src/lib/search.ts", "src/lib/searchLexicon.ts"]) {
      const source = readFileSync(join(__dirname, "..", file), "utf8");
      expect(source, file).not.toMatch(/analytics|posthog|telemetry|track\(|capture\(/i);
    }
  });
});
