import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { servingText } from "../src/components/orbit/foodLabels";
import type { Food } from "../src/data/foodTypes";
import { formatLoggedAmount } from "../src/lib/loggedAmount";
import { mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";
import { resolveServingUnit } from "../src/lib/portionUnits";
import { scaleFood } from "../src/lib/nutrition";
import { parseMeasureFromText, resolveOnlineServing } from "../src/lib/servingParsing";
import { startingAmountFor, servingsWithLoggedUnit } from "../src/lib/startingAmount";

/** What the food detail's "Serving size" row says for a raw Open Food Facts serving. */
function shown(text: string, quantity?: number, unit?: string): string {
  const serving = resolveOnlineServing({ servingText: text, quantity, unit });
  return serving ? Object.values(servingText(serving)).filter(Boolean).join(" · ") : "none";
}

const nutriments = { "energy-kcal_100g": 178.57, proteins_100g: 19.64, carbohydrates_100g: 1.79, fat_100g: 9.82 };
const salmon = { code: "0096619999996", product_name: "Smoked Salmon", brands: "Kirkland", serving_size: "2 1 (56 g)",
  serving_quantity: 56, serving_quantity_unit: "g", nutriments };

describe("Open Food Facts serving sizes", () => {
  // Every string below is a real serving_size from the products loaded into Mike, unless marked.
  it.each([
    // The unit was lost ("1", "|", a stray letter). The printed weight says which one it was.
    ["2 1 (56 g)", "2 oz · 56 g"],
    ["2 1 (57 g)", "2 oz · 57 g"],
    ["3 1 (85 g)", "3 oz · 85 g"],
    ["3 1 (84 g)", "3 oz · 84 g"],
    ["4 1 (112 g)", "4 oz · 112 g"],
    ["5.3 1 (150 g)", "5.3 oz · 150 g"],
    ["12 1 (340.194 g)", "12 oz · 340 g"],
    ["2 | (56 g)", "2 oz · 56 g"],
    ["10 z (28 g)", "1 oz · 28 g"],
    ["40 z (112 g)", "4 oz · 112 g"],
    ["2 z (56 g)", "2 oz · 56 g"],
    ["40 1 (112 g)", "4 oz · 112 g"],
    // The lost unit was the weight itself, or nothing says what it was: never a guess.
    ["48 1 (48 g)", "1 serving · 48 g"],
    ["250 m (250 ml)", "1 serving · 250 mL"],
    ["370 (370 g)", "1 serving · 370 g"],
    ["1 1 (75 g)", "1 serving · 75 g"],
    ["1 100 (180 g)", "1 serving · 180 g"],
    ["2 | (85 g)", "1 serving · 85 g"],
    ["2 | ABOUT (15 g)", "1 serving · 15 g"],
    ["100 m (330 ml)", "1 serving · 330 mL"],
    ["1 , serv. size (130 g)", "1 serving · 130 g"],
    ["15 1 (15 fl oz)", "15 fl oz · 444 mL"],
    // Weights
    ["2 ONZ (56 g)", "2 oz · 56 g"],
    ["1 ONZ (28 g)", "1 oz · 28 g"],
    ["4 3/8 oz (124 g)", "4 3/8 oz · 124 g"],
    ["2.5oz", "2.5 oz · 71 g"],
    ["1.06 oz.", "1.06 oz · 30 g"],
    ["56 g (2 oz)", "2 oz · 56 g"],
    ["56 g/2oz (2 slices)", "2 oz · 56 g"],
    ["30 g", "1 serving · 30 g"],
    ["30 g.", "1 serving · 30 g"],
    ["16 г", "1 serving · 16 g"],
    ["165 gram", "1 serving · 165 g"],
    // Volumes
    ["8 OZA (240 ml)", "8 fl oz · 240 mL"],
    ["8 oz (240 ml)", "8 fl oz · 240 mL"],
    ["8 fl. oz. (240 ml)", "8 fl oz · 240 mL"],
    ["100 ml (100 ml)", "1 serving · 100 mL"],
    ["1 L", "1 L · 1000 mL"],
    ["0,5 l", "0.5 L · 500 mL"],
    ["20cl", "20 cl · 200 mL"],
    // Cups and spoons
    ["0.25 cup (28 g)", "1/4 cup · 28 g"],
    ["0.333 CUP | ABOUT (56 g)", "1/3 cup · 56 g"],
    ["0.667 CUP | ABOUT (28 g)", "2/3 cup · 28 g"],
    ["2.25 CUPS | ABOUT (28 g)", "2 1/4 cups · 28 g"],
    ["1 ½ cup (39 g)", "1 1/2 cups · 39 g"],
    ["1/3 cup (85g)", "1/3 cup · 85 g"],
    ["0.333 C (40 g)", "1/3 cup · 40 g"],
    ["1/4 cup 30 g", "1/4 cup · 30 g"],
    ["80 ml, 1/3 cup", "1/3 cup · 80 mL"],
    ["85 g (0.75 cup)", "3/4 cup · 85 g"],
    ["2 Tbsp (30 g)", "2 tbsp · 30 g"],
    ["2 thsp (30 g)", "2 tbsp · 30 g"],
    ["2 T (32 g)", "2 tbsp · 32 g"],
    ["1 1/3 Tbsp (7 g)", "1 1/3 tbsp · 7 g"],
    ["15 mL (1 Tbsp)", "1 tbsp · 15 mL"],
    ["1 tbsp/ 15 ml", "1 tbsp · 15 mL"],
    ["1.2 g, 1/4 tsp", "1/4 tsp · 1.2 g"],
    // Counted pieces
    ["2 tortillas (40 g)", "2 tortillas · 40 g"], // the tortillas in Fin's bug report
    ["2 SLICES (56 g)", "2 slices · 56 g"],
    ["15 CHIPS | ABOUT (28 g)", "15 chips · 28 g"],
    ["28 g (9 CHIPS | ABOUT)", "9 chips · 28 g"],
    ["3 PRETZELS) | (ABOUT (30 g)", "3 pretzels · 30 g"],
    ["44.0 g (1 slice (44 g) | g)", "1 slice · 44 g"],
    ["1 bar (45 g) (45 g)", "1 bar · 45 g"],
    ["1 bottle (500 ml)", "1 bottle · 500 mL"],
    ["1.0 1 (60.0 g)", "1 serving · 60 g"],
    ["37g bar", "1 serving · 37 g"],
    ["72 g, 2 pcs", "2 pcs · 72 g"],
    ["1 container, 128g", "1 container · 128 g"],
    ["1/2 Cup (28 g) (28 g)", "1/2 cup · 28 g"],
    ["1 serving (2 slices) (56 g)", "2 slices · 56 g"],
    ["1 PACKAGE (4 COOKIES) (33 g)", "1 package (4 cookies) · 33 g"],
    ["145g - 1 sandwich", "1 sandwich · 145 g"],
    // Other languages, decimal commas
    ["1 unidad 80 g", "1 unidad · 80 g"],
    ["1/2 taza de té 130 g", "1/2 taza de té · 130 g"],
    ["1 biscuit 12,5 g", "1 biscuit · 13 g"],
    ["12,5g, 2 galettes", "2 galettes · 13 g"],
    ["21,5 g = 1 Riegel", "1 Riegel · 22 g"],
    ["2 capsules (1,56 g)", "2 capsules · 1.6 g"],
    ["Un boudin 125 g", "Un boudin · 125 g"],
    ["1 barre de 20.80 g", "1 barre · 21 g"],
    ["1 條 (20 g)", "1 條 · 20 g"],
    ["1個 (18 g)", "1個 · 18 g"],
    ["30 g (Valeurs nutritionnelles moyennes pour 30 g)", "1 serving · 30 g"],
    ["40 g (Valeurs nutritionnelles moyennes pour 1 portion de 40 g (2 tranches))", "2 tranches · 40 g"],
    ["30 g (Ce produit contient 8 portions environ)", "1 serving · 30 g"],
    ["1 Porci\uFFFDn (30 g)", "1 serving · 30 g"],
    ["14 cup (30 g)", "1/4 cup · 30 g"], // the bar of the fraction was lost
    ["12 cup (130 g)", "1/2 cup · 130 g"],
    [".5oz", "0.5 oz · 14 g"],
    ["1 0z (28 g)", "1 oz · 28 g"],
    ["1 c. à soupe (15 g)", "1 c. à soupe · 15 g"],
    ["1 lámina (20 g)", "1 lámina · 20 g"],
    ["2 gélules 0.97 g", "2 gélules · 0.97 g"],
    ["1 g serving (44 g)", "1 serving · 44 g"],
    ["1 mg (85 g)", "1 serving · 85 g"],
    ["5 g (+250 ml d'eau)", "1 serving · 5 g"],
    ["1 tsp (5 ml)", "1 tsp · 5 mL"],
    ["1 TEA BAG (2 g)", "1 tea bag · 2 g"],
    ["1 TEA BAG (MAKES 8 fl oz PREPARED) (3 g)", "1 tea bag · 3 g"],
    ["85 grams (127.817 fl oz)", "1 serving · 85 g"],
    ["8 ml (1 cup)", "1 serving · 8 mL"], // a cup is not 8 ml
    ["39.3g (une tranche)", "une tranche · 39 g"],
    ["1 PIECE, PER CONTAINER ABOUT (47 g)", "1 piece · 47 g"],
    ["1 emballage (57 g)", "1 emballage · 57 g"],
    ["1 CONTAINER (55 g)", "1 container · 55 g"],
    ["1 spray (0.09 ml)", "1 spray · 0.09 mL"],
    ["28 g,1/2 bag", "1/2 bag · 28 g"],
    ["4oz/112g", "4 oz · 112 g"],
    ["180g (6x30g)", "1 serving · 180 g"],
    ["NLEA serving (30 g)", "1 serving · 30 g"], // label wording, not in the loaded sample
  ])("%s reads %s", (raw, expected) => {
    expect(shown(raw)).toBe(expected);
  });

  it("opens the salmon at 2 oz with the label's own nutrition", () => {
    const food = mapOpenFoodFactsItem(salmon)!;
    const start = startingAmountFor(food, []);
    expect(servingText(food.servings[0]!)).toEqual({ name: "2 oz", weight: "56 g" });
    expect(start).toMatchObject({ amount: 1, grams: 56 });
    const eaten = scaleFood(food, start.grams);
    expect([eaten.energy, eaten.protein, eaten.carbohydrates, eaten.totalFat].map(n => Math.round(n! * 10) / 10))
      .toEqual([100, 11, 1, 5.5]);
  });

  it("shows a serving that was already logged with the damaged label as 2 oz, and keeps its unit", () => {
    const food = mapOpenFoodFactsItem(salmon)!;
    const row = { foodId: food.id, amount: 2, unit: "2 1 (56 g)", grams: 112, addedAt: 1 };
    expect(formatLoggedAmount({ amount: 1, unit: row.unit })).toBe("2 oz (56 g)");
    expect(formatLoggedAmount(row)).toBe("2 × 2 oz (56 g)");
    expect(startingAmountFor(food, [row])).toMatchObject({ amount: 2, unit: row.unit, grams: 112 });
    expect(servingsWithLoggedUnit(food.servings, row)).toEqual(food.servings);
  });

  it("keeps the diary wording of a clean serving as it was", () => {
    for (const unit of ["1 medium", "2 tortillas (40 g)", "1/2 cup (40 g)", "container (5.3 oz)", "40 g", "1 cup, sliced"]) {
      const label = formatLoggedAmount({ amount: 1, unit }).replace(/\s/g, " ");
      expect(label).toBe(/^\d/.test(unit) ? unit : `1 ${unit}`);
    }
    expect(formatLoggedAmount({ amount: 1, unit: "1 1 (75 g)" })).toBe("1 serving (75 g)");
  });

  it("trusts the printed weight when Open Food Facts misread it", () => {
    // Real row: the "l" of a broken "láminas" was read as litres.
    expect(resolveOnlineServing({ servingText: "3.5 l\uFFFDminas (55 g)", quantity: 3500, unit: "ml" })?.grams).toBe(55);
    expect(resolveOnlineServing({ servingText: "20cl", quantity: 200, unit: "g" })?.grams).toBe(200);
  });

  it("weighs a cup from the exact fraction behind a rounded decimal", () => {
    const serving = resolveOnlineServing({ servingText: "0.333 CUP | ABOUT (56 g)", quantity: 56, unit: "g" })!;
    expect(resolveServingUnit("__unit:cup__", [serving])!.grams).toBeCloseTo(168, 2);
  });

  it("falls back to 100 g when a product prints no serving at all", () => {
    const food = mapOpenFoodFactsItem({ ...salmon, serving_size: undefined, serving_quantity: undefined })!;
    expect(startingAmountFor(food, [])).toMatchObject({ amount: 100, unit: "g", grams: 100 });
  });

  it("reads a label full of loose punctuation at once", () => {
    const started = performance.now();
    for (const noise of [" -", ".", " . ", ", ", "= ", " ca.", " /", "(", "|", "1 ", "1/", " de"]) {
      servingText({ label: `1 cup${noise.repeat(60)}z`, grams: 30 });
      servingText({ label: `${noise.repeat(60)} 30 g`, grams: 30 });
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reads a weight with no text as one serving", () => {
    expect(shown("", 56, "g")).toBe("1 serving · 56 g");
  });
});

/* 3,300 distinct strings from the loaded products (ODbL, openfoodfacts.org): the 900 most common, the damaged ones and a
 * random draw, each with the weight Open Food Facts gives it. Checked by rules, not by the parser's own answers. */
const sample: [text: string, size: number | null, unit: string | null][] =
  JSON.parse(readFileSync("tests/fixtures/off-serving-sizes.json", "utf8"));

function problems(raw: string, size: number | null, unit: string | null): string[] {
  const serving = resolveOnlineServing({ servingText: raw, quantity: size, unit });
  // A weight of exactly 1 is what a missing one looks like: those products open at 100 g.
  if (!serving) return size === 1 || (unit === "g" && size! < 0.001) ? [] : ["no serving"];
  const { name, weight } = servingText(serving);
  const out: string[] = [];
  const say = (bad: boolean, what: string) => { if (bad) out.push(what); };
  say(/[|\uFFFD"]/.test(name) && !/\d"/.test(name), "junk character");
  say((name.match(/\(/g) ?? []).length !== (name.match(/\)/g) ?? []).length, "unbalanced bracket");
  say(!/\p{L}/u.test(name), "no unit");
  say(/^[\d.,/ ]+[a-z]?$/i.test(name) && !/ L$/.test(name), "damaged unit");
  say(/\b(?:onz|oza|thsp|grm|mlt)\b/i.test(name), "database code");
  say(!/^\d[\d.]* (?:g|mL)$/.test(weight), "no weight");
  say(/\d\s*(?:g|ml)(?!\p{L})/iu.test(name), "weight said twice");
  say(name.length > 44, "too long");
  say(name !== name.trim() || /[,;:=/(-]$/.test(name), "loose end");
  const amount = Number.parseFloat(weight);
  say(Math.abs(amount - serving.grams) > Math.max(0.5, serving.grams * 0.02), "weight is not the serving's");
  const ounces = /^([\d.]+) oz\b/.exec(name);
  say(!!ounces && Math.abs(Number(ounces[1]) * 28.35 - serving.grams) > serving.grams * 0.34, "ounces do not weigh that");
  return out;
}

describe("a large sample of the loaded serving sizes", () => {
  it("holds a real sample", () => {
    expect(sample.length).toBe(3300);
    expect(new Set(sample.map(([text]) => text)).size).toBe(3300);
  });

  it("shows every one as a clean serving that weighs what the label says", () => {
    const bad = sample.flatMap(([text, size, unit]) => problems(text, size, unit).map(p => `${p}: ${text}`));
    expect(bad.join("\n")).toBe("");
  });

  it("keeps the weight Open Food Facts gives, so the calories do not move", () => {
    const moved = sample.filter(([text, size, unit]) => {
      const grams = resolveOnlineServing({ servingText: text, quantity: size, unit })?.grams ?? size!;
      return Math.abs(grams - size!) > size! * 0.02 && parseMeasureFromText(text)?.grams !== grams;
    });
    expect(moved.map(([text]) => text)).toEqual([]);
  });
});

/** Curated foods share this display: their labels were clean and must stay as they are. */
it("leaves clean labels from other sources alone", () => {
  const foods: Pick<Food, "servings">[] = [{ servings: [
    { label: "1 medium (7\" to 7-7/8\" long)", grams: 118 }, { label: "1 cup, sliced", grams: 150 }, { label: "1 cup (240 ml)", grams: 244 },
    { label: "container (5.3 oz)", grams: 150 }, { label: "3 oz", grams: 85 }, { label: "1 large egg (50 g)", grams: 50 },
    { label: "can (11 oz), undiluted", grams: 312 }, { label: "cup prepared", grams: 130 }, { label: "steak (yield from 396 g raw meat)", grams: 284 },
  ] }];
  expect(foods[0]!.servings.map(s => servingText(s).name)).toEqual([
    "1 medium (7\" to 7 7/8\" long)", "1 cup, sliced", "1 cup", "container (5.3 oz)", "3 oz", "1 large egg",
    "can (11 oz), undiluted", "cup prepared", "steak (yield from 396 g raw meat)"]);
  // The raw weight in a note is not the serving's weight, and a cup keeps the food's own density.
  expect(formatLoggedAmount({ amount: 1, unit: "steak (yield from 396 g raw meat)" }).replace(/\s/g, " ")).toBe("1 steak (yield from 396 g raw meat)");
  expect(resolveServingUnit("__unit:cup__", [{ label: "cup prepared", grams: 130 }])!.grams).toBeCloseTo(130, 1);
  expect(servingText({ label: "Serving 100 ml", grams: 106 })).toEqual({ name: "1 serving", weight: "106 g" });
});

it("keeps the serving quantity Open Food Facts gives when the label prints it too", () => {
  for (const servingText of ["1/4 cup (60 ml) (80.1 g)", "500 ml (2.1 CUPS) | PER (85 g)"]) {
    const quantity = Number(/(\d+) ml/.exec(servingText)![1]);
    expect(resolveOnlineServing({ servingText, quantity, unit: "ml" })!.grams).toBe(quantity);
  }
});

it("does not take a nutrient's amount for the serving", () => {
  expect(resolveOnlineServing({ servingText: "1 mg (85 g)", quantity: 0.001, unit: "g" })!.grams).toBe(85);
  expect(resolveOnlineServing({ servingText: "300 mg (30 g)", quantity: 0.3, unit: "g" })!.grams).toBe(30);
});

describe("labels without a separate serving quantity", () => {
  it.each([
    ["1 bottle (12 fl oz)", 354.88, "1 bottle (12 fl oz)"],
    ["1 package (2 oz)", 56.7, "1 package (2 oz)"],
    ["2 x 30 g (60 g)", 60, "1 serving"],
    ["1 cup (240 ml) (120 g)", 120, "1 cup"],
    ["200 ml (25 g)", 200, "1 serving"],
  ])("%s weighs %d", (text, grams, name) => {
    const serving = resolveOnlineServing({ servingText: text })!;
    expect(serving.grams).toBeCloseTo(grams, 1);
    expect(servingText(serving).name).toBe(name);
  });
});

it.each([
  ["1 lb (45 g)", 45, "1 serving"], ["1 fl oz (300 ml)", 300, "1 serving"], ["1 pint (100 ml)", 100, "1 serving"],
  ["1 lb (454 g)", 454, "1 lb"], ["1 lb (450 g)", 450, "1 lb"], ["8 fl oz (240 ml)", 240, "8 fl oz"], ["1 fl oz (39 g)", 39, "1 fl oz"],
])("drops a measure the printed weight contradicts: %s", (label, grams, name) => {
  expect(servingText({ label, grams }).name).toBe(name);
});

it("reads an endless label quickly", () => {
  const start = performance.now();
  for (const tail of ["-", " ", "(", "1 ", "a."]) servingText({ label: `1 cup${tail.repeat(16000)}z`, grams: 100 });
  expect(performance.now() - start).toBeLessThan(500);
});
