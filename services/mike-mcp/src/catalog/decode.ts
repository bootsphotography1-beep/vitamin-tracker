/**
 * Decodes ONE USDA record from the app's SR Legacy / Foundation text blobs, exactly as the app's own catalogue does
 * (src/data/catalog.ts: parseBlob + toFood). The cold path never parses the whole blob: the generated index knows where
 * each record starts, and only the records a query actually chooses are decoded. tests/catalog-index.test.ts proves every
 * decoded record deep-equals the app's record.
 */
import { netCarbsOf, NUTRIENTS, type Food, type NutrientId } from "../app";

/** Same allow-list as the app's EXCLUSION_TAGS (src/data/catalog.ts). */
const EXCLUSION_TAGS = ["dairy", "eggs", "fish", "peanuts", "treeNuts", "gluten", "meat"] as const;

/** Column order of the value cells: the app's nutrient registry order. */
const NUTRIENT_ORDER: NutrientId[] = NUTRIENTS.map((n) => n.id);

export type UsdaDataset = "sr-legacy" | "foundation";

function parseTags(raw: string): Food["tags"] {
  if (!raw) return [];
  return raw.split(",").filter((tag): tag is (typeof EXCLUSION_TAGS)[number] => (EXCLUSION_TAGS as readonly string[]).includes(tag));
}

function parseServings(raw: string): Food["servings"] {
  if (!raw) return [];
  return raw
    .split(";")
    .filter(Boolean)
    .map((part) => {
      const at = part.lastIndexOf("=");
      return { label: part.slice(0, at), grams: Number(part.slice(at + 1)) };
    })
    .filter((s) => Number.isFinite(s.grams) && s.grams > 0);
}

/** The record's start offset in its blob is the index's only pointer to it. */
export function decodeUsdaRecord(blob: string, start: number, dataset: UsdaDataset): Food {
  const end = blob.indexOf("\n", start);
  const line = end === -1 ? blob.slice(start) : blob.slice(start, end);
  const [fdcIdCell, name, tagsCell, servingsCell, valuesCell] = line.split("|");
  const fdcId = Number(fdcIdCell);
  const per100g: Food["per100g"] = {};
  const cells = (valuesCell ?? "").split(",");
  for (let i = 0; i < cells.length && i < NUTRIENT_ORDER.length; i++) {
    const cell = cells[i];
    // An empty cell is UNKNOWN (no source row), never zero.
    if (cell === "") continue;
    const amount = Number(cell);
    if (Number.isFinite(amount)) per100g[NUTRIENT_ORDER[i]] = amount;
  }
  const net = netCarbsOf(per100g.carbohydrates, per100g.fiber);
  if (net !== null) per100g.netCarbs = net;
  return {
    id: `usda-${fdcId}`,
    fdcId,
    name,
    source: "usda",
    dataset,
    per100g,
    servings: [...parseServings(servingsCell ?? ""), { label: "100 g", grams: 100 }],
    tags: parseTags(tagsCell ?? ""),
  };
}

/** The record start offsets of every non-empty line in a blob, in blob order, skipping the given fdc ids. */
export function usdaRecordStarts(blob: string, skipFdcIds: ReadonlySet<number>): number[] {
  const starts: number[] = [];
  let start = 0;
  while (start < blob.length) {
    const end = blob.indexOf("\n", start);
    const lineEnd = end === -1 ? blob.length : end;
    if (lineEnd > start) {
      const fdcId = Number(blob.slice(start, lineEnd).split("|")[0]);
      if (!skipFdcIds.has(fdcId)) starts.push(start);
    }
    start = lineEnd + 1;
  }
  return starts;
}
