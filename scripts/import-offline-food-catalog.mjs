#!/usr/bin/env node
/**
 * Deterministic offline food-catalogue import.
 *
 * Reads the official USDA FoodData Central releases and writes the compact
 * offline catalogue the app ships with:
 *
 *   src/data/srLegacyCatalog.ts   USDA "SR Legacy" CSV release (2018-04)
 *   src/data/foundationCatalog.ts USDA "Foundation Foods" JSON release
 *   src/data/brandedFoods.ts      the verified branded records (FDC API)
 *
 * Every value written is the source value, in the source unit, joined on the
 * 40-nutrient catalogue registry in src/data/nutrients.ts
 * (the 41st registry id, netCarbs, is DERIVED at load time and never stored). A nutrient with no row for a
 * food stays ABSENT (unknown) - it is never written as 0. An explicit source
 * zero is written as 0.
 *
 * Usage
 *   node scripts/import-offline-food-catalog.mjs
 *   node scripts/import-offline-food-catalog.mjs --cache <dir>   # reuse downloads
 *   node scripts/import-offline-food-catalog.mjs --offline       # fail if a download is missing
 *   node scripts/import-offline-food-catalog.mjs --out <dir>     # write elsewhere
 *   node scripts/import-offline-food-catalog.mjs --branded-only  # only brandedFoods.ts
 *   node scripts/import-offline-food-catalog.mjs --skip-branded  # only the SR Legacy + Foundation blobs
 *
 * No API key is stored in the repo: the branded records come from the public
 * USDA DEMO_KEY endpoint, and the two archives come from the public USDA
 * download links. Nothing is scraped from another food service.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { parse as parseCsv } from "csv-parse/sync";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..");

/* -- the 40 stored nutrients (mirrors src/data/nutrients.ts) --------------
 * Order matters: it is the column order of every generated value row. The
 * first 34 columns are the original registry; saturatedFat (606),
 * monounsaturatedFat (645), polyunsaturatedFat (646), transFat (605), sugar
 * (269, total sugars) and cholesterol (601) were appended. netCarbs is
 * derived (carbohydrates minus fiber) and has no column.
 * `energy` uses USDA nutrient number 208 ("Energy", KCAL) - the same row the
 * existing SR Legacy catalogue uses. */
const NUTRIENTS = [
  ["energy", 208], ["protein", 203], ["totalFat", 204], ["carbohydrates", 205],
  ["fiber", 291], ["vitaminA", 320], ["vitaminC", 401], ["vitaminD", 328],
  ["vitaminE", 323], ["vitaminK", 430], ["thiamin", 404], ["riboflavin", 405],
  ["niacin", 406], ["vitaminB6", 415], ["folateDfe", 435], ["vitaminB12", 418],
  ["pantothenicAcid", 410], ["biotin", 416], ["calcium", 301], ["phosphorus", 305],
  ["magnesium", 304], ["iron", 303], ["zinc", 309], ["potassium", 306],
  ["sodium", 307], ["copper", 312], ["manganese", 315], ["selenium", 317],
  ["iodine", 314], ["fluoride", 313], ["chloride", 302], ["molybdenum", 316],
  ["chromium", 310], ["choline", 421],
  ["saturatedFat", 606], ["monounsaturatedFat", 645], ["polyunsaturatedFat", 646],
  ["transFat", 605], ["sugar", 269], ["cholesterol", 601],
];
const NUTRIENT_IDS = NUTRIENTS.map(([id]) => id);
const NBRS = NUTRIENTS.map(([, nbr]) => nbr);
const NBR_INDEX = new Map(NBRS.map((nbr, i) => [nbr, i]));
const VALUE_COUNT = NUTRIENTS.length;

/* -- sources -------------------------------------------------------------- */
const SR_LEGACY_URL =
  "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip";
const SR_LEGACY_RELEASE = "FoodData_Central_sr_legacy_food_csv_2018-04";
const FOUNDATION_URL =
  "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip";
const FOUNDATION_RELEASE = "FoodData_Central_foundation_food_json_2026-10-29";
const FDC_API = "https://api.nal.usda.gov/fdc/v1/food";
const DEMO_KEY = "DEMO_KEY";

