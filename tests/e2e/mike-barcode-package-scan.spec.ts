import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Barcode not recognized → Add food → two package photos → an editable food tied to the barcode (Fin, 2026-12-20).
 * Light and dark at 320 and 390 px. The barcode databases, Supabase and Mike's LLM gateway are all mocked; nothing
 * leaves the machine. Chrome's fake camera stands in for the phone camera. Screenshots go to SHOTS_DIR when set.
 */

test.use({
  hasTouch: true,
  permissions: ["camera"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

const GATEWAY = "https://llm-gateway.test.invalid";
const TOKEN = "e2e.header.signature";
const BARCODE = "036000291452";

const LABEL_REPLY = {
  name: "Honey oat clusters",
  brand: "Sprouts Farmers Market",
  category: "Breakfast cereal",
  serving: { text: "1 cup (40 g)", amount: 1, unit: "cup", metricAmount: 40, metricUnit: "g", perHundred: false },
  servingsPerContainer: 9,
  perServing: { energy: 160, protein: 3, carbohydrates: 33, fiber: 3, sugar: 12, totalFat: 2, saturatedFat: 0, sodium: 140, iron: 3.6, vitaminD: 2, calcium: 20, potassium: 95 },
  convertedFromDv: [],
  confidence: 0.92,
  warnings: [],
  barcode: BARCODE,
  model: "gemini-3.5-flash-lite",
  escalated: false,
  latencyMs: 900,
};

const UNREADABLE = { error: { code: "unreadable", message: "Couldn’t read that label. Try again in better light, or type it in." } };

interface Seen { labelScan: Array<Record<string, unknown>> }

async function seed(page: Page, width: number, height: number): Promise<Seen> {
  const seen: Seen = { labelScan: [] };
  await page.setViewportSize({ width, height });
  // The phone camera stays off until the package camera opens (the barcode is typed in, like the manual path).
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) return;
    const original = media.getUserMedia.bind(media);
    media.getUserMedia = (constraints?: MediaStreamConstraints) =>
      (window as unknown as { __mikeCamera?: boolean }).__mikeCamera
        ? original(constraints)
        : Promise.reject(new DOMException("Denied", "NotAllowedError"));
  });
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  // Supabase (fake origin): the mobile barcode function knows nothing, sync answers empty, auth answers the user.
  await page.route("https://sync-test.invalid/**", (route: Route) => {
    const url = route.request().url();
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (/\/functions\/v1\/(?:usda|off)-barcode/.test(url)) return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ status: "not-found" }) });
    return route.fulfill({
      status: 200, headers: cors, contentType: "application/json",
      body: /\/auth\/v1\/user/.test(url) ? JSON.stringify({ id: "e2e-user", email: "person@example.invalid" }) : "[]",
    });
  });
  // Open Food Facts doesn't know the product either.
  await page.route(/openfoodfacts\.org/, route => route.fulfill({ status: 404, headers: cors, contentType: "application/json", body: JSON.stringify({ status: 0, status_verbose: "product not found" }) }));
  // Exercise a retake on a barcode miss. Direct custom food scans succeed on the first read.
  await page.route(GATEWAY + "/**", async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (!request.url().endsWith("/label-scan")) return route.fulfill({ status: 404, headers: cors, body: "{}" });
    const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
    seen.labelScan.push(body);
    await new Promise(r => setTimeout(r, 900));
    return body.barcode && seen.labelScan.length === 1
      ? route.fulfill({ status: 422, headers: cors, contentType: "application/json", body: JSON.stringify(UNREADABLE) })
      : route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(LABEL_REPLY) });
  });
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12));
  await page.goto("/");
  await page.evaluate(token => {
    localStorage.clear();
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({ accessToken: token, refreshToken: "refresh", expiresAt: Date.now() + 8 * 3_600_000, user: { id: "e2e-user", email: "person@example.invalid" } }));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, TOKEN);
  await page.reload();
  // The gateway reads meal photos only in the app for now; these specs cover its label reader behind the switch.
  await page.evaluate(async () => {
    const modulePath = "/src/lib/mikeFeatures.ts";
    (await import(modulePath)).setGatewayTextEnabled(true);
  });
  return seen;
}

