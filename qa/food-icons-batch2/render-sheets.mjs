// Renders icon sheets with the repo's Playwright chromium (no dev server needed).
//
//   node qa/food-icons-batch2/render-sheets.mjs zoom    <png> id,id,...     120 pt tiles, light and dark (drawing checks)
//   node qa/food-icons-batch2/render-sheets.mjs squint  <png> <cluster|ids> 20 pt and 46 pt for a cluster (or a list of ids)
//   node qa/food-icons-batch2/render-sheets.mjs squint-all <outDir>         one squint PNG per cluster
//   node qa/food-icons-batch2/render-sheets.mjs sheet   <png>               every icon, grouped by category, 46 and 62 pt
//   node qa/food-icons-batch2/render-sheets.mjs hues    <png>               (sheet footer is built into `sheet`)
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { PALETTE, HEXES } from "./palette.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FOODS = join(ROOT, "src/assets/v7/foods");
const [mode = "sheet", out = join(tmpdir(), "food-icons.png"), arg = ""] = process.argv.slice(2);

const PREFIX = /^food-(?:grains|pasta|sushi|seafood|poultry|red-meat|eggs|dairy|cheese|fruit|vegetables|legumes|nuts|snacks|sweets|drinks|baby|meals|condiments)-/;
const files = readdirSync(FOODS).filter((n) => n.endsWith(".svg"));
const idOf = (n) => n.replace(PREFIX, "").replace(/\.svg$/, "");
const have = new Set(files.map(idOf));
const dataUri = (id) => `data:image/svg+xml;base64,${readFileSync(join(FOODS, files.find((n) => idOf(n) === id))).toString("base64")}`;

// The taxonomy, read from the mapper so the sheet never drifts from it.
const table = [...readFileSync(join(ROOT, "src/lib/foodIconMap.ts"), "utf8").matchAll(/\["([a-z-]+)", "([^"]+)", "[^"]+"\]/g)].map((m) => ({ id: m[1], group: m[2] }));

export const CLUSTERS = {
  meats: ["beef-steak", "beef-ground", "pork-chop", "lamb-chop", "deli-meat", "sausage", "organ-meat", "bacon", "chicken-drumstick", "chicken-breast", "duck-goose"],
  fish: ["fish-fillet", "fish-steak", "fish-small", "shrimp", "crab-lobster", "shellfish", "sushi"],
  grains: ["oats", "cereal", "grain-bowl", "rice-bowl", "pasta-long", "pasta-short", "noodle-bowl", "dumpling"],
  breads: ["bread-loaf", "bread-roll", "flatbread", "pancake", "croissant", "cracker", "cookie", "donut"],
  dairy: ["milk-glass", "plant-milk", "yogurt-cup", "cream-pot", "butter", "cheese-hard", "cheese-soft", "cheese-fresh", "cheese-slice", "egg"],
  fruit: ["apple-pear", "banana", "citrus-orange", "citrus-lemon", "berries-blue", "berries-red", "grape", "stone-fruit", "melon", "pineapple", "tropical", "kiwi", "avocado", "coconut", "dried-fruit", "fruit-mixed"],
  veg: ["leafy-green", "broccoli", "tomato", "cucumber-celery", "carrot", "potato", "onion", "pepper", "eggplant", "squash", "corn", "mushroom", "asparagus", "green-pod", "beet-root", "veg-mixed"],
  legumes: ["beans", "lentil", "chickpea", "tofu", "green-pod", "mixed-nuts", "almond", "peanut", "seeds"],
  drinks: ["juice", "water", "coffee", "tea", "soda", "beer", "wine", "smoothie", "milk-glass"],
  sweets: ["chocolate", "cookie", "candy", "pudding", "cake", "donut", "pie", "ice-cream", "honey-syrup"],
  meals: ["meal-plate", "soup", "pizza", "sandwich", "burger", "taco", "salad", "stew-curry", "fries", "noodle-bowl"],
  pantry: ["oil", "sauce", "herb-spice", "honey-syrup", "butter", "nut-butter", "chips", "popcorn", "granola-bar", "baby-food", "formula"],
};