/**
 * The verified branded records, by official FDC id. The first two are the
 * original ground-beef labels and MUST stay first and unchanged - existing
 * tests and the barcode contract refer to them by id and by gtinUpc.
 *
 * Every id below was read from the official FoodData Central Branded release
 * (fdc.nal.usda.gov, October 2026) or the /fdc/v1/food/{id} API. The brand is
 * the label brand; the brand owner comes from the source record itself.
 */
const BRANDED_IDS = [
  { fdcId: 2378255, brand: "Signature Farms" },
  { fdcId: 2618266, brand: "IBP" },
  // Cereals and oats
  { fdcId: 2517161, brand: "Cheerios" },
  { fdcId: 610432, brand: "Cheerios" },
  { fdcId: 2485431, brand: "Quaker" },
  { fdcId: 2015811, brand: "Nature's Path" },
  { fdcId: 2518855, brand: "Kellogg's" },
  // Yogurts and dairy
  { fdcId: 1871560, brand: "Chobani" },
  { fdcId: 360742, brand: "Fage" },
  { fdcId: 2027068, brand: "Siggi's" },
  { fdcId: 2278099, brand: "Fairlife" },
  { fdcId: 1870277, brand: "Sargento" },
  // Plant milks
  { fdcId: 2309560, brand: "Oatly" },
  { fdcId: 1910683, brand: "Califia Farms" },
  { fdcId: 1575644, brand: "Silk" },
  // Protein, snack bars and shakes
  { fdcId: 1864905, brand: "KIND" },
  { fdcId: 562237, brand: "Clif Bar" },
  { fdcId: 496362, brand: "Quest" },
  { fdcId: 1896501, brand: "RXBAR" },
  { fdcId: 758542, brand: "Nature Valley" },
  { fdcId: 2278095, brand: "Fairlife" },
  // Breads, pastas and grains
  { fdcId: 2471432, brand: "Dave's Killer Bread" },
  { fdcId: 1856192, brand: "Barilla" },
  { fdcId: 1858879, brand: "Kodiak Cakes" },
  { fdcId: 1460868, brand: "Triscuit" },
  { fdcId: 2383064, brand: "Siete" },
  // Nut butters and dips
  { fdcId: 1851232, brand: "Skippy" },
  { fdcId: 1921903, brand: "Justin's" },
  { fdcId: 719018, brand: "Justin's" },
  { fdcId: 2016390, brand: "Sabra" },
  { fdcId: 1927460, brand: "Sabra" },
  // Sauces, soups and packaged staples
  { fdcId: 1854781, brand: "Rao's" },
  { fdcId: 1852429, brand: "Amy's" },
  { fdcId: 610466, brand: "Annie's" },
  { fdcId: 608244, brand: "Campbell's" },
  { fdcId: 1133845, brand: "Northern Catch" },
  { fdcId: 368568, brand: "La Costeña" },
  // Beverages
  { fdcId: 1457178, brand: "Gatorade" },
  { fdcId: 2560333, brand: "LaCroix" },
  { fdcId: 1915424, brand: "Vita Coco" },
  { fdcId: 1951317, brand: "Vita Coco" },
];

/* -- tiny ZIP reader (stored + deflate), so the script needs no unzip ----- */
function unzip(buffer) {
  const out = new Map();
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i >= buffer.length - 22 - 0xffff; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip archive (no end-of-central-directory record)");
  const count = buffer.readUInt16LE(eocd + 10);
  let ptr = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) throw new Error("bad central directory entry");
    const method = buffer.readUInt16LE(ptr + 10);
    const compressedSize = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue;
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    out.set(name, method === 0 ? Buffer.from(raw) : inflateRawSync(raw));
  }
  return out;
}

/* -- downloads ------------------------------------------------------------ */
async function fetchBytes(url, { offline, cachePath }) {
  if (cachePath && existsSync(cachePath)) return readFileSync(cachePath);
  if (offline) throw new Error(`offline mode: ${url} is not in the cache (${cachePath})`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (cachePath) {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, bytes);
  }
  return bytes;
}

