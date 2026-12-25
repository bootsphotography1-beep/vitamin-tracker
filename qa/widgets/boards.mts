/** Turns render.mts results into the boards Fin looks at. npx vite-node qa/widgets/boards.mts <render folder> <out folder> [<render folder of the old widgets>] */
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import type { Drawing } from "./render.mts";

const [from, out, old] = process.argv.slice(2) as [string, string, string?];
mkdirSync(out, { recursive: true });
const read = (folder: string): Drawing[] => JSON.parse(readFileSync(`${folder}/results.json`, "utf8"));
const now = read(from), before = old ? read(old) : [];
const face = [400, 500, 600, 700].map(w => `@font-face{font-family:Inter;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource/inter/files/inter-latin-${w}-normal.woff2`).toString("base64")})}`).join("");
let n = 0;
const draw = (d: Drawing) => { const id = `b${n++}_`; return `<svg width="${d.width}" height="${d.height}" viewBox="0 0 ${d.width} ${d.height}">${d.svg.replace(/(id="|url\(#|href="#)/g, `$1${id}`)}</svg>`; };
const sizes: Record<string, string> = { systemSmall: "Small", systemMedium: "Medium", systemLarge: "Large" };
type Look = Drawing["look"];
const page = (look: Look, title: string, about: string, body: string, width: number) => `<!doctype html><meta charset=utf-8><style>${face}
*{box-sizing:border-box;margin:0}body{width:${width}px;padding:40px;font:500 15px/20px Inter;color:${look === "light" ? "#15181b" : "#fff"};background:${{ light: "#D9DFE6", dark: "#15191F", tinted: "#2C3A4B" }[look]}}
h1{font-size:32px;line-height:40px;letter-spacing:-.02em}h2{font-size:26px;line-height:32px;margin:36px 0 16px;letter-spacing:-.02em}h3{font-size:17px;line-height:24px;font-weight:700}p,small{color:${look === "light" ? "#4c545c" : "#b7bec6"}}small{font-size:13px;display:block;margin-top:8px}
.tag{display:inline-block;margin:8px 0 0;padding:4px 12px;border-radius:12px;font-weight:600;font-size:13px;background:${look === "light" ? "#15181b" : "#fff"};color:${look === "light" ? "#fff" : "#15181b"}}
.row{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}.w{margin-bottom:32px}.w p{margin-bottom:12px}svg{display:block;border-radius:24px;${look === "tinted" ? "" : "box-shadow:0 6px 20px rgba(0,0,0,.12)"}}.t{font-feature-settings:"tnum"}</style>
<h1>${title}</h1><p>${about}</p><span class=tag>SAMPLE DATA</span>${body}`;
const sample = "Drawn from the real widget code on a PC, in Inter. An iPhone uses its own font, so letters will look slightly different.";
const kinds = [...new Map(now.sort((a, b) => a.order - b.order).map(d => [d.kind, d])).values()];
const group = (d: Drawing) => d.name.split(":")[0]!;
const cell = (d: Drawing, note = "") => `<div style="width:${d.width}px">${draw(d)}<small>${note}</small></div>`;
const browser = await chromium.launch({ channel: "chrome" });
const shots: [string, string, number][] = [];
for (const look of ["light", "dark", "tinted"] as Look[]) {
  const pick = (kind: string, state: string, choice?: string) => now.filter(d => d.kind === kind && d.look === look && d.state === state && (choice == null || d.choice === choice));
  const mode = look === "tinted" ? "tinted Home Screen" : look;
  shots.push([`gallery_${look}`, page(look, "Mike's widgets, as grouped in the gallery", `${sample} Apple has no nutrition or training category, so the name says it and the order keeps each group together.`,
    ["Nutrition", "Training"].map(g => `<h2>${g}</h2><div class=row>` + kinds.filter(k => group(k) === g).map(k => `<div class=w><h3>${k.name}</h3><p>${k.about}</p><div class=row>${pick(k.kind, look === "tinted" ? "usual" : "gallery", k.kind === "MikeToday" ? "both" : undefined).map(d => cell(d, sizes[d.family])).join("")}</div></div>`).join("") + "</div>").join(""), 1960), 1960]);
  if (look === "tinted") continue;
  for (const g of ["Nutrition", "Training"]) for (const size of ["systemSmall", "systemMedium", "systemLarge"]) {
    const states: [string, string][] = g === "Nutrition" ? [["first", "Before Mike's first opening"], ["morning", "Nothing logged yet"], ["usual", "During the day"], ["met", "Goal met"], ["past", "Past the goal"], ["nogoal", "No goal set"]] : [["first", "Before Mike's first opening"], ["morning", "No workouts this week"], ["usual", "Three workouts"], ["met", "A workout is running"], ["past", "Five workouts, in pounds"], ["nogoal", "One workout"]];
    const rows = kinds.filter(k => group(k) === g).flatMap(k => [...new Set(now.filter(d => d.kind === k.kind && d.family === size).map(d => d.choice))].map(choice => ({ k, choice })));
    if (!rows.length) continue;
    const width = size === "systemSmall" ? 80 + 6 * 158 + 5 * 24 : 80 + 3 * 338 + 2 * 24;
    shots.push([`states_${g.toLowerCase()}-${sizes[size]!.toLowerCase()}_${look}`, page(look, `${g}, ${sizes[size]!.toLowerCase()}, ${mode}`, sample,
      rows.map(({ k, choice }) => `<h2>${k.name}${choice ? `, showing ${{ both: "both (default)", macro: "macronutrients", micro: "micronutrients" }[choice]}` : ""}</h2><div class=row>${states.flatMap(([s, note]) => pick(k.kind, s, choice).filter(d => d.family === size).map(d => cell(d, note))).join("")}</div>`).join(""), width), width]);
  }
  if (before.length) shots.push([`before-after_${look}`, page(look, "Before and after", sample, ["MikeToday", "MikeWater"].map(kind => `<h2>${kind === "MikeToday" ? "Today" : "Water"}</h2>` + [["Before", before], ["After", now]].map(([label, all]) => `<h3>${label as string}</h3><div class=row style="margin:12px 0 24px">${(all as Drawing[]).filter(d => d.kind === kind && d.look === look && d.state === "usual" && ["", "both"].includes(d.choice)).map(d => cell(d, sizes[d.family])).join("")}</div>`).join("")).join(""), 1000), 1000]);
}
await Promise.all(shots.map(async ([name, html, width]) => { const p = await browser.newPage({ viewport: { width, height: 600 }, deviceScaleFactor: 2 }); await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: `${out}/${name}.png`, fullPage: true }); await p.close(); }));
await browser.close();
console.log(shots.map(([name]) => name).join("\n"));