const tile = (id, size, theme) => {
  const radius = size >= 100 ? 26 : size === 62 ? 20 : size === 46 ? 14 : Math.round(size * 0.3);
  const body = have.has(id) ? `<img src="${dataUri(id)}" alt="">` : `<b class="miss">?</b>`;
  return `<span class="tile ${theme}" style="width:${size}px;height:${size}px;border-radius:${radius}px">${body}</span>`;
};
const cell = (id, sizes) => `<div class="cell"><div class="row">${sizes.map((s) => tile(id, s, "light") + tile(id, s, "dark")).join("")}</div><div class="lab">${id}</div></div>`;

async function shoot(html, png, width = 1100) {
  const dir = mkdtempSync(join(tmpdir(), "food-sheet-"));
  const p = join(dir, "sheet.html");
  writeFileSync(p, `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 24px; background: #fff; font-family: -apple-system, "SF Pro Text", Inter, system-ui, sans-serif; color: #111; }
    h1 { font-size: 20px; margin: 0 0 4px; font-weight: 600; } h2 { font-size: 15px; margin: 22px 0 8px; font-weight: 600; }
    .sub { margin: 0 0 14px; font-size: 12px; color: #555; }
    .grid { display: grid; grid-template-columns: repeat(var(--cols, 5), max-content); gap: 12px 20px; }
    .row { display: flex; gap: 6px; align-items: flex-end; padding: 8px; border-radius: 12px; border: 1px solid #e6e6e6; }
    .lab { font-size: 11px; color: #555; margin-top: 3px; }
    .tile { display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .tile img { width: 68%; height: 68%; display: block; } .light { background: #F0F0F0; } .dark { background: #1A1A1A; }
    .miss { color: #c00; font-size: 14px; }
    .pals { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px 24px; } .pal { font-size: 11px; color: #555; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; } .pal b { width: 100%; color: #111; font-size: 12px; } .sw { width: 18px; height: 18px; border-radius: 5px; border: 1px solid #ddd; display: inline-block; } .pal i { font-style: normal; margin-right: 8px; }
  </style>${html}`);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(p).href);
  await page.screenshot({ path: png, fullPage: true });
  await browser.close();
  console.log(`wrote ${png}`);
}

const list = (a) => (CLUSTERS[a] ?? a.split(",").filter(Boolean));

if (mode === "zoom") {
  await shoot(`<div class="grid" style="--cols:5">${list(arg).map((id) => cell(id, [120])).join("")}</div>`, out, 1400);
} else if (mode === "squint") {
  const ids = list(arg);
  await shoot(`<h1>${CLUSTERS[arg] ? arg : "icons"}: 20 pt and 46 pt, light and dark</h1><p class="sub">Each one should be nameable at 20 pt, and no two should read alike.</p><div class="grid" style="--cols:6">${ids.map((id) => cell(id, [20, 46])).join("")}</div>`, out, 1300);
} else if (mode === "squint-all") {
  mkdirSync(out, { recursive: true });
  for (const name of Object.keys(CLUSTERS)) {
    const ids = CLUSTERS[name];
    await shoot(`<h1>${name}: 20 pt and 46 pt, light and dark</h1><p class="sub">Each one should be nameable at 20 pt, and no two should read alike.</p><div class="grid" style="--cols:6">${ids.map((id) => cell(id, [20, 46])).join("")}</div>`, join(out, `squint-20pt-${name}.png`), 1300);
  }
} else {
  const groups = [...new Set(table.map((t) => t.group))];
  const body = groups.map((g) => `<h2>${g}</h2><div class="grid">${table.filter((t) => t.group === g).map((t) => cell(t.id, [46, 62])).join("")}</div>`).join("");
  const swatches = Object.entries(PALETTE).map(([hue, tones]) => `<div class="pal"><b>${hue}</b>${Object.entries(tones).map(([n, h]) => `<span class="sw" title="${n}" style="background:${h}"></span><i>${n} ${h}</i>`).join("")}</div>`).join("");
  const palette = `<h2>Shared palette: ${HEXES.length} colours, one set per hue</h2><div class="pals">${swatches}</div>`;
  await shoot(`<h1>Mike food icons: all ${table.length}</h1><p class="sub">Tiles: light #F0F0F0 and dark #1A1A1A. Row tile 46 pt, favourites tile 62 pt. Art at 68% of the tile. A red ? means not drawn yet.</p>${body}${palette}`, out, 1500);
}
