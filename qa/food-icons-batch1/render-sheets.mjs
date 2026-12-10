// Renders the batch 1 contact sheets with the repo's Playwright chromium.
//
// Usage:
//   node qa/food-icons-batch1/render-sheets.mjs sheet  <outPng>   46 and 62 pt tiles, light and dark (the review sheet)
//   node qa/food-icons-batch1/render-sheets.mjs zoom   <outPng>   120 pt tiles, for drawing checks
//   node qa/food-icons-batch1/render-sheets.mjs small  <outPng>   20 pt squint test, light and dark
//   node qa/food-icons-batch1/render-sheets.mjs meats  <outPng>   steak, pork, lamb and deli side by side at 20 pt and 46 pt

import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FOODS = join(ROOT, "src/assets/v7/foods");
const mode = process.argv[2] ?? "sheet";
const out = process.argv[3] ?? join(tmpdir(), `food-icons-${mode}.png`);

export const BATCH1 = [
  "beef-steak", "chicken-drumstick", "lamb-chop", "beans", "pork-chop", "cereal", "grain-bowl", "soup", "sauce", "deli-meat",
  "leafy-green", "chocolate", "juice", "fish-fillet", "potato", "cookie", "oil", "bread-loaf", "meal-plate", "organ-meat",
  "candy", "beef-ground", "sausage", "fish-steak", "bread-roll", "pudding", "cracker", "green-pod", "pizza", "mixed-nuts",
];
const ANCHORS = ["oats", "egg", "citrus-orange", "banana", "berries-blue", "yogurt-cup", "avocado"];

const files = readdirSync(FOODS).filter((n) => n.endsWith(".svg"));
const fileFor = (id) => {
  const hit = files.find((n) => n.replace(/^food-(?:grains|pasta|sushi|seafood|poultry|red-meat|eggs|dairy|cheese|fruit|vegetables|legumes|nuts|snacks|sweets|drinks|baby|meals|condiments)-/, "") === `${id}.svg`);
  if (!hit) throw new Error(`no svg for ${id}`);
  return hit;
};
const dataUri = (id) => `data:image/svg+xml;base64,${readFileSync(join(FOODS, fileFor(id))).toString("base64")}`;

const tile = (id, size, theme) => {
  const radius = size === 62 ? 20 : size === 46 ? 14 : Math.round(size * 0.3);
  return `<span class="tile ${theme}" style="width:${size}px;height:${size}px;border-radius:${radius}px"><img src="${dataUri(id)}" alt=""></span>`;
};

const ids = mode === "sheet" || mode === "zoom" || mode === "small" ? [...BATCH1, ...(process.env.ANCHORS === "1" ? ANCHORS : [])] : BATCH1;