async function fetchJson(url, { offline, cachePath }) {
  const bytes = await fetchBytes(url, { offline, cachePath });
  return JSON.parse(bytes.toString("utf8"));
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/* -- preference tags ------------------------------------------------------
 * A tag is only written when the source record makes the claim
 * unambiguous. Absent never means "free of" - it means "not claimed". */
const MEAT_CATEGORIES = new Set([
  "Beef Products", "Poultry Products", "Pork Products",
  "Lamb, Veal, and Game Products", "Sausages and Luncheon Meats",
]);
const TREE_NUT_WORDS =
  /\b(almond|almonds|walnut|walnuts|cashew|cashews|pecan|pecans|pistachio|pistachios|hazelnut|hazelnuts|macadamia|filbert|filberts|chestnut|chestnuts|pine nut|pine nuts)\b/i;

function tagsFor(description, category) {
  const tags = [];
  const d = description;
  if (MEAT_CATEGORIES.has(category)) tags.push("meat");
  if (category === "Finfish and Shellfish Products") tags.push("fish");
  if (category === "Dairy and Egg Products") {
    tags.push(/^egg\b/i.test(d) ? "eggs" : "dairy");
  }
  if (/\bpeanut/i.test(d)) tags.push("peanuts");
  else if (TREE_NUT_WORDS.test(d)) tags.push("treeNuts");
  if (
    /\bwhole[\s-]?wheat\b/i.test(d) ||
    /^wheat flour/i.test(d) ||
    /^wheat,/i.test(d) ||
    /^bread, wheat/i.test(d)
  ) {
    tags.push("gluten");
  }
  return tags;
}

/* -- branded preference tags ---------------------------------------------
 * Branded records do not use the SR Legacy food categories. Their claims are
 * read from the USDA `brandedFoodCategory` and the verbatim ingredient list.
 * A tag is written only when the source makes the claim; absence never means
 * "free of". "meat" is inferred from a meat category or an explicit meat
 * ingredient - it is never hardcoded on a food that is not meat. */
const BRANDED_MEAT = /\b(beef|pork|bacon|chicken|turkey|lamb|veal|sausage|pepperoni|meatball|ham|gelatin)\b/i;
const BRANDED_FISH = /\b(tuna|salmon|anchov\w*|sardine|cod|haddock|fish|shrimp|crab|clam|surimi)\b/i;
const BRANDED_EGG = /\begg(?:s|\s+whites?|\s+yolks?)?\b/i;
const BRANDED_PEANUT = /\bpeanut/i;
// "butter" is deliberately absent: "peanut butter" and "almond butter" are
// nut butters, not dairy. Real dairy always says milk/cheese/yogurt/cream/whey.
const BRANDED_DAIRY = /\b(milk|cheese|yogurt|cream|whey|casein|skyr|kefir)\b/i;
const BRANDED_PLANT_MILK =
  /\b(oat\s?milk|oatmilk|almond\s?milk|almondmilk|soy\s?milk|soymilk|coconut\s?milk|coconutmilk|plant\s?milk|nutmilk)\b/i;
const BRANDED_GLUTEN = /\b(wheat|barley|rye|malt|gluten)\b/i;

function tagsForBranded(record) {
  const category = record.brandedFoodCategory ?? "";
  const text = [record.ingredients, category, record.description].filter(Boolean).join(" ");
  const plantMilk = BRANDED_PLANT_MILK.test(text) || /plant based milk/i.test(category);
  const tags = [];
  if (/meat|beef|pork|poultry|sausage|lamb|seafood/i.test(category) || BRANDED_MEAT.test(text)) {
    tags.push("meat");
  }
  if (/finfish|seafood/i.test(category) || BRANDED_FISH.test(text)) tags.push("fish");
  if (!plantMilk && BRANDED_DAIRY.test(text)) tags.push("dairy");
  if (BRANDED_EGG.test(text)) tags.push("eggs");
  if (BRANDED_PEANUT.test(text)) tags.push("peanuts");
  if (TREE_NUT_WORDS.test(text)) tags.push("treeNuts");
  if (BRANDED_GLUTEN.test(text)) tags.push("gluten");
  return tags;
}

/* -- shared helpers ------------------------------------------------------- */
function csvRows(text) {
  return parseCsv(text, { columns: true, skip_empty_lines: true, relax_column_count: true });
}

function servingsFrom(rows) {
  const out = [];
  for (const r of rows) {
    const grams = Number(r.gram_weight);
    if (!Number.isFinite(grams) || grams <= 0) continue;
    const modifier = (r.modifier || "").trim();
    if (!modifier) continue;
    const amount = Number(r.amount);
    const label = Number.isFinite(amount) && amount !== 1 ? `${amount} ${modifier}` : modifier;
    out.push([label, grams]);
  }
  return out.slice(0, 2);
}

function valuesRow(getAmount) {
  const cells = new Array(VALUE_COUNT).fill("");
  for (let i = 0; i < VALUE_COUNT; i++) {
    const raw = getAmount(NBRS[i]);
    if (raw === undefined || raw === null) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    cells[i] = String(value);
  }
  return cells.join(",");
}

function assertClean(description) {
  if (/[|\n\r]/.test(description)) {
    throw new Error(`description contains a reserved separator: ${description}`);
  }
}

function blobLine({ fdcId, description, category, tags, servings, values }) {
  assertClean(description);
  const servingText = servings.map(([label, grams]) => `${label}=${grams}`).join(";");
  return `${fdcId}|${description}|${tags.join(",")}|${servingText}|${values}`;
}

function templateEscape(text) {
  return text.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

/* -- SR Legacy ------------------------------------------------------------ */
async function buildSrLegacy({ cacheDir, offline }) {
  const zipPath = join(cacheDir, "sr-legacy.zip");
  const bytes = await fetchBytes(SR_LEGACY_URL, { offline, cachePath: zipPath });
  const files = unzip(bytes);
  const dir = `${SR_LEGACY_RELEASE}/`;
  const read = (name) => {
    const f = files.get(dir + name);
    if (!f) throw new Error(`missing ${dir + name} in the SR Legacy archive`);
    return f.toString("utf8");
  };

  const nutrientIdToNbr = new Map();
  for (const r of csvRows(read("nutrient.csv"))) {
    const nbr = Math.trunc(Number(r.nutrient_nbr));
    if (Number.isFinite(nbr)) nutrientIdToNbr.set(Number(r.id), nbr);
  }

  const categoryById = new Map();
  for (const r of csvRows(read("food_category.csv"))) {
    categoryById.set(Number(r.id), r.description);
  }

  const foodById = new Map();
  for (const r of csvRows(read("food.csv"))) {
    foodById.set(Number(r.fdc_id), {
      fdcId: Number(r.fdc_id),
      description: r.description,
      categoryId: Number(r.food_category_id),
    });
  }

  const valuesByFood = new Map();
  for (const r of csvRows(read("food_nutrient.csv"))) {
    const nbr = nutrientIdToNbr.get(Number(r.nutrient_id));
    const index = nbr === undefined ? undefined : NBR_INDEX.get(nbr);
    if (index === undefined) continue;
    const fdcId = Number(r.fdc_id);
    let row = valuesByFood.get(fdcId);
    if (!row) { row = new Map(); valuesByFood.set(fdcId, row); }
    row.set(index, Number(r.amount));
  }

  const portionsByFood = new Map();
  for (const r of csvRows(read("food_portion.csv"))) {
    const fdcId = Number(r.fdc_id);
    let list = portionsByFood.get(fdcId);
    if (!list) { list = []; portionsByFood.set(fdcId, list); }
    list.push(r);
  }

  const lines = [];
  const ids = [...foodById.keys()].sort((a, b) => a - b);
  for (const fdcId of ids) {
    const food = foodById.get(fdcId);
    const category = categoryById.get(food.categoryId) ?? "Unknown";
    const values = valuesByFood.get(fdcId);
    const row = new Array(VALUE_COUNT).fill("");
    if (values) {
      for (const [index, amount] of values) {
        if (Number.isFinite(amount)) row[index] = String(amount);
      }
    }
    lines.push(blobLine({
      fdcId,
      description: food.description,
      category,
      tags: tagsFor(food.description, category),
      servings: servingsFrom(portionsByFood.get(fdcId) ?? []),
      values: row.join(","),
    }));
  }

  return {
    lines,
    recordCount: lines.length,
    archiveSha256: sha256(bytes),
    archiveUrl: SR_LEGACY_URL,
    release: SR_LEGACY_RELEASE,
  };
}

/* -- Foundation Foods ----------------------------------------------------- */
async function buildFoundation({ cacheDir, offline }) {
  const zipPath = join(cacheDir, "foundation.zip");
  const bytes = await fetchBytes(FOUNDATION_URL, { offline, cachePath: zipPath });
  const files = unzip(bytes);
  const name = `${FOUNDATION_RELEASE}.json`;
  const raw = files.get(name);
  if (!raw) throw new Error(`missing ${name} in the Foundation Foods archive`);
  const foods = JSON.parse(raw.toString("utf8")).FoundationFoods ?? [];

  const byId = new Map(foods.map((f) => [f.fdcId, f]));
  const lines = [];
  const ids = foods.map((f) => f.fdcId).sort((a, b) => a - b);
  for (const fdcId of ids) {
    const food = byId.get(fdcId);
    const category = food.foodCategory?.description ?? "Unknown";
    const byNbr = new Map();
    for (const fn of food.foodNutrients ?? []) {
      const nbr = Math.trunc(Number(fn.nutrient?.number));
      if (Number.isFinite(nbr) && !byNbr.has(nbr)) byNbr.set(nbr, fn.amount);
    }
    // Foundation reports total sugars as 269.3 ("Sugars, Total") and, on a few
    // records, as 269 ("Total Sugars"). Prefer 269.3, then 269.
    const exact = new Map();
    for (const fn of food.foodNutrients ?? []) {
      const num = String(fn.nutrient?.number ?? "");
      if ((num === "269.3" || num === "269") && !exact.has(num)) exact.set(num, fn.amount);
    }
    const sugars = exact.get("269.3") ?? exact.get("269");
    if (sugars !== undefined && sugars !== null) byNbr.set(269, sugars);
    const energy = byNbr.get(208) ?? byNbr.get(957) ?? byNbr.get(958);
    const values = valuesRow((nbr) => (nbr === 208 ? energy : byNbr.get(nbr)));
    const servings = (food.foodPortions ?? [])
      .filter((p) => Number.isFinite(Number(p.gramWeight)) && Number(p.gramWeight) > 0)
      .map((p) => {
        const unit = p.measureUnit?.abbreviation || p.measureUnit?.name || "serving";
        const amount = Number(p.amount);
        const label = Number.isFinite(amount) && amount !== 1 ? `${amount} ${unit}` : unit;
        return [label, Number(p.gramWeight)];
      })
      .slice(0, 2);
    lines.push(blobLine({
      fdcId,
      description: food.description,
      category,
      tags: tagsFor(food.description, category),
      servings,
      values,
    }));
  }

  return {
    lines,
    recordCount: lines.length,
    archiveSha256: sha256(bytes),
    archiveUrl: FOUNDATION_URL,
    release: FOUNDATION_RELEASE,
  };
}

/* -- branded records (official FDC API) ----------------------------------- */

/** "96% LEAN/4% FAT GROUND BEEF" -> "Ground beef <middot> 96% lean / 4% fat".
 *  The verbatim source description is kept alongside it. That first path is
 *  left untouched so the two original ground-beef records keep their exact
 *  names. Every other label is only tidied - never reworded or invented. */
function brandedDisplayName(description, brand) {
  const m = /^(\d{1,3})\s*%\s*lean\s*\/\s*(\d{1,3})\s*%\s*fat\s+(.+)$/i.exec(description);
  if (m) {
    const food = m[3].trim().toLowerCase();
    return `${food.charAt(0).toUpperCase()}${food.slice(1)} \u00b7 ${m[1]}% lean / ${m[2]}% fat`;
  }
  let text = String(description).replace(/\s+/g, " ").trim();
  if (brand) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`^${escaped},\\s*`, "i"), "");
  }
  // A trailing "..., VANILLA" that only repeats the head is not a new claim.
  const comma = text.lastIndexOf(",");
  if (comma > 0) {
    const head = text.slice(0, comma).toLowerCase();
    const tail = text.slice(comma + 1).toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    if (tail.length >= 3 && head.includes(tail)) text = text.slice(0, comma).trim();
  }
  // Package sizes are not part of the food's name.
  text = text.replace(/\s*1?X?\d+(?:\.\d+)?\s*(?:OZA|OZ|GRM|MLT|ML|LB)\b\s*$/i, "");
  text = text.replace(/\b([A-Za-z]+)-\s+([A-Za-z]+)\b/g, "$1-$2");
  if (text === text.toUpperCase() && /[A-Z]{3}/.test(text)) {
    text = text.toLowerCase().replace(/(^|[\s([/,-])([a-z])/g, (_all, sep, c) => sep + c.toUpperCase());
  }
  return text.trim();
}

async function buildBranded({ cacheDir, offline }) {
  const records = [];
  for (const { fdcId, brand } of BRANDED_IDS) {
    const url = `${FDC_API}/${fdcId}?api_key=${DEMO_KEY}`;
    const cachePath = join(cacheDir, `fdc-${fdcId}.json`);
    const payload = await fetchJson(url, { offline, cachePath });
    const amounts = new Map();
    for (const fn of payload.foodNutrients ?? []) {
      const nbr = Math.trunc(Number(fn.nutrient?.number));
      if (Number.isFinite(nbr) && !amounts.has(nbr)) amounts.set(nbr, fn.amount);
    }
    const per100g = {};
    for (let i = 0; i < VALUE_COUNT; i++) {
      const raw = amounts.get(NBRS[i]);
      if (raw === undefined || raw === null) continue;
      const value = Number(raw);
      if (Number.isFinite(value)) per100g[NUTRIENT_IDS[i]] = value;
    }
    const servingGrams = Number(payload.servingSize);
    let servingLabel = (payload.householdServingFullText || "").trim();
    if (/^(none|null)$|null/i.test(servingLabel)) servingLabel = "";
    const unit = String(payload.servingSizeUnit ?? "GRM").toUpperCase();
    const isGram = unit === "G" || unit === "GRM" || unit === "GRAM" || unit === "GRAMS";
    const servings = [];
    if (isGram && Number.isFinite(servingGrams) && servingGrams > 0) {
      servings.push([
        servingLabel ? `${servingLabel} (${servingGrams} g)` : `Serving (${servingGrams} g)`,
        servingGrams,
      ]);
    } else {
      // A volume-only measure (ml) is never written as grams. The per-100 g
      // amounts are still usable through an honest 100 g reference serving.
      servings.push(["100 g", 100]);
    }
    records.push({
      fdcId,
      brand,
      name: brandedDisplayName(payload.description, brand),
      description: payload.description,
      brandOwner: payload.brandOwner ?? null,
      ingredients: payload.ingredients ?? null,
      gtinUpc: payload.gtinUpc ?? null,
      publicationDate: payload.publicationDate ?? null,
      per100g,
      servings,
      tags: tagsForBranded(payload),
    });
  }
  return records;
}

/* -- emitters ------------------------------------------------------------- */
function blobFile({ dataset, label, release, url, sha, lines, notes }) {
  const body = lines.map(templateEscape).join("\n");
  return `/**
 * GENERATED FILE - do not edit by hand.
 * Regenerate with: node scripts/import-offline-food-catalog.mjs
 *
 * Source   : ${label}
 * Release  : ${release}
 * Download : ${url}
 * SHA-256  : ${sha}
 * Records  : ${lines.length}
 *
 * Line format (one food per line):
 *   fdcId|description|tags|portionLabel=grams;...|v1,v2,...,v${VALUE_COUNT}
 *
 * The value columns follow the ${VALUE_COUNT}-nutrient catalogue order (the
 * first 34 as before, then saturatedFat, monounsaturatedFat,
 * polyunsaturatedFat, transFat, sugar, cholesterol; netCarbs is derived):
 *   ${NUTRIENT_IDS.join(", ")}
 *
 * An empty value cell means the source has NO row for that nutrient: the
 * amount is UNKNOWN, never 0. A cell reading 0 is an explicit source zero.
 *
 * ${notes}
 */
export const ${dataset}_BLOB = \`${body}\`;
export const ${dataset}_RECORD_COUNT = ${lines.length};
`;
}

function brandedFile(records) {
  const body = records.map((r) => {
    const per100g = Object.entries(r.per100g)
      .map(([id, value]) => `${id}: ${value}`)
      .join(", ");
    const servings = r.servings
      .map(([label, grams]) => `{ label: ${JSON.stringify(label)}, grams: ${grams} }`)
      .join(", ");
    return `  {
    id: "usda-${r.fdcId}",
    fdcId: ${r.fdcId},
    name: ${JSON.stringify(r.name)},
    source: "usda",
    dataset: "branded",
    brand: ${JSON.stringify(r.brand)},
    brandOwner: ${JSON.stringify(r.brandOwner)},
    description: ${JSON.stringify(r.description)},
    ingredients: ${JSON.stringify(r.ingredients)},
    gtinUpc: ${JSON.stringify(r.gtinUpc)},
    publicationDate: ${JSON.stringify(r.publicationDate)},
    per100g: { ${per100g} },
    servings: [${servings}],
    tags: ${JSON.stringify(r.tags)},
  }`;
  }).join(",\n");
  return `/**
 * GENERATED FILE - do not edit by hand.
 * Regenerate with: node scripts/import-offline-food-catalog.mjs
 *
 * Verified USDA branded records, read from official FoodData Central sources:
 * the /fdc/v1/food/{id} API (public DEMO_KEY) and the published Branded
 * release. Every value is the source value in the source unit.
 *
 * Only the nutrients the record actually reports are carried over. A nutrient
 * the record does not report stays UNKNOWN (absent) - it is never written as
 * 0 and never substituted from another form or unit. The branded records
 * report vitamin D in IU (nutrient 324), not the registry's mcg row (328),
 * so vitamin D stays unknown here.
 */
import type { Food } from "./foodTypes";

export const BRANDED_FOODS: Food[] = [
${body}
];
`;
}

/* -- main ----------------------------------------------------------------- */
async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
  };
  const has = (name) => argv.includes(`--${name}`);
  const cacheDir = resolve(flag("cache") ?? join(tmpdir(), "bloom-usda-offline-catalog"));
  const outDir = resolve(flag("out") ?? join(REPO, "src", "data"));
  const offline = has("offline");
  const brandedOnly = has("branded-only");
  const skipBranded = has("skip-branded");
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  let sr = null;
  let foundation = null;
  if (!brandedOnly) {
    process.stdout.write("- SR Legacy ...\n");
    sr = await buildSrLegacy({ cacheDir, offline });
    process.stdout.write("- Foundation Foods ...\n");
    foundation = await buildFoundation({ cacheDir, offline });
  }
  let branded = [];
  if (!skipBranded) {
    process.stdout.write("- Branded records ...\n");
    branded = await buildBranded({ cacheDir, offline });
  }

  if (sr && foundation) {
    writeFileSync(join(outDir, "srLegacyCatalog.ts"), blobFile({
      dataset: "SR_LEGACY",
      label: "USDA FoodData Central - SR Legacy",
      release: sr.release,
      url: sr.archiveUrl,
      sha: sr.archiveSha256,
      lines: sr.lines,
      notes: "Energy is USDA nutrient 208 (Energy, KCAL). Folate is nutrient 435\n * (Folate, DFE) only; no other folate form is substituted.",
    }));

    writeFileSync(join(outDir, "foundationCatalog.ts"), blobFile({
      dataset: "FOUNDATION",
      label: "USDA FoodData Central - Foundation Foods",
      release: foundation.release,
      url: foundation.archiveUrl,
      sha: foundation.archiveSha256,
      lines: foundation.lines,
      notes: "Energy is nutrient 208 when the record reports it, otherwise 957\n * (Atwater general factors). Folate, DFE (435) is not reported by this\n * release, so folate stays UNKNOWN for every Foundation record.",
    }));
  }

  if (!skipBranded) writeFileSync(join(outDir, "brandedFoods.ts"), brandedFile(branded));

  process.stdout.write(
    (sr && foundation
      ? `SR Legacy      ${sr.recordCount} records  (sha256 ${sr.archiveSha256.slice(0, 12)})\n` +
        `Foundation     ${foundation.recordCount} records  (sha256 ${foundation.archiveSha256.slice(0, 12)})\n`
      : "SR Legacy      skipped (--branded-only)\n" +
        "Foundation     skipped (--branded-only)\n") +
    (skipBranded ? "Branded        skipped (--skip-branded)\n" : `Branded        ${branded.length} records\n`) +
    `Written to     ${outDir}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