async function checkLayout(page: Page, label: string) {
  await page.waitForTimeout(500);
  // Scroll areas and clipped boxes only: the front-of-package photo hangs over the frame corner on purpose.
  const overflow = await page.locator("html, .cf-screen, .cf-scan, .package-scan, .package-scan .tr-scroll, .package-stage, .package-controls, .package-heading, .package-review, .mc-detail-scroll, .package-macros, .package-section, .package-row, .package-actions, .review-footer, .plate-frame-still, .mike-undo-toast")
    .evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
  expect(overflow, `${label}: nothing overflows sideways`).toEqual([]);
  const offscreen = await page.locator(".package-scan button:visible, .mike-undo-toast button:visible").evaluateAll(nodes =>
    nodes.filter(node => { const r = node.getBoundingClientRect(); return r.left < -1 || r.right > window.innerWidth + 1; }).map(n => n.getAttribute("aria-label") || n.textContent));
  expect(offscreen, `${label}: every button is on screen`).toEqual([]);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${label}.png` });
}

async function scanByNumber(page: Page) {
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  await page.getByTestId("log-menu-search").click();
  await page.getByTestId("search-action-scan").click();
  await page.getByRole("dialog", { name: "Scan", exact: true }).getByRole("button", { name: "Type barcode" }).click();
  await page.getByRole("textbox", { name: "Barcode number" }).fill(BARCODE);
  await page.getByRole("button", { name: "Look up barcode" }).click();
}

for (const source of ["camera", "library"] as const) {
  test(`Custom food → ${source} → edit scanned fields before saving without a barcode`, async ({ page }) => {
    const camera = source === "camera";
    await page.emulateMedia({ colorScheme: camera ? "dark" : "light", reducedMotion: camera ? "no-preference" : "reduce" });
    const seen = await seed(page, camera ? 390 : 320, camera ? 844 : 568);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
    await page.getByTestId("log-menu-search").click();
    await page.getByTestId("search-action-food").click();
    const scan = page.getByRole("button", { name: "Take a picture", exact: true });
    await expect(scan).toBeInViewport({ ratio: 1 });
    await checkLayout(page, camera ? "custom-food-390-dark" : "custom-food-320-light");
    const optOut = page.getByTestId("custom-food-share-opt-out");
    const canOptOut = await optOut.isVisible();
    if (canOptOut) await optOut.click();
    if (camera) {
      await expect(scan).toHaveCSS("transition-timing-function", "cubic-bezier(0.65, 0, 0.35, 1), cubic-bezier(0.65, 0, 0.35, 1)");
      await page.evaluate(() => { (window as unknown as { __mikeCamera?: boolean }).__mikeCamera = true; });
    } else {
      await page.locator("#custom-name").fill("Unfinished");
      await scan.click();
      await page.getByTestId("package-camera").getByRole("button", { name: "Back" }).click();
      await expect(page.locator("#custom-name")).toHaveValue("Unfinished");
      await scan.click();
      await page.getByTestId("package-camera").getByRole("button", { name: "Type it in" }).click();
      await expect(page.locator("#custom-name")).toHaveValue("Unfinished");
    }
    const start = camera ? scan : page.getByRole("button", { name: "Choose photo", exact: true });
    await start.click();
    for (const title of ["Take picture of nutrition label", "Now take a picture of the front of the package"]) {
      await expect(page.getByTestId("package-camera-title")).toHaveText(title);
      expect(seen.labelScan).toHaveLength(0);
      if (camera) await page.getByTestId("package-shutter").click();
      else {
        const chooser = page.waitForEvent("filechooser");
        await page.getByTestId("package-camera").getByRole("button", { name: "Choose photo" }).click();
        await (await chooser).setFiles("public/mike-icon.png");
      }
    }
    await expect(page.locator("#custom-name")).toHaveValue(LABEL_REPLY.name);
    await expect(start).toBeFocused();
    expect(seen.labelScan).toHaveLength(1);
    expect(seen.labelScan[0]).not.toHaveProperty("barcode");
    expect(seen.labelScan[0]).toMatchObject({ label: { data: expect.stringMatching(/^data:image\//) }, front: { data: expect.stringMatching(/^data:image\//) } });
    await expect(page.getByTestId("custom-food-gtin")).toHaveCount(0);
    await expect(page.getByTestId("package-review")).toHaveCount(0);
    await expect(page.getByTestId("custom-food-total-kcal")).toHaveText("160");
    if (canOptOut) await expect(optOut).toHaveAttribute("aria-checked", "true");
    await checkLayout(page, camera ? "custom-food-filled-390-dark" : "custom-food-filled-320-light");
    expect(await page.locator("#custom-brand").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.getByTestId("custom-group-vitamins").getByRole("button").click();
    await page.getByTestId("custom-group-minerals").getByRole("button").click();
    for (const [field, value] of Object.entries({
      brand: LABEL_REPLY.brand, category: LABEL_REPLY.category, serving: "40", energy: "160", protein: "3",
      carbohydrates: "33", totalFat: "2", saturatedFat: "0", sodium: "140", vitaminD: "2", iron: "3.6",
    })) {
      await expect(page.locator(`#custom-${field}`)).toHaveValue(value);
      await expect(page.locator(`#custom-${field}`)).toBeEditable();
    }
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).customFoods);
    expect(await saved()).toHaveLength(0);
    await page.locator("#custom-name").fill("Oat clusters");
    await page.locator("#custom-protein").fill("4");
    await page.locator("#custom-iron").fill("5");
    await page.getByTestId("custom-food-save").click();
    // Saving a new food goes back to the search.
    await expect(page.getByTestId("search-chips")).toBeVisible();
    expect(await saved()).toMatchObject([{ name: "Oat clusters", sourceLabelPhotoScanned: true, perServing: { protein: 4, iron: 5 } }]);
    expect((await saved())[0]).not.toHaveProperty("gtinUpc");
  });
}