let body = "";
if (mode === "sheet") {
  body = `<h1>Mike food icons: batch 1 (${BATCH1.length} icons)</h1><p class="sub">Tiles: light #F0F0F0 and dark #1A1A1A. Row tile 46 pt, favourites tile 62 pt. Art is drawn at 68% of the tile.</p>
  <div class="grid">${ids.map((id) => `<div class="cell"><div class="row">${tile(id, 46, "light")}${tile(id, 46, "dark")}${tile(id, 62, "light")}${tile(id, 62, "dark")}</div><div class="lab">${id}</div></div>`).join("")}</div>
  <h2>New hues added in batch 1 (base, light, mid detail tone)</h2>
  <div class="hues">${[
    ["Meat red", "#C94A3F", "#FFF3DC", "#B8402E"], ["Pale pink (deli)", "#F2B0A8", "#FFF3DC", "#B8402E"], ["Cooked pork beige-pink", "#E4B4A2", "#FFF3DC", "#B8402E"], ["Maroon", "#8A3A44", "#C5707C", ""],
    ["Bean red", "#8E2F2A", "#F2C7BE", ""], ["Silver skin", "#AEB6BE", "#F6EEDC", "#8C7A62"], ["Potato grey-brown", "#A08B72", "#B9A78F", "#6E5A44"],
    ["Chocolate", "#7A4A2E", "#C08A5E", ""], ["Foil gold", "#F2C94C", "", "#B9922A"], ["Bread crust", "#A9692F", "#F7E5B8", "#C98A4B"],
    ["Roast gold", "#D2813A", "#F2B766", ""], ["Tomato", "#D8402F", "#F2B84B", ""], ["Candy pink", "#E8487A", "#FF8FB0", ""],
    ["Caramel", "#E8A93A", "", "#A9561E"], ["Glass slate", "#E8F0F4", "", "#5E6F7A"], ["Pizza cheese", "#F5B02E", "", "#C93A32"],
    ["White fish", "#F6EEDC", "#C4AE86", "#8C7A62"], ["Stone edge", "#F4F1EC", "#E4DFD6", "#8C7A62"],
  ].map(([n, a, b, c]) => `<div class="hue"><span class="sw" style="background:${a}"></span>${b ? `<span class="sw" style="background:${b}"></span>` : ""}${c ? `<span class="sw" style="background:${c}"></span>` : ""}<em>${n}</em></div>`).join("")}</div>
  <h2>Style anchors (the existing v7 art)</h2>
  <div class="grid">${ANCHORS.map((id) => `<div class="cell"><div class="row">${tile(id, 46, "light")}${tile(id, 46, "dark")}${tile(id, 62, "light")}${tile(id, 62, "dark")}</div><div class="lab">${id}</div></div>`).join("")}</div>`;
} else if (mode === "meats") {
  const MEATS = ["beef-steak", "pork-chop", "lamb-chop", "deli-meat"];
  body = `<h1>Red meats: 20 pt and 46 pt, light and dark</h1><p class="sub">Each one should be nameable at 20 pt.</p>
  <div class="grid m">${MEATS.map((id) => `<div class="cell"><div class="row">${tile(id, 20, "light")}${tile(id, 20, "dark")}${tile(id, 46, "light")}${tile(id, 46, "dark")}</div><div class="lab">${id}</div></div>`).join("")}</div>`;
} else if (mode === "zoom") {
  body = `<div class="grid z">${ids.map((id) => `<div class="cell"><div class="row">${tile(id, 120, "light")}${tile(id, 120, "dark")}</div><div class="lab">${id}</div></div>`).join("")}</div>`;
} else {
  body = `<h1>Squint test at 20 pt</h1><div class="grid s">${[...BATCH1, ...ANCHORS].map((id) => `<div class="cell"><div class="row">${tile(id, 20, "light")}${tile(id, 20, "dark")}</div><div class="lab">${id}</div></div>`).join("")}</div>`;
}

const html = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; padding: 24px; background: #fff; font-family: -apple-system, "SF Pro Text", Inter, system-ui, sans-serif; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; font-weight: 600; } h2 { font-size: 15px; margin: 22px 0 8px; font-weight: 600; }
  .sub { margin: 0 0 14px; font-size: 12px; color: #555; }
  .grid { display: grid; grid-template-columns: repeat(5, max-content); gap: 14px 22px; }
  .grid.z { grid-template-columns: repeat(5, max-content); } .grid.s { grid-template-columns: repeat(8, max-content); } .grid.m { grid-template-columns: repeat(4, max-content); }
  .row { display: flex; gap: 8px; align-items: flex-end; padding: 8px; border-radius: 12px; background: #fff; border: 1px solid #e6e6e6; }
  .lab { font-size: 11px; color: #555; margin-top: 4px; }
  .tile { display: inline-flex; align-items: center; justify-content: center; flex: none; }
  .tile img { width: 68%; height: 68%; display: block; }
  .hues { display: grid; grid-template-columns: repeat(6, max-content); gap: 8px 18px; } .hue { display: flex; align-items: center; gap: 4px; font-size: 11px; color: #555; } .hue em { font-style: normal; margin-left: 4px; } .sw { width: 18px; height: 18px; border-radius: 5px; border: 1px solid #ddd; display: inline-block; }
  .light { background: #F0F0F0; } .dark { background: #1A1A1A; }
</style>${body}`;

const dir = mkdtempSync(join(tmpdir(), "food-sheet-"));
const htmlPath = join(dir, "sheet.html");
writeFileSync(htmlPath, html);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: mode === "small" ? 900 : 1000, height: 800 }, deviceScaleFactor: 2 });
await page.goto(pathToFileURL(htmlPath).href);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
console.log(`wrote ${out}`);
