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
 * 34-nutrient registry in src/data/nutrients.ts. A nutrient with no row for a
 * food stays ABSENT (unknown) - it is never written as 0. An explicit source
 * zero is written as 0.
 *
 * Usage
 *   node scripts/import-offline-food-catalog.mjs
 *   node scripts/import-offline-food-catalog.mjs --cache <dir>   # reuse downloads
 *   node scripts/import-offline-food-catalog.mjs --offline       # fail if a download is missing
 *   node scripts/import-offline-food-catalog.mjs --out <dir>     # write elsewhere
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

/* -- the 34-nutrient registry (mirrors src/data/nutrients.ts) -------------
 * Order matters: it is the column order of every generated value row.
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

/** The two branded records the design calls for, by FDC id. */
const BRANDED_IDS = [
  { fdcId: 2378255, brand: "Signature Farms" },
  { fdcId: 2618266, brand: "IBP" },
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
 *  The verbatim source description is kept alongside it. */
function brandedDisplayName(description) {
  const m = /^(\d{1,3})\s*%\s*lean\s*\/\s*(\d{1,3})\s*%\s*fat\s+(.+)$/i.exec(description);
  if (!m) return description;
  const food = m[3].trim().toLowerCase();
  return `${food.charAt(0).toUpperCase()}${food.slice(1)} \u00b7 ${m[1]}% lean / ${m[2]}% fat`;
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
    const servingLabel = (payload.householdServingFullText || "").trim();
    const servings = [];
    if (Number.isFinite(servingGrams) && servingGrams > 0) {
      servings.push([
        servingLabel ? `${servingLabel} (${servingGrams} g)` : `Serving (${servingGrams} g)`,
        servingGrams,
      ]);
    }
    records.push({
      fdcId,
      brand,
      name: brandedDisplayName(payload.description),
      description: payload.description,
      brandOwner: payload.brandOwner ?? null,
      ingredients: payload.ingredients ?? null,
      gtinUpc: payload.gtinUpc ?? null,
      publicationDate: payload.publicationDate ?? null,
      per100g,
      servings,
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
 * The value columns follow the ${VALUE_COUNT}-nutrient registry order:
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
    tags: ["meat"],
  }`;
  }).join(",\n");
  return `/**
 * GENERATED FILE - do not edit by hand.
 * Regenerate with: node scripts/import-offline-food-catalog.mjs
 *
 * Verified USDA branded records, read from the official FoodData Central
 * API (/fdc/v1/food/{id}, public DEMO_KEY).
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
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  process.stdout.write("- SR Legacy ...\n");
  const sr = await buildSrLegacy({ cacheDir, offline });
  process.stdout.write("- Foundation Foods ...\n");
  const foundation = await buildFoundation({ cacheDir, offline });
  process.stdout.write("- Branded records ...\n");
  const branded = await buildBranded({ cacheDir, offline });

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

  writeFileSync(join(outDir, "brandedFoods.ts"), brandedFile(branded));

  process.stdout.write(
    `\nSR Legacy      ${sr.recordCount} records  (sha256 ${sr.archiveSha256.slice(0, 12)})\n` +
    `Foundation     ${foundation.recordCount} records  (sha256 ${foundation.archiveSha256.slice(0, 12)})\n` +
    `Branded        ${branded.length} records\n` +
    `Written to     ${outDir}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
