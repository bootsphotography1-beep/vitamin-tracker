// node qa/mascot-v1/measure.mjs <light|dark> [scrollY]  -> qa/mascot-v1/measure-<scheme>[-scrolled].json (keep-outs, cards, platforms on the live Today)
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const scheme = process.argv[2] || "dark";
const scrollY = Number(process.argv[3] || 0);
const br = await webkit.launch();
const ctx = await br.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: scheme });
const page = await ctx.newPage();
await seed(page, { buddy: "cap" });
await page.goto(process.env.BASE || "http://127.0.0.1:5173/"); await page.waitForTimeout(2500);
const hide = page.getByRole("button", { name: "Hide Get started" }); if (await hide.count()) { await hide.first().click(); await page.waitForTimeout(600); }
const keep = page.getByText("Keep on this iPhone only"); if (await keep.count()) { await keep.first().click(); await page.waitForTimeout(500); }
if (scrollY) { await page.evaluate((y) => document.querySelector(".scroll-viewport").scrollTo(0, y), scrollY); await page.waitForTimeout(500); }
await page.addScriptTag({ content: readFileSync(process.env.MK_BUNDLE || "/private/tmp/claude-501/mk/mk.js", "utf8") });
const out = await page.evaluate(() => {
  const root = document.querySelector(".scroll-viewport");
  const vw = 402, vh = 874;
  const all = MK.collectKeepouts(document.body, vw, vh);
  const cards = MK.collectCards(root);
  const dock = document.querySelector(".ms-dock")?.getBoundingClientRect();
  const keepouts = all.filter((k) => !(dock && k.x >= dock.x - 1 && k.y >= dock.y - 1));
  const chrome = [...document.querySelectorAll(".ms-dock, .ms-add-button")].map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  const home = document.querySelector(".v7-today-head")?.firstElementChild?.getBoundingClientRect();
  const chromeTop = dock ? dock.y : null;
  const allKeep = [...keepouts, ...chrome, { x: vw - 96, y: vh - 96 - 34, w: 96, h: 96 }, { x: 0, y: 0, w: vw, h: 58 }];
  const platforms = MK.buildPlatforms({ viewport: { w: vw, h: vh }, insets: { top: 58, bottom: 34 }, keepouts: allKeep, cards, home: home ? { x: home.x, y: home.y, w: home.width, h: home.height } : null, chromeTop });
  return { keepouts: allKeep, cards, platforms, chrome, home: home ? [home.x, home.y, home.width, home.height] : null, meals: (() => { const e = [...document.querySelectorAll("h2")].find((h) => h.textContent.trim() === "Meals"); const b = e?.getBoundingClientRect(); return b ? [b.x, b.y, b.width, b.height] : null; })() };
});
const f = `qa/mascot-v1/measure-${scheme}${scrollY ? "-scrolled" : ""}.json`;
writeFileSync(f, JSON.stringify(out, null, 1));
await page.screenshot({ path: `qa/mascot-v1/measure-${scheme}${scrollY ? "-scrolled" : ""}.png` });
console.log(f, "keepouts", out.keepouts.length, "cards", out.cards.length, "platforms", out.platforms.length, "meals", out.meals);
console.log(out.platforms.map((p) => `${p.kind} ${p.id} y=${Math.round(p.y)} x=${Math.round(p.x1)}..${Math.round(p.x2)}`).join("\n"));
await br.close();
