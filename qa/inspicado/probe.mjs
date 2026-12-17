// node qa/inspicado/probe.mjs — dumps layout boxes of the phone search sheet for spec checks.
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
const BASE = process.env.BASE || "http://127.0.0.1:5175/";
const browser = await webkit.launch();
const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror", e.message));
page.on("console", (m) => m.type() === "error" && console.log("console", m.text().slice(0, 200)));
await seed(page, { hour: 9, minute: 41 });
await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"grants":[]}' }));
await page.goto(BASE);
await page.waitForTimeout(1500);
await page.getByTestId("ms-add-button").click();
  await page.waitForTimeout(700);
  if (!(await page.locator("#food-search").count())) { await page.getByTestId("ql-search-door").click(); }
  await page.waitForSelector("#food-search");
await page.waitForTimeout(800);
await page.locator("#food-search").fill("greek yogurt");
await page.waitForTimeout(2500);
const out = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; };
  const chain = []; let el = q(".ins-search-head");
  while (el && el !== document.body) { const cs = getComputedStyle(el); chain.push(`${el.tagName}.${[...el.classList].join(".")} pad=${cs.paddingLeft}/${cs.paddingRight} mar=${cs.marginLeft} x=${r(el)}`); el = el.parentElement; }
  return { value: q("#food-search")?.value, active: document.activeElement?.id, chain, head: r(q(".ins-search-head")), field: r(q(".search-field")), resultsHead: r(q(".search-results-head")), kids: [...q(".tab-panel").children].map(e => `${e.className} ${r(e)} mt=${getComputedStyle(e).marginTop}`), panelGap: getComputedStyle(q(".tab-panel")).rowGap + " " + getComputedStyle(q(".tab-panel")).display, names: [...document.querySelectorAll(".ins-result-name")].map(e=>e.textContent), label: q('[data-testid="search-basis-label"]')?.textContent,
    macros: [...document.querySelectorAll(".ins-result")[0].querySelectorAll(".ins-macro, .ins-macro-val, .ins-macro-word, .ins-result-name, .ins-result-kcal, .ins-result-sub")].map(e => `${e.className} ${getComputedStyle(e).fontSize} w=${r(e)} disp=${getComputedStyle(e).display}`) };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
