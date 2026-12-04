import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* Cross-tab diary re-read (AppStateContext.tsx: the `storage` listener
 * dispatches `reloadDiary` with `external`; the reducer at ~1331 adopts what
 * another tab wrote, keeps the selected day, the tab and the drafts, and
 * never writes). This replaces the deleted mike-refresh.spec.ts pull-to-
 * refresh test, whose "re-reads the diary, keeps the day, writes nothing"
 * intent now runs through the storage event instead of a gesture. */

const VER = runDir("mike-diary-reload");
const PHONE = { width: 390, height: 844 };
const STORAGE_KEY = "bloom:v1";

/** A finished first-run record with the given diary rows, as bloom:v1 JSON. */
function blob(diary: Array<{ id: string; date: string; name: string; grams: number; meal: string }>) {
  return JSON.stringify({
    version: 1,
    diary: diary.map((row, index) => ({
      id: row.id,
      date: row.date,
      foodId: "usda-171477",
      grams: row.grams,
      name: row.name,
      meal: row.meal,
      addedAt: index + 1,
    })),
    customFoods: [],
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: null,
    },
  });
}

/** The local YYYY-MM-DD key of a week-strip label such as
 *  "Friday, November 27, 2026, no food logged". */
function dayKeyFromLabel(label: string): string {
  const datePart = label.replace(/, (no food logged|food logged)$/, "").split(", ").slice(1).join(", ");
  const date = new Date(datePart);
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

test("a diary written by another tab is adopted without moving the day or the tab, and nothing is written", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: PHONE });
  // Count every bloom:v1 write this page makes, from before the app boots.
  await context.addInitScript((key: string) => {
    const w = window as unknown as { __bloomWrites: number };
    w.__bloomWrites = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === key) w.__bloomWrites += 1;
      return setItem.call(this, name, value);
    };
  }, STORAGE_KEY);

  const a = await context.newPage();
  const b = await context.newPage();
  try {
    // Page A: a finished first run with an empty diary, on the Diary.
    await a.goto("/");
    await a.evaluate((json: string) => window.localStorage.setItem("bloom:v1", json), blob([]));
    await a.reload();
    await expect(a.getByTestId("fm-overlay")).toHaveCount(0);
    await expect(a.getByRole("button", { name: "Today", exact: true })).toHaveAttribute("aria-current", "page");

    // Page A selects a past day in the week strip, then moves to Mike.
    const weekDays = a.getByRole("group", { name: "Week" }).getByRole("button");
    const pastIndex = await weekDays.evaluateAll((buttons) => buttons.findIndex((button) => button.getAttribute("aria-pressed") === "false"));
    expect(pastIndex).toBeGreaterThanOrEqual(0);
    const pastDay = weekDays.nth(pastIndex);
    const selectedKey = dayKeyFromLabel((await pastDay.getAttribute("aria-label")) ?? "");
    await pastDay.click();
    await expect(weekDays.nth(pastIndex)).toHaveAttribute("aria-pressed", "true");
    await a.getByRole("button", { name: "Mike", exact: true }).click();
    await expect(a.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");

    // Page B writes bloom:v1: one new row on the day A has selected.
    const written = blob([{ id: "other-tab-1", date: selectedKey, name: "Chicken breast, roasted", grams: 85, meal: "lunch" }]);
    await a.evaluate(() => {
      (window as unknown as { __bloomWrites: number }).__bloomWrites = 0;
    });
    await b.goto("/");
    await b.evaluate(({ key, json }: { key: string; json: string }) => window.localStorage.setItem(key, json), { key: STORAGE_KEY, json: written });
    await b.close();

    // Give the storage event time to reach A. A is still on Mike: the tab
    // is kept, the day is kept (checked below), and nothing is written.
    await a.waitForTimeout(500);
    await expect(a.getByRole("button", { name: "Mike", exact: true })).toHaveAttribute("aria-current", "page");
    expect(await a.evaluate(() => (window as unknown as { __bloomWrites: number }).__bloomWrites)).toBe(0);
    expect(await a.evaluate((key: string) => window.localStorage.getItem(key), STORAGE_KEY)).toBe(written);
    await a.screenshot({ path: `${VER}/01-adopted-on-mike.png`, fullPage: true });

    // Back to the Diary: A shows the adopted row on the day it had selected.
    await a.getByRole("button", { name: "Today", exact: true }).click();
    await expect(a.getByRole("button", { name: "Today", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(weekDays.nth(pastIndex)).toHaveAttribute("aria-pressed", "true");
    await expect(a.getByRole("button", { name: /^Chicken breast, roasted, logged at/ })).toHaveCount(1);
    expect(await a.evaluate(() => (window as unknown as { __bloomWrites: number }).__bloomWrites)).toBe(0);
    await a.screenshot({ path: `${VER}/02-adopted-on-diary.png`, fullPage: true });
  } finally {
    await context.close();
  }
});
