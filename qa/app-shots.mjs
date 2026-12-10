// node qa/app-shots.mjs <scenario> [widths] ; writes qa/v7-screenshots/<scenario>-<w>-<scheme>.png
import { webkit } from "playwright";
import { seed } from "./seed.mjs";
const [scenario, widthsArg = "375,430"] = process.argv.slice(2);
const BASE = process.env.BASE || "http://127.0.0.1:5173/";
const widths = widthsArg.split(",").map(Number);
const heights = { 375: 667, 393: 852, 430: 932 };
const scenarios = {
  async today(page) { await page.waitForTimeout(800); },
  async log(page) {
    await page.getByTestId("ms-add-button").click();
    await page.waitForSelector('[data-testid="v7-log-food"]');
    await page.waitForTimeout(900);
  },
  async portion(page) {
    await page.getByTestId("ms-add-button").click();
    await page.waitForSelector('[data-testid="v7-log-food"]');
    await page.waitForTimeout(600);
    await page.locator(".v7-food-main").first().click();
    await page.waitForSelector(".v7-amount");
    await page.waitForTimeout(700);
  },
  async dropdown(page) {
    await scenarios.portion(page);
    await page.locator(".v7-unit-pill").click();
    await page.waitForTimeout(900);
  },
};
scenarios.connect = async (page) => {
  await page.getByTestId("header-profile-avatar").click();
  await page.waitForTimeout(700);
  await page.getByTestId("open-connected-agents").click();
  await page.waitForSelector('[data-testid="connected-agents-screen"]');
  await page.waitForTimeout(3000);
};
scenarios.connectEmpty = async (page) => {
  await page.unroute("**/api/grants");
  await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [] }) }));
  await scenarios.connect(page);
};
scenarios.logAgentNone = async (page) => {
  await page.unroute("**/api/grants");
  await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [] }) }));
  await scenarios.log(page);
  await page.waitForTimeout(500);
};
scenarios.logAgentDismissed = async (page) => {
  await scenarios.log(page);
  await page.getByTestId("ql-agent-dismiss").click();
  await page.waitForTimeout(500);
};
scenarios.existingUser = async (page) => { await page.waitForSelector(".v7-intro", { timeout: 8000 }); await page.waitForTimeout(600); };
scenarios.search = async (page) => {
  await scenarios.log(page);
  await page.getByTestId("ql-search-door").click();
  await page.waitForSelector("#food-search");
  await page.fill("#food-search", "yogurt");
  await page.waitForTimeout(1500);
};
scenarios.logPopover = async (page) => { await scenarios.log(page); await page.getByTestId("ql-context-pill").click(); await page.waitForTimeout(700); };
scenarios.logEmpty = async (page) => { await scenarios.log(page); };
// Dynamic Type stand-in: the whole page scaled 1.35x (about the first accessibility size) so every row has to cope with ~28% less width.
scenarios.logLarge = async (page) => {
  await scenarios.log(page);
  await page.evaluate(() => { document.documentElement.setAttribute("data-mike-large-text", ""); document.documentElement.style.zoom = "1.35"; });
  await page.waitForTimeout(900);
};
scenarios.dropdownLarge = async (page) => {
  await scenarios.portion(page);
  await page.evaluate(() => { document.documentElement.setAttribute("data-mike-large-text", ""); document.documentElement.style.zoom = "1.35"; });
  await page.waitForTimeout(500);
  await page.locator(".v7-unit-pill").click();
  await page.waitForTimeout(900);
};
scenarios.buddyPicker = async (page) => {
  await page.getByTestId("header-profile-avatar").click();
  await page.waitForTimeout(700);
  await page.getByTestId("open-buddy-picker").click();
  await page.waitForTimeout(1500);
};
scenarios.intro = async (page) => {
  if (!(await page.locator(".v7-intro").count())) await page.getByRole("button", { name: /get started/i }).first().click();
  await page.waitForSelector(".v7-intro");
  await page.waitForTimeout(800);
};
scenarios.introPicked = async (page) => {
  await scenarios.intro(page);
  await page.getByRole("radio", { name: /Cap/ }).click();
  await page.waitForTimeout(700);
};
scenarios.glp1 = async (page) => {
  await scenarios.introPicked(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForTimeout(700);
};
scenarios.glp1Yes = async (page) => {
  await scenarios.glp1(page);
  await page.getByRole("radio", { name: /Yes/ }).click();
  await page.waitForTimeout(900);
};
const browser = await webkit.launch();
for (const w of widths) for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: heights[w] ?? 800 }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route(/posthog/, (r) => r.abort());
  await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [{ id: "g1", client_name: "Dots", created_at: "2026-12-08T10:00:00Z", last_used_at: "2026-12-10T08:05:00Z", scopes: ["diary:read", "diary:write"] }] }) }));
  await seed(page, { buddy: scenario === "existingUser" ? null : "cap", intro: !["intro","introPicked","glp1","glp1Yes"].includes(scenario), withDiary: scenario !== "logEmpty", withFavs: scenario !== "logEmpty" });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (scenario !== "existingUser" && (await hide.count())) { await hide.click(); await page.waitForTimeout(500); }
  await scenarios[scenario](page);
  await page.screenshot({ path: `qa/v7-screenshots/${scenario}-${w}-${scheme}.png` });
  await ctx.close();
}
await browser.close();