for (const [width, height, dark] of [[320, 568, false], [320, 568, true], [390, 844, false], [390, 844, true]] as const) {
  const mode = dark ? "dark" : "light";
  test(`barcode not recognized → package photos → saved food at ${width} ${mode}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
    const seen = await seed(page, width, height);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });

    // 1. The miss stays in the scanner and offers the nutrition label.
    await scanByNumber(page);
    const scanner = page.getByRole("dialog", { name: "Scan", exact: true });
    await expect(scanner.getByRole("heading", { name: "Barcode not recognized" })).toBeVisible();
    await expect(scanner.getByRole("button", { name: "Type it in" })).toBeVisible();
    await checkLayout(page, `01-miss-${width}-${mode}`);

    // 2. Scan nutrition label opens the package camera.
    await page.evaluate(() => { (window as unknown as { __mikeCamera?: boolean }).__mikeCamera = true; });
    await scanner.getByRole("button", { name: "Scan nutrition label" }).click();
    const camera = page.getByTestId("package-camera");
    await expect(camera).toBeVisible();
    await expect(page.getByTestId("package-camera-title")).toHaveText("Scan nutrition label");
    await expect(camera.getByRole("button", { name: "Type it in" })).toBeVisible();
    await expect(camera.locator(".package-stage")).toHaveAttribute("data-live", "live", { timeout: 10_000 });
    await expect(camera.locator(".package-stage")).toHaveAttribute("data-shape", "label");
    await checkLayout(page, `02-camera-label-${width}-${mode}`);

    // 3. The shutter takes the label; the instruction moves on to the front of the package.
    await page.getByTestId("package-shutter").click();
    await expect(page.getByTestId("package-camera-title")).toHaveText("Package front");
    await expect(camera.locator(".package-stage")).toHaveAttribute("data-shape", "package");
    await expect(camera.locator(".package-thumb")).toBeVisible();
    await expect(camera.getByRole("button", { name: "Type it in" })).toBeVisible();
    await checkLayout(page, `03-camera-front-${width}-${mode}`);

    // 4. Reading: both photos go to the gateway with the barcode.
    await page.getByTestId("package-shutter").click();
    const reading = page.getByTestId("package-scan-reading");
    await expect(reading.getByRole("heading", { name: "Reading label" })).toBeVisible();
    await expect(reading.getByRole("button", { name: "Type it in" })).toBeVisible();
    await checkLayout(page, `04-reading-${width}-${mode}`);

    // 5. An unreadable label says so, with Retake label and Type it in.
    await expect(reading.getByRole("heading", { name: "Label not read" })).toBeVisible();
    await expect(reading.getByRole("alert")).toContainText("Nutrition Facts");
    await checkLayout(page, `05-not-read-${width}-${mode}`);
    expect(seen.labelScan[0]).toMatchObject({ barcode: BARCODE });
    expect(String((seen.labelScan[0].label as { data: string }).data)).toMatch(/^data:image\//);
    expect(String((seen.labelScan[0].front as { data: string }).data)).toMatch(/^data:image\//);

    // 6. Retaking reads it into an editable food.
    await reading.getByRole("button", { name: "Retake label" }).click();
    await expect(camera.locator(".package-stage")).toHaveAttribute("data-shape", "label");
    expect(seen.labelScan).toHaveLength(1);
    await page.getByTestId("package-shutter").click();
    await expect(camera).toContainText("Google Gemini");
    await page.getByTestId("package-shutter").click();
    await expect(page.getByTestId("ai-consent-sheet")).toHaveCount(0);
    const review = page.getByTestId("package-review");
    await expect(review).toBeVisible({ timeout: 10_000 });
    await expect(review.getByRole("button", { name: /^Edit name, Honey oat clusters/ })).toBeVisible();
    await expect(review).toContainText("Sprouts Farmers Market · Breakfast cereal");
    await expect(review.getByRole("textbox", { name: "Calories per serving" })).toHaveValue("160");
    await expect(review.getByRole("textbox", { name: "Protein per serving (g)" })).toHaveValue("3");
    await expect(review.locator("#package-serving")).toHaveValue("40");
    await expect(review.getByTestId("package-barcode")).toBeVisible();
    await checkLayout(page, `06-review-${width}-${mode}`);
    const image = await review.locator(".local-preview").boundingBox();
    const title = await review.locator(".review-title").boundingBox();
    expect(title!.y).toBeGreaterThanOrEqual(image!.y + image!.height);
    const brand = review.getByRole("textbox", { name: "Brand" });
    await expect(brand).toHaveValue("Sprouts Farmers Market");
    expect(await brand.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    await brand.fill("Sprouts Farmers Market Organic & Natural Foods Cooperative");
    expect(await brand.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    await brand.fill("Sprouts Farmers Market");
    const category = review.locator("#package-category");
    await category.click();
    const picker = page.getByRole("dialog", { name: "Category", exact: true });
    await expect(picker).toBeVisible();
    await checkLayout(page, `06-picker-${width}-${mode}`);
    expect((await picker.boundingBox())!.width).toBe(width);
    await expect(picker).toHaveCSS("animation-timing-function", "cubic-bezier(0.65, 0, 0.35, 1)");
    await expect(picker).toHaveCSS("animation-name", "package-picker-in");
    expect(await picker.locator(".package-options button").evaluateAll(nodes =>
      nodes.every(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))).toBe(true);
    await picker.getByRole("button", { name: "Condiments and sauces" }).click();
    await expect(picker).not.toBeVisible();
    await expect(category).toHaveText("Condiments and sauces");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await category.click();
    await expect(picker.getByRole("button", { name: "Condiments and sauces" })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(picker).not.toBeVisible();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await review.locator(".mc-detail-scroll").evaluate(node => node.scrollTo({ top: node.scrollHeight }));
    await checkLayout(page, `07-review-details-${width}-${mode}`);

    // A corrected value is kept.
    await review.getByRole("textbox", { name: "Protein per serving (g)" }).fill("4");

    // 7. Save opens the new food on its portion page.
    await page.getByTestId("package-save").click();
    const add = page.getByRole("button", { name: "Add to Breakfast", exact: true });
    await expect(add).toBeVisible();
    await expect(page.getByText("Honey oat clusters").first()).toBeVisible();
    await checkLayout(page, `08-saved-portion-${width}-${mode}`);
    await add.click();
    await expect(page.getByText(/^Added Honey oat clusters/).first()).toBeAttached();
    await page.getByRole("dialog", { name: "Add food", exact: true }).getByRole("button", { name: "Close", exact: true }).click();

    // 8. The next scan of the same barcode matches the saved food straight away.
    await page.evaluate(() => { (window as unknown as { __mikeCamera?: boolean }).__mikeCamera = false; });
    await scanByNumber(page);
    const match = page.getByRole("region", { name: "Review scan" });
    await expect(match.getByRole("heading", { name: "Barcode match" })).toBeVisible();
    await expect(match.getByRole("button", { name: "Honey oat clusters", exact: true })).toBeVisible();
    expect(seen.labelScan).toHaveLength(2);
  });
}

test("Type it in from the package camera opens Custom food with the barcode filled in", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seed(page, 390, 844);
  await scanByNumber(page);
  await page.evaluate(() => { (window as unknown as { __mikeCamera?: boolean }).__mikeCamera = true; });
  await page.getByRole("button", { name: "Scan nutrition label" }).click();
  await expect(page.getByTestId("package-camera")).toBeVisible();
  await page.getByTestId("package-camera").getByRole("button", { name: "Type it in" }).click();
  await expect(page.getByTestId("package-camera")).toHaveCount(0);
  await expect(page.getByTestId("custom-food-gtin")).toHaveText(BARCODE);
});
