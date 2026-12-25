/** Puts the captures (capture.mts) side by side: Now, A, B and C, one labeled board per screen and theme.
 *  node qa/canvas/boards.mts <dir> [outDir=dir] [variants=now,a,b,c] [screens=...] [themes=dark,light] [prefix=board_] */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const [dir = "test-results/canvas", outArg, variantArg = "now,a,b,c", screenArg = "today,today-more,trends,trends-more,train,train-more,today-used,trends-used,train-used", themeArg = "dark,light", prefix = "board_"] = process.argv.slice(2);
const out = resolve(outArg ?? dir);
mkdirSync(out, { recursive: true });
const NAMES: Record<string, [string, string]> = { now: ["Now", "What ships today"], a: ["A", "Ledger"], b: ["B", "Instrument"], c: ["C", "Timeline"], d: ["D", "Headline"], e: ["E", "Mosaic"], f: ["F", "Dot Board"], g: ["G", "Plain"], h: ["H", "Numbers"], j: ["J", "Next"], k: ["K", "Week"] };
const SCREENS: Record<string, string> = { today: "Today", "today-more": "Today, scrolled", trends: "Trends", "trends-more": "Trends, scrolled", train: "Train", "train-more": "Train, scrolled",
  "today-used": "Today, in use", "trends-used": "Trends, in use", "train-used": "Train, in use" };

const browser = await chromium.launch({ channel: "chrome" });
await Promise.all(screenArg.split(",").flatMap(screen => themeArg.split(",").map(async theme => {
  const shots = variantArg.split(",").map(v => ({ v, file: resolve(join(dir, `${v}_${screen}_${theme}.png`)) })).filter(s => existsSync(s.file));
  if (!shots.length) return;
  const dark = theme === "dark", file = join(out, `.board-${screen}-${theme}.html`);
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; width: max-content; padding: 44px 48px 52px; background: ${dark ? "#1b1b1c" : "#d9dadc"}; color: ${dark ? "#fff" : "#111"}; font-family: Inter, "Segoe UI", sans-serif; }
    h1 { margin: 0 0 30px; font-size: 30px; font-weight: 600; letter-spacing: -.03em } h1 span { opacity: .6; font-weight: 500 }
    main { display: flex; gap: 36px } h2 { margin: 0 0 14px 4px; font-size: 24px; font-weight: 700; letter-spacing: -.02em } h2 span { font-weight: 500; opacity: .65 }
    img { display: block; width: 390px; height: 844px; border-radius: 44px; box-shadow: 0 0 0 7px ${dark ? "#000" : "#fff"}, 0 0 0 8px ${dark ? "#3a3a3c" : "#c3c5c8"} }
  </style><h1>${SCREENS[screen] ?? screen} <span>${dark ? "Dark" : "Light"}</span></h1><main>${shots.map(s => `<section><h2>${NAMES[s.v][0]} <span>${NAMES[s.v][1]}</span></h2><img src="${pathToFileURL(s.file)}"></section>`).join("")}</main>`);
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(file).href);
  await page.locator("body").screenshot({ path: join(out, `${prefix}${screen}_${theme}.png`) });
  await page.close();
  rmSync(file);
})));
await browser.close();
