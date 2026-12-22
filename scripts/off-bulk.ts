/** Local only. Node 24+, official tab-separated en.openfoodfacts.org.products.csv.gz.
 * Usage: node scripts/off-bulk.ts dump.gz [output.csv] [limit]
 * A disk-backed temporary SQLite index ranks and de-duplicates before export.
 * The optional output is data for COPY, never executable SQL or a DB connection. */
import { createReadStream, createWriteStream } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createGunzip } from "node:zlib";
import { energyProblem, MAX_KCAL_PER_100G_ONLINE } from "../supabase/functions/_shared/energyPlausibility.ts";
import { normalizeCode } from "../supabase/functions/_shared/gtin.ts";
import { mapOffProduct, massFields } from "../supabase/functions/off-barcode/off.ts";

const [, , input, output, cap] = process.argv;
const limit = Number(cap ?? Number.MAX_SAFE_INTEGER);
if (!input || !Number.isSafeInteger(limit) || limit <= 0) throw new Error("Expected dump.gz [output.csv] [positive row limit]");
const db = new DatabaseSync(process.env.OFF_IN_MEMORY === "1" ? ":memory:" : "");
db.exec(`PRAGMA cache_size=-131072;
  CREATE TABLE candidate(gtin TEXT PRIMARY KEY, score INTEGER, market TEXT, supplement INTEGER, foods TEXT) WITHOUT ROWID;
  BEGIN`);
const insert = db.prepare(`INSERT INTO candidate VALUES (?,?,?,?,?)
  ON CONFLICT(gtin) DO UPDATE SET score=excluded.score,market=excluded.market,
  supplement=excluded.supplement, foods=excluded.foods WHERE excluded.score>candidate.score`);
const file = createReadStream(input);
const stream = input.endsWith(".gz") ? file.pipe(createGunzip()) : file;
file.on("error", e => stream.destroy(e));
let scanned = 0, malformed = 0, eligible = 0;
let headers: string[] = [];
const index: Record<string, number> = {};
let fields: [number, string][] = [];
for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
  // OFF TSV uses literal tabs as delimiters, no CSV quoting. Never shift a damaged row.
  const cells = line.split("\t");
  if (!headers.length) {
    headers = cells;
    headers.forEach((h, i) => { index[h] = i; });
    for (const h of ["code","product_name","countries_tags","categories_tags","energy_100g","proteins_100g","completeness"]) {
      if (index[h] === undefined) throw new Error("Missing OFF column " + h);
    }
    fields = [...Object.keys(massFields), "energy", "energy-kcal", "energy-kj", "polyols", "salt"]
      .map((key): [number, string] => [index[key + "_100g"], key + "_100g"]).filter(([i]) => i !== undefined);
    continue;
  }
  scanned++;
  if (cells.length !== headers.length) { malformed++; continue; }
  const code = normalizeCode(cells[index.code]);
  if (!code.ok || /^0+$/.test(code.original) || cells[index.no_nutrition_data] === "on") continue;
  const nutriments: Record<string, string> = {};
  for (const [i, key] of fields) if (cells[i]) nutriments[key] = cells[i];
  const item = mapOffProduct({
    code: code.original, product_name: cells[index.product_name], generic_name: cells[index.generic_name],
    brands: cells[index.brands], countries_tags: cells[index.countries_tags].split(","),
    categories_tags: cells[index.categories_tags].split(","), serving_size: cells[index.serving_size],
    serving_quantity: cells[index.serving_quantity], nutriments,
  }, code.gtin14);
  if (!item) continue;
  const n = item.per100g;
  const complete = [n.energy, n.protein, n.totalFat, n.carbohydrates].every(v => v !== undefined);
  const micro = item.supplement && Object.keys(n).some(k => !["energy","protein","totalFat","carbohydrates","fiber","polyols","sugar","saturatedFat","transFat"].includes(k) && n[k] > 0);
  if (!complete && !micro) continue;
  if (energyProblem(n, { maxKcal: MAX_KCAL_PER_100G_ONLINE, name: item.name })) continue;
  if (n.carbohydrates > 105 || n.protein + n.totalFat + n.carbohydrates > 110) continue;
  const score = (cells[index.data_quality_errors_tags] ? 0 : 10000) + (item.brand ? 500 : 0)
    + (item.servingSize ? 500 : 0) + Math.round((Number(cells[index.completeness]) || 0) * 1000)
    + Math.min(Object.keys(n).length, 20) * 10;
  insert.run(code.gtin14, score, item.labelRegion ?? "other", Number(!!item.supplement), JSON.stringify([item]));
  eligible++;
}
if (!scanned || !eligible) throw new Error("No usable dump rows");
db.exec("COMMIT; CREATE INDEX ranked ON candidate(score DESC,gtin)");
console.log({ scanned, malformed, eligible });
console.table(db.prepare(`SELECT market, count(*) AS products, sum(supplement) AS supplements,
  sum(length(CAST(foods AS BLOB))) AS json_bytes FROM candidate GROUP BY market`).all());
const rows = db.prepare("SELECT gtin,foods FROM candidate ORDER BY score DESC,gtin LIMIT ?");
let count = 0, bytes = 0;
const out = output ? createWriteStream(output, { flags: "wx" }) : undefined;
for (const { gtin, foods } of rows.iterate(limit)) {
  const line = String(gtin) + ',"' + String(foods).replaceAll('"', '""') + '"\n';
  bytes += Buffer.byteLength(line);
  if (out && !out.write(line)) await once(out, "drain");
  count++;
}
if (out) { out.end(); await once(out, "finish"); }
db.close();
console.log({ count, csvBytes: bytes });
