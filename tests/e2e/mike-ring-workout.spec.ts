import { expect, test, type Locator, type Page } from "@playwright/test";
import { openMike, openTab } from "./trainTrendsSeed";

/* The workout screen under Ring: the rest pill without its under-bar, and which numbers are highlighted before they are typed over.
 * Preview only (src/styles/canvas/ring-workout.css); without it the shipped screen stays as it is. */

async function openLogger(page: Page, dark = false, canvas = "ring") {
  await page.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, canvas);
  await openMike(page, { reduced: true, dark, lifts: [{ exerciseId: "barbell-bench-press", sets: 4 }] });
  await openTab(page, "Train");
  await page.getByRole("button", { name: "Resume workout", exact: true }).click();
  await expect(cell(page, "weight", 1)).toBeVisible();
}
const cell = (page: Page, kind: "weight" | "reps", n: number) => page.getByRole("textbox", { name: `Barbell bench press ${kind} ${n}`, exact: true });
const log = (page: Page, n: number) => page.getByRole("button", { name: `Complete set ${n}`, exact: true }).click();
const key = (page: Page, name: string) => page.getByTestId(`keypad-key-${name}`).click();
/** Whether the number stands on Train's green, and how it reads there. */
const look = (field: Locator) => field.evaluate(e => {
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const rgb = (c: string) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data]; };
  const light = (c: number[]) => { const [r, g, b] = c.map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) as [number, number, number]; return .2126 * r + .7152 * g + .0722 * b; };
  const probe = document.createElement("i");
  probe.style.cssText = "color: var(--tr-green); transition: none";
  e.closest(".tr")!.append(probe);
  const s = getComputedStyle(e), green = rgb(getComputedStyle(probe).color);
  probe.remove();
  const drawn = /gradient\((rgba?\([^)]*\)|color\([^)]*\)|#\w+)/.exec(s.backgroundImage)?.[1], back = rgb(drawn ?? s.backgroundColor), ink = rgb(s.color), [a, b] = [light(back), light(ink)].sort((x, y) => y - x) as [number, number];
  return { highlighted: back[3] === 255 && back.slice(0, 3).join() === green.slice(0, 3).join(), contrast: (a + .05) / (b + .05), caret: s.caretColor, placeholder: Number(getComputedStyle(e, "::placeholder").opacity) };
});

const marked = (field: Locator, on: boolean) => expect.poll(async () => (await look(field)).highlighted).toBe(on);

for (const dark of [false, true]) test(`going back to a logged set highlights its number, ${dark ? "dark" : "light"}`, async ({ page }) => {
  await openLogger(page, dark);
  await log(page, 1);
  for (const [kind, typed] of [["weight", "9"], ["reps", "6"]] as const) {
    const field = cell(page, kind, 1), before = await field.inputValue();
    expect(before).not.toBe("");
    await marked(field, false);
    await field.click();
    await marked(field, true);
    const now = await look(field);
    await expect.poll(async () => (await look(field)).contrast).toBeGreaterThan(4.5);
    // The caret would say the opposite: that typing goes on from there.
    expect(now.caret).toBe("rgba(0, 0, 0, 0)");
    await key(page, typed);
    await expect(field).toHaveValue(typed);
    await marked(field, false);
    await page.getByTestId("keypad-done").click();
    await expect(field.locator("xpath=ancestor::*[@data-done][1]")).toHaveAttribute("data-done", "true");
  }
});

test("a set that is not logged keeps its gray number", async ({ page }) => {
  await openLogger(page);
  await log(page, 1);
  for (const kind of ["weight", "reps"] as const) {
    const field = cell(page, kind, 2), gray = await field.getAttribute("placeholder");
    expect(gray).toMatch(/\d/);
    await field.click();
    await expect(field).toHaveValue("");
    await expect(field).toHaveAttribute("placeholder", gray!);
    await marked(field, false);
    const now = await look(field);
    expect(now.placeholder).toBe(1);
  }
  await key(page, "7");
  await expect(cell(page, "reps", 2)).toHaveValue("7");
});

test("a number typed before logging is a number: tapped again it is highlighted, a second tap adds to it", async ({ page }) => {
  await openLogger(page);
  const field = cell(page, "weight", 1);
  await field.click();
  await key(page, "8");
  await marked(field, false);
  await page.getByTestId("keypad-next").click();
  await field.click();
  await marked(field, true);
  await field.click();
  await marked(field, false);
  await field.press("End");
  await key(page, "5");
  await expect(field).toHaveValue("85");
});

test("the bar's own weight and the rest length do the same", async ({ page }) => {
  await openLogger(page);
  await page.getByTestId("load-helper").getByRole("button").first().click();
  await page.getByRole("radio", { name: "Another bar" }).click();
  const bar = page.locator(".tr-load-field input").first();
  await bar.click();
  await marked(bar, false);
  await key(page, "1"); await key(page, "5");
  await page.getByTestId("keypad-done").click();
  await bar.click();
  await marked(bar, true);
  await key(page, "2");
  await expect(bar).toHaveValue("2");
  await page.getByTestId("keypad-done").click();
  await page.locator(".tr-rest-chip").first().click();
  const length = page.locator(".tr-rest-input");
  await length.click();
  expect(await length.evaluate((e: HTMLInputElement) => e.selectionStart === 0 && e.selectionEnd === e.value.length)).toBe(true);
});

for (const dark of [false, true]) test(`the rest pill counts down without a bar under the number, ${dark ? "dark" : "light"}`, async ({ page }) => {
  await openLogger(page, dark);
  await log(page, 1);
  const pill = page.locator(".tr-set[data-done=true] .tr-rest-chip"), fill = pill.locator("i");
  const read = () => fill.evaluate(i => { const chip = i.parentElement!.getBoundingClientRect(), r = i.getBoundingClientRect(); return { part: r.width / chip.width, tall: r.height / chip.height, behind: getComputedStyle(i).zIndex, top: Math.abs(r.top - chip.top) }; });
  const start = await read();
  expect(start.tall).toBeCloseTo(1, 1);
  expect(start.top).toBeLessThan(1);
  expect(start.behind).toBe("-1");
  expect(start.part).toBeGreaterThan(.9);
  await page.clock.runFor(45_000);
  await expect.poll(async () => (await read()).part).toBeLessThan(.55);
  await expect(pill).toContainText(/0:4\d/);
  // Both halves carry the time.
  const contrast = await pill.evaluate(chip => { const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, light = (c: string) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) as [number, number, number]; return .2126 * r + .7152 * g + .0722 * b; };
    const ink = light(getComputedStyle(chip).color); return [chip, chip.querySelector("i")!].map(e => { const [a, b] = [light(getComputedStyle(e).backgroundColor), ink].sort((x, y) => y - x) as [number, number]; return (a + .05) / (b + .05); }); });
  for (const c of contrast) expect(c).toBeGreaterThan(4.5);
});

test("without the preview the workout screen is the shipped one", async ({ page }) => {
  await openLogger(page, false, "off");
  await log(page, 1);
  await expect(page.locator(".tr-rest-chip i")).toHaveCSS("height", "3px");
  await cell(page, "weight", 1).click();
  await marked(cell(page, "weight", 1), false);
  await cell(page, "reps", 1).click();
  await marked(cell(page, "reps", 1), false);
  await cell(page, "weight", 2).click();
  await expect.poll(async () => (await look(cell(page, "weight", 2))).placeholder).toBeCloseTo(.4, 1);
});
