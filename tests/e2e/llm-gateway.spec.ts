import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

/**
 * Mike's LLM gateway surfaces at phone sizes, light and dark: the photo note,
 * the hidden-ingredient portion card, cloud type-to-log and Coach chat. The
 * gateway, Supabase and the native photo plugin are all mocked; nothing leaves
 * the machine. Needs VITE_LLM_GATEWAY_URL=https://llm-gateway.test.invalid
 * (set in playwright.config.ts).
 */

test.use({ hasTouch: true });

const GATEWAY = "https://llm-gateway.test.invalid";
const TOKEN = "e2e.header.signature";

const usda = (fdcId: number, description: string, kcal: number, protein: number, carbs: number, fat: number) => ({
  source: "usda", id: "usda-" + fdcId, fdcId, description, dataType: "SR Legacy",
  per100g: { kcal, protein_g: protein, carbs_g: carbs, fat_g: fat },
});

const PHOTO_REPLY = {
  items: [
    { name: "Grilled chicken breast", preparation: "grilled", estimated_grams: 140, portion_hint: "palm-sized", confidence: 0.86,
      usda_query: "chicken breast roasted", food: usda(990001, "Chicken, broilers or fryers, breast, meat only, cooked, roasted", 165, 31, 0, 3.6), macros: null },
    { name: "White rice", preparation: "steamed", estimated_grams: 180, portion_hint: "1 cup", confidence: 0.55,
      usda_query: "rice white cooked", food: usda(990002, "Rice, white, long-grain, regular, cooked", 130, 2.7, 28, 0.3), macros: null },
    { name: "Salmon nigiri", preparation: "raw", count: 2, estimated_grams: 90, portion_hint: "2 pieces", confidence: 0.9,
      usda_query: "sushi topped with salmon", food: usda(990006, "Sushi, topped with salmon", 107, 6, 15, 2.5), macros: null },
  ],
  captionItems: [
    { key: "olive-oil", label: "Olive oil", grams: 13.5, portion: "1 tbsp", usdaQuery: "oil olive salad or cooking",
      food: usda(990003, "Oil, olive, salad or cooking", 884, 0, 0, 100), macros: null },
  ],
  hidden: [
    { key: "butter", label: "Butter", grams: 14, portion: "1 tbsp", usdaQuery: "butter salted", reason: "Butter on the rice?",
      food: usda(990004, "Butter, salted", 717, 0.9, 0.1, 81), macros: null },
    { key: "teriyaki-sauce", label: "Teriyaki sauce", grams: 30, portion: "2 tbsp", usdaQuery: "sauce teriyaki", reason: "Any sauce?",
      food: usda(990005, "Sauce, teriyaki, ready-to-serve", 89, 5.9, 15.6, 0), macros: null },
  ],
  totals: { kcal: 581, protein_g: 48, carbs_g: 50, fat_g: 19 }, model: "gemini-2.5-flash-lite", escalated: false, latencyMs: 1200, attempts: 1,
};

const TYPE_REPLY = {
  foods: [{ kind: "food", name: "Zzqxwv protein bar", quantity: 1, unit: "bar", estimated_grams: 60, usda_query: "protein bar", packaged: true,
    food: { source: "openfoodfacts", id: "off-0850000000017", barcode: "0850000000017", description: "Zzqxwv protein bar", per100g: { kcal: 367, protein_g: 33, carbs_g: 38, fat_g: 12 } } }],
  exercises: [], model: "gemini-2.5-flash-lite",
};

const sse = (events: unknown[]) => events.map(e => "data: " + JSON.stringify(e) + "\n\n").join("");

const COACH_REPLY = sse([
  { type: "tool", name: "get_recent_workouts" },
  { type: "delta", text: "Start with a light set of squats. " },
  { type: "delta", text: "Keep your feet planted and your knees tracking over your toes. How did your last set feel?" },
  { type: "done", model: "gemini-2.5-flash-lite" },
]);

interface Seen { photo: Record<string, unknown>[]; type: Record<string, unknown>[]; coach: Record<string, unknown>[]; auth: string[] }

async function seed(page: Page, width: number, height: number, path = "/", photoReply = PHOTO_REPLY, premium = true, photoConsent = true): Promise<Seen> {
  const seen: Seen = { photo: [], type: [], coach: [], auth: [] };
  await page.setViewportSize({ width, height });
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  // Supabase (fake origin): sync answers empty, auth answers the signed-in user.
  await page.route("https://sync-test.invalid/**", route => route.fulfill({
    status: 200, contentType: "application/json",
    // Paid paths are a founding member (mike_pro access); `premium = false` is a free account.
    body: /\/auth\/v1\/user/.test(route.request().url()) ? JSON.stringify({
      id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "person@example.invalid",
      user_metadata: premium ? { founding_premium_claimed_at: "2026-12-01T10:00:00.000Z" } : {},
    }) : premium && route.request().url().includes("/rest/v1/user_entitlements")
      ? JSON.stringify([{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }])
      : "[]",
  }));
  await page.route(GATEWAY + "/**", async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    const cors = { "access-control-allow-origin": "*" };
    seen.auth.push(request.headers().authorization ?? "");
    const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
    await new Promise(r => setTimeout(r, 250));
    if (request.url().endsWith("/photo-log")) { seen.photo.push(body); return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(photoReply) }); }
    if (request.url().endsWith("/type-log")) { seen.type.push(body); return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(TYPE_REPLY) }); }
    if (request.url().endsWith("/coach")) { seen.coach.push(body); return route.fulfill({ status: 200, headers: cors, contentType: "text/event-stream", body: COACH_REPLY }); }
    return route.fulfill({ status: 404, headers: cors, body: "{}" });
  });
  await page.addInitScript(({ token, premium, photoConsent }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: premium ? claimed : null }));
    if (premium) localStorage.setItem("mike:entitlements:v1", JSON.stringify({
      userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", fetchedAt: Date.now(),
      rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }],
    }));
    localStorage.setItem("mike:cloud-ai-consent:v1", "granted");
    if (photoConsent) localStorage.setItem("mike:meal-photo-consent:v1", "granted");
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({ accessToken: token, refreshToken: "refresh", expiresAt: Date.now() + 8 * 3_600_000, user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "person@example.invalid", ...(premium ? { foundingPremiumClaimedAt: claimed } : {}) } }));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, { token: TOKEN, premium, photoConsent });
  // Navigation waits get an explicit timeout: some tests set a tight default
  // (8 s) before seeding, but a cold Vite dev server can take longer to
  // transform the module graph on the first load. No assertion is relaxed.
  await page.goto(path, { timeout: 30000 });
  await expect(page.getByTestId("ms-add-button")).toBeVisible({ timeout: 15000 });
  return seen;
}

async function enableMealPhotos(page: Page) {
  await page.evaluate(async () => {
    const modulePath = "/src/lib/mikeFeatures.ts";
    (await import(modulePath)).setMealPhotosEnabled(true);
  });
}

/** Coach chat and the gateway's typed logs are off in the app for now; these specs cover the code behind the switches. */
async function enableHeldBack(page: Page) {
  await page.evaluate(async () => {
    const modulePath = "/src/lib/mikeFeatures.ts";
    const features = await import(modulePath);
    features.setCoachChatEnabled(true);
    features.setGatewayTextEnabled(true);
  });
}

async function checkLayout(page: Page, label: string) {
  await page.waitForTimeout(340);
  const overflow = await page.locator("html, .tab-head, .review-macros, .mc-detail-scroll, .meal-review, .review-line, .review-footer, .review-inline, .review-context, .mc-stats, .local-log, .local-log .tr-scroll, .local-item, .local-hidden, .local-chips, .local-note, .plate-frame, .plate-frame-controls, .coach-chat, .coach-log, .coach-bubble, .coach-proposal, .tr-message")
    .evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.className));
  expect(overflow).toEqual([]);
  // Nothing the person can tap sits outside the screen horizontally.
  const offscreen = await page.locator(".local-log button:visible, .coach-chat button:visible").evaluateAll(nodes =>
    nodes.filter(node => { const r = node.getBoundingClientRect(); return r.left < -1 || r.right > window.innerWidth + 1; }).map(n => n.textContent));
  expect(offscreen).toEqual([]);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + "/" + label + ".png" });
}

/** The element arrived with a CSS animation (no pop-in). */
async function expectAnimatedIn(locator: Locator) {
  const name = await locator.evaluate(node => getComputedStyle(node).animationName);
  expect(name, "entry animation").not.toBe("none");
}

/** Every interactive element in the scope eases its state changes. */
async function expectEased(scope: Locator) {
  const still = await scope.locator("button").evaluateAll(nodes =>
    nodes.filter(node => {
      const style = getComputedStyle(node);
      const durations = style.transitionDuration.split(",").map(v => parseFloat(v));
      return !durations.some(d => d > 0) && style.animationName === "none";
    }).map(node => (node.textContent ?? "").trim() || node.getAttribute("aria-label")));
  expect(still, "buttons without transitions").toEqual([]);
}

/** Decoded pixel size of an image data URL. */
async function imageSize(page: Page, dataUrl: string) {
  return page.evaluate(async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  }, dataUrl);
}

/** Average colour of the four 24 px corners, the middle of the left edge and the centre of an image data URL. */
async function samplePatches(page: Page, dataUrl: string) {
  return page.evaluate(async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    const g = canvas.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const at = (x: number, y: number) => {
      const d = g.getImageData(x, y, 24, 24).data;
      let r = 0, gr = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4;
      return [Math.round(r / n), Math.round(gr / n), Math.round(b / n)];
    };
    const w = canvas.width, h = canvas.height;
    return { corners: [at(0, 0), at(w - 24, 0), at(0, h - 24), at(w - 24, h - 24)], left: at(0, h / 2 - 12), centre: at(w / 2 - 12, h / 2 - 12) };
  }, dataUrl);
}

/** By default, a 1200 × 900 table with a red side dish and a blue drink just outside the frame. */
async function stubPlatePhoto(page: Page, framed = false, image?: string) {
  await page.evaluate(({ framed, image }) => {
    const draw = (w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) => {
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      paint(canvas.getContext("2d")!);
      return canvas.toDataURL("image/jpeg", 0.9);
    };
    const photo = image ?? draw(1200, 900, g => {
      g.fillStyle = "#c9b79c"; g.fillRect(0, 0, 1200, 900);
      g.fillStyle = "#d22b2b"; g.beginPath(); g.arc(-60, 450, 200, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#2b54d2"; g.beginPath(); g.arc(1260, 120, 160, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#ffffff"; g.beginPath(); g.arc(600, 450, 330, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#d9a45b"; g.beginPath(); g.ellipse(520, 420, 150, 100, 0.3, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#4f8a3c"; g.beginPath(); g.ellipse(680, 560, 120, 60, 0, 0, Math.PI * 2); g.fill();
    });
    const result = { status: "analyzed", source: framed ? "camera" : "library", model: "Apple Vision (on-device)", previewDataUrl: photo, uploadDataUrl: photo,
      labels: [{ identifier: "chicken", confidence: 0.8 }], subjectAreaRatio: 0.4, suggestedAnchorId: "palm", suggestedFineTunePercent: 0,
      segmentationMethod: "default_frame", ...(framed ? { framed: true } : {}) };
    const calls: unknown[] = [];
    Object.assign(window, { __photoCalls: calls, Capacitor: { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate: async (options: unknown) => { calls.push(options); return result; } } } } });
  }, { framed, image });
}

async function stubPhotoPlugin(page: Page) {
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200; canvas.height = 900;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#f4efe6"; g.fillRect(0, 0, 1200, 900);
    g.fillStyle = "#ffffff"; g.beginPath(); g.arc(600, 450, 380, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#d9a45b"; g.beginPath(); g.ellipse(470, 430, 170, 110, 0.3, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#faf7f0"; g.beginPath(); g.ellipse(760, 480, 160, 130, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#4f8a3c"; g.beginPath(); g.ellipse(620, 650, 120, 50, 0, 0, Math.PI * 2); g.fill();
    const preview = canvas.toDataURL("image/jpeg", 0.8);
    const result = { status: "analyzed", source: "library", model: "Apple Vision (on-device)", previewDataUrl: preview, uploadDataUrl: preview,
      labels: [{ identifier: "chicken", confidence: 0.8 }], subjectAreaRatio: 0.4, suggestedAnchorId: "palm", suggestedFineTunePercent: 0, segmentationMethod: "default_frame" };
    const calls: unknown[] = [];
    Object.assign(window, { __photoCalls: calls, Capacitor: { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate: async (options: unknown) => { calls.push(options); return result; } } } } });
  });
}

test("a dictated line joins the tab, follows the clock and preserves a chosen meal", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12, 30));
  const seen = await seed(page, 320, 568);
  await page.getByTestId("ms-add-button").click();
  await page.getByTestId("log-menu-quick-log").click();
  const field = page.getByRole("textbox", { name: "What you ate" });
  await field.fill("1 banana");
  const slot = page.getByTestId("local-log-when").locator("button");
  await expect(slot).toHaveText("Lunch");
  await slot.click();
  const sheet = page.getByTestId("local-log-when-sheet");
  await sheet.getByRole("radio", { name: "Dinner" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.evaluate(() => {
    let transcript: (data: {text: string; isFinal: boolean}) => void;
    const MikeSpeech = {
      availability: async () => ({ available: true, onDeviceSupported: true, speechStatus: "authorized", micStatus: "granted" }),
      addListener: (name: string, listener: typeof transcript) => { if (name === "transcript") transcript = listener; },
      startListening: async ({ requireOnDevice }: { requireOnDevice: boolean }) => {
        if (!requireOnDevice) throw new Error("Expected private dictation");
        transcript({ text: "50", isFinal: false });
        transcript({ text: "50 g oats", isFinal: true });
      },
      stopListening: async () => ({}), cancelListening: async () => ({}),
    };
    Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeSpeech } } });
  });
  await page.getByRole("button", { name: "Dictate" }).click();
  await expect(field).toHaveValue("1 banana\n50 g oats");
  await expect(page.locator(".tab-count")).toHaveText("2 foods");
  await expect(slot).toHaveText("Dinner");
  await field.fill("1 banana\n50 g oats\n1 zzqxwv");
  await expect(page.locator(".tab-done")).toHaveText("Check");
  expect(seen.type).toHaveLength(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toEqual([]);
  await field.fill("1 banana\n50 g oats");
  await page.locator(".tab-done").click();
  await expect(page.locator(".review-typed")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toMatchObject([{ meal: "dinner" }, { meal: "dinner" }]);
});

test("a free account gets no Quick Log and no paywall while upgrades are off sale", async ({ page }) => {
  const seen = await seed(page, 390, 844, "/", PHOTO_REPLY, false);
  await page.getByTestId("ms-add-button").click();
  await page.getByTestId("log-menu-quick-log").click();
  await expect(page.getByTestId("quick-unavailable")).toBeVisible();
  await expect(page.locator("dialog.mike-pro")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "What you ate" })).toHaveCount(0);
  expect(seen.photo).toHaveLength(0);
  expect(seen.type).toHaveLength(0);
  expect(seen.coach).toHaveLength(0);
});

for (const [width, height, dark] of [[320, 568, false], [320, 568, true], [390, 844, false], [390, 844, true]] as const) {
  const mode = dark ? "dark" : "light";

  test(`editable photo and live notepad at ${width} ${mode}`, async ({ page }) => {
    test.setTimeout(60000);
    await page.emulateMedia({ colorScheme: mode });
    const foods = [[173904, 50], [167762, 100], [1999630, 200], [173944, 60], [170562, 20]];
    const reply = { ...PHOTO_REPLY, hidden: [], captionItems: [], items: foods.map(([id, grams]) => ({
      ...PHOTO_REPLY.items[0], estimated_grams: grams, food: usda(id, "Catalog food", 0, 0, 0, 0),
    })) };
    // A yes saved before meal photos asks once more at the first photo.
    const seen = await seed(page, width, height, "/", reply, true, false);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await enableMealPhotos(page);
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    await page.evaluate(async () => {
      const img = new Image();
      img.src = "/recipe-images/cinnamon-berry-seed-oats.jpg";
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 768;
      canvas.getContext("2d")!.drawImage(img, 0, 0, 768, 768);
      const photo = canvas.toDataURL("image/jpeg");
      const captureAndEstimate = async () => ({ status: "analyzed", labels: [], framed: true,
        previewDataUrl: photo, uploadDataUrl: photo });
      Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } } });
    });
    await button("Take photo").click();
    await expect(page.getByTestId("ai-consent-sheet")).toBeVisible();
    expect(seen.photo).toHaveLength(0);
    await page.getByTestId("ai-consent-allow").click();
    await expect(page.locator(".photo-sheet")).toBeVisible();
    await expect(button("Check photo")).toHaveCount(0);
    await expect(page.locator(".photo-label")).toHaveCount(3);
    await button("Fix results").click();
    await page.getByRole("textbox", { name: /Note/ }).fill("Topped with toasted seeds");
    await button("Reanalyze").click();
    await expect.poll(() => seen.photo.length).toBe(2);
    expect(seen.photo[1].caption).toBe("Topped with toasted seeds");
    await button("Fix results").click();
    await expect(button("Retake")).toBeEnabled();
    await button("Retake").click();
    await expect.poll(() => seen.photo.length).toBe(3);
    expect(seen.photo[2].caption).toBeFalsy();
    await expect(page.locator(".photo-label")).toHaveCount(3);
    await button("Edit meal title").click();
    const title = page.getByRole("textbox", { name: "Meal title" });
    await title.fill("Cinnamon berry & toasted seed warm oats");
    await title.press("Enter");
    await page.getByTestId("local-log-when").locator("button").click();
    await page.getByRole("radio", { name: "Breakfast" }).click();
    await page.getByTestId("local-log-when-sheet").getByRole("button", { name: "Done" }).click();
    const cta = page.locator(".review-footer .mc-log-recipe");
    await expect(cta).toHaveText("Done");
    await expect(cta).toHaveAttribute("aria-description", "Log to Breakfast");
    await expect(page.locator(".mc-coverage")).toHaveText(/Nutrient coverage\s*\d+\/28/);
    await checkLayout(page, `${width}-${mode}-photo`);
    await page.locator(".review-coverage").click();
    await expect(page.locator(".review-nutrients dl")).toContainText("Molybdenum260%");
    await page.locator(".review-coverage").evaluate(el => el.scrollIntoView({ block: "start" }));
    await checkLayout(page, `${width}-${mode}-micros`);
    await page.locator(".review-coverage").click();
    const stats = page.locator(".photo-stats b");
    const original = await stats.allTextContents();
    const highlight = await page.locator(".photo-label").allTextContents();
    const coverage = await page.locator(".mc-coverage").textContent();
    await expect(page.locator(".meal-review")).not.toContainText("serving");
    await button("Decrease meal quantity").click();
    await expect(page.locator(".meal-quantity output")).toHaveText("½");
    const half = await stats.allTextContents();
    expect(half).not.toEqual(original);
    await button("Increase meal quantity").click();
    expect(await stats.allTextContents()).toEqual(original);
    await page.locator(".photo-label").nth(1).click();
    await expect(page.locator(".review-food").nth(1)).toBeFocused();
    for (const [i, grams] of foods.entries()) {
      await page.locator(".review-line input").nth(i).fill(String(grams[1] / 2));
    }
    await expect(page.locator(".review-line input").first()).toHaveValue("25");
    await button("Summary").click();
    expect(await stats.allTextContents()).toEqual(half);
    expect(await page.locator(".photo-label").allTextContents()).not.toEqual(highlight);
    expect(await page.locator(".mc-coverage").textContent()).not.toBe(coverage);
    await page.locator(".photo-stats button").first().click();
    await page.locator(".review-line button:last-child").first().click();
    await expect(page.locator(".local-item")).toHaveCount(4);
    await button("Undo").click();
    await expect(page.locator(".local-item")).toHaveCount(5);
    await page.locator(".review-add button").click();
    await page.getByRole("textbox", { name: "Find a food" }).fill("banana");
    await page.locator(".review-search > button").first().click();
    await expect(page.locator(".local-item")).toHaveCount(6);
    await page.locator(".review-food").first().click();
    await button("Replace food").click();
    await page.getByRole("textbox", { name: "Find a food" }).fill("almonds");
    await page.locator(".review-search > button").first().click();
    await expect(page.locator(".review-food").first()).toContainText(/almond/i);
    await checkLayout(page, `${width}-${mode}-ingredients`);
    await button("Save meal").click();
    await expect(button("Remove from saved meals")).toHaveAttribute("aria-pressed", "true");
    await cta.click();
    await expect(page.locator(".meal-review")).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
    expect(saved.diary).toHaveLength(6);
    expect(saved.diary[0].mealTitle).toBe("Cinnamon berry & toasted seed warm oats");
    expect(saved.customRecipes[0].name).toBe(saved.diary[0].mealTitle);
    await expect(button("Undo")).toHaveCount(0);
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    const field = page.getByRole("textbox", { name: "What you ate" });
    await expect(page.locator(".review-typed")).toHaveCount(0);
    await checkLayout(page, `${width}-${mode}-blank`);
    await field.fill("2 scrambled eggs");
    const count = page.locator(".tab-count");
    await expect(count).toHaveText("1 food");
    await count.click();
    await expect(page.locator(".review-food")).not.toContainText("frozen");
    await page.locator(".review-line input").fill("95");
    await count.click();
    await field.fill("2 scrambled eggs\n1 banana\n50 g oats");
    await expect(count).toHaveText("3 foods");
    await expect(page.locator(".review-typed .mc-detail-hero")).toHaveCount(0);
    await checkLayout(page, `${width}-${mode}-notepad`);
    await count.click();
    await expect(page.locator(".review-line input").first()).toHaveValue("95");
    await checkLayout(page, `${width}-${mode}-tab-expanded`);
    expect(seen.type).toHaveLength(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary.length)).toBe(6);
    await page.locator(".tab-done").click();
    await expect(page.locator(".review-typed")).toHaveCount(0);
    const diary = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary);
    expect(diary).toHaveLength(9);
    expect(diary).toContainEqual(expect.objectContaining({ foodId: "usda-172187", grams: 95 }));
  });

  test(`photo note, hidden-ingredient card and cloud type-to-log at ${width} ${mode}`, async ({ page }) => {
    test.setTimeout(60000);
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
    const seen = await seed(page, width, height);
    await enableHeldBack(page);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });

    await enableMealPhotos(page);
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    await expect(page.getByRole("textbox", { name: "What you ate" })).toBeVisible();
    await stubPhotoPlugin(page);
    await button("Library").click();
    await expect(page.getByRole("heading", { name: "Add a note" })).toBeVisible();
    // A larger copy than the 768 px upload, so the plate frame can be cut from it.
    expect(await page.evaluate(() => (window as unknown as { __photoCalls: unknown[] }).__photoCalls)).toEqual([{ source: "library", uploadMaxDimension: 1024 }]);
    await expect(page.locator(".plate-frame-box [data-corner]")).toHaveCount(4);
    const note = page.getByRole("textbox", { name: /Note/ });
    await expect(note).toBeVisible();
    await note.fill("Cooked in 1 tbsp olive oil");
    await expectEased(page.locator(".local-log"));
    await checkLayout(page, `${width}-${mode}-1-photo-note`);

    await button("Check photo").click();
    await expect(page.locator(".plate-frame [role=status]")).toHaveText("Checking photo…");
    await button("Fix results").click();
    await expect(page.locator(".local-item")).toHaveCount(4);
    expect(seen.photo).toHaveLength(1);
    expect(seen.photo[0].caption).toBe("Cooked in 1 tbsp olive oil");
    expect(String((seen.photo[0].image as { data: string }).data)).toMatch(/^data:image\/(webp|jpeg);base64,/);
    // Only the framed square is sent.
    expect(await imageSize(page, String((seen.photo[0].image as { data: string }).data))).toEqual({ width: 768, height: 768 });
    expect(seen.auth[0]).toBe("Bearer " + TOKEN);
    await expect(page.locator(".local-item").nth(1)).toContainText("Not sure about this one");
    await expect(page.locator(".local-item").nth(3)).toContainText("Olive oil");

    // How much of each: whole pieces for the nigiri, quarter portions for the rest.
    const nigiri = page.locator(".local-item").nth(2);
    await button("Edit Salmon nigiri").click();
    const pieces = nigiri.getByRole("group", { name: "How much Salmon nigiri" });
    await expect(pieces.locator("output")).toHaveText("2 pieces");
    await pieces.getByRole("button", { name: "One piece more" }).click();
    await expect(pieces.locator("output")).toHaveText("3 pieces");
    await expect(page.getByRole("textbox", { name: "Salmon nigiri grams" })).toHaveValue("135");
    await pieces.getByRole("button", { name: "One piece less" }).click();
    await pieces.getByRole("button", { name: "One piece less" }).click();
    await expect(pieces.locator("output")).toHaveText("1 piece");
    await expect(pieces.getByRole("button", { name: "One piece less" })).toBeDisabled();
    await pieces.getByRole("button", { name: "One piece more" }).click();
    await pieces.getByRole("button", { name: "One piece more" }).click();
    await expect(page.getByRole("textbox", { name: "Salmon nigiri grams" })).toHaveValue("135");
    await button("Edit White rice").click();
    const rice = page.getByRole("group", { name: "How much White rice" });
    await expect(rice.locator("output")).toHaveText("180 g");
    await rice.getByRole("button", { name: "Less", exact: true }).click();
    await expect(rice.locator("output")).toHaveText("135 g");
    await expect(page.getByRole("textbox", { name: "White rice grams" })).toHaveValue("135");
    await rice.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "White rice grams" })).toHaveValue("180");

    const card = page.locator(".local-hidden");
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Anything cooked in or added?" })).toBeVisible();
    expect(await page.locator(".local-log .mike-inline-reveal").first().evaluate(n => getComputedStyle(n).transitionProperty)).toContain("grid-template-rows");
    const butter = card.getByRole("button", { name: /Butter/ });
    await expect(butter).toHaveAttribute("aria-pressed", "false");
    await butter.click();
    await expect(butter).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".local-item")).toHaveCount(5);
    await expectAnimatedIn(page.locator(".local-item[data-origin=hidden]"));
    await expectAnimatedIn(page.locator(".local-item[data-origin=note]"));
    await expectEased(card);
    await button("Edit Grilled chicken breast").click();
    await page.getByRole("textbox", { name: "Grilled chicken breast grams" }).fill("180");
    await expect(page.getByRole("group", { name: "How much Grilled chicken breast" }).locator("output")).toHaveText("180 g");
    await checkLayout(page, `${width}-${mode}-2-portion-confirm`);
    await card.getByRole("button", { name: /Teriyaki/ }).click();
    await expect(page.locator(".local-item")).toHaveCount(6);
    await card.getByRole("button", { name: /Teriyaki/ }).click();
    await expect(page.locator(".local-item")).toHaveCount(5);

    await page.locator(".review-footer .mc-log-recipe").click();
    await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
    const saved = await page.evaluate(() => ({
      diary: JSON.parse(localStorage.getItem("bloom:v1")!).diary as Array<{ foodId: string; grams: number }>,
      history: JSON.parse(localStorage.getItem("mike:portion-history:v1") ?? "{}"),
    }));
    expect(saved.diary.map(e => [e.foodId, e.grams]).sort()).toEqual([
      ["usda-990001", 180], ["usda-990002", 180], ["usda-990003", 14], ["usda-990004", 14], ["usda-990006", 135],
    ].sort());
    expect(saved.history).toHaveProperty(["usda-990001", "grams"], 180);
    // No Undo toast after logging.
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);

    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    await page.getByRole("textbox", { name: "What you ate" }).fill("1 zzqxwv");
    await button("Review meal").click();
    await page.locator(".tab-count").click();
    await expect(page.locator(".local-item")).toHaveCount(1);
    await expect(page.locator(".local-item")).toContainText("Zzqxwv protein bar");
    expect(seen.type).toEqual([{ text: "1 zzqxwv" }]);
    await checkLayout(page, `${width}-${mode}-3-type-to-log`);
    await page.locator(".tab-done").click();
    await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    // A repeated line comes from the recent cache: no second request.
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-quick-log").click();
    await page.getByRole("textbox", { name: "What you ate" }).fill("1 zzqxwv");
    await expect(page.locator(".tab-count")).toHaveText("1 food");
    expect(seen.type).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test(`Coach gives lifting advice and routes food to Quick log at ${width} ${mode}`, async ({ page }) => {
    test.setTimeout(60000);
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
    const seen = await seed(page, width, height);
    await enableHeldBack(page);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    await page.getByTestId("nav-tab-recommendations").click();
    await page.getByRole("button", { name: /^Coach/ }).first().click();
    const chat = page.getByRole("dialog", { name: "Coach" });
    await expect(chat).toBeVisible();
    await expectAnimatedIn(chat);
    await expect(chat.locator(".coach-starters button")).toHaveCount(3);
    await expectEased(chat.locator(".coach-starters"));
    await checkLayout(page, `${width}-${mode}-4-coach-empty`);

    const field = chat.getByRole("textbox", { name: "Message Coach" });
    await field.fill("How should I warm up for squats?");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator(".coach-tools span")).toHaveText("Checked recent workouts");
    await expect(chat.locator(".coach-coach .coach-bubble")).toContainText("Start with a light set of squats.");
    expect(seen.coach).toHaveLength(1);
    expect(seen.coach[0].snapshot).toEqual({ workouts: [], profile: { units: expect.stringMatching(/kg|lb/) } });
    await checkLayout(page, `${width}-${mode}-coach`);
    await field.fill("Log 2 eggs for breakfast");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.getByRole("button", { name: "Open Quick log" })).toBeVisible();
    await expect(chat.locator(".coach-proposal, .meal-review")).toHaveCount(0);
    await expect(chat).not.toContainText("frozen");
    expect(seen.coach).toHaveLength(1);
    expect(seen.type).toHaveLength(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toEqual([]);
    await checkLayout(page, `${width}-${mode}-food-handoff`);
    await chat.getByRole("button", { name: "Open Quick log" }).click();
    await expect(page.getByRole("textbox", { name: "What you ate" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("a camera shot with no matches still opens an editable meal without cloud access", async ({ page }) => {
  const seen = await seed(page, 320, 568);
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), dialog =>
    dialog.getByRole("button", { name: "Close" }).click());
  await enableMealPhotos(page);
  await page.getByTestId("ms-add-button").click();
  await page.getByTestId("log-menu-quick-log").click();
  await page.evaluate(() => {
    localStorage.setItem("mike:cloud-ai-consent:v1", "declined");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 320;
    const previewDataUrl = canvas.toDataURL("image/jpeg");
    const captureAndEstimate = async () => ({ status: "analyzed", source: "camera", framed: true, labels: [], previewDataUrl });
    Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } } });
  });
  await page.getByRole("button", { name: "Take photo" }).click();
  const sheet = page.getByRole("region", { name: "Edit scanned meal" });
  await expect(sheet).toContainText("No food recognized");
  await expect(sheet.getByRole("button", { name: "Reanalyze" })).toHaveCount(0);
  await expect(sheet.locator(".mc-log-recipe")).toBeDisabled();
  await sheet.getByRole("button", { name: "Add food" }).click();
  await sheet.getByRole("textbox", { name: "Find a food" }).fill("banana");
  await sheet.locator(".review-search > button").first().click();
  await expect(sheet.locator(".mc-log-recipe")).toBeEnabled();
  expect(seen.photo).toHaveLength(0);
});

for (const [width, height] of [[320, 568], [390, 844]] as const) {
  for (const mode of ["light", "dark"] as const) {
    test(`plate frame crops a library photo to the square before upload at ${width} ${mode}`, async ({ page }) => {
      test.setTimeout(60000);
      page.setDefaultTimeout(8000);
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
      const seen = await seed(page, width, height);
      await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
        await dialog.getByRole("button", { name: "Close" }).click();
      });
      await enableMealPhotos(page);
      await page.getByTestId("ms-add-button").click();
      await page.getByTestId("log-menu-quick-log").click();
      await stubPlatePhoto(page);
      await page.getByRole("button", { name: "Library", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Add a note" })).toBeVisible();

      // Four crisp corner brackets on a centred square, the outside dimmed, a sentence-case hint.
      const stage = page.getByRole("group", { name: "Photo framing" });
      await expect(stage).toBeVisible();
      await expect(stage).toHaveAttribute("data-ready", "true");
      const corners = page.locator(".plate-frame-box [data-corner]");
      await expect(corners).toHaveCount(4);
      await expect(page.locator(".plate-frame-hint")).toHaveText("Frame your plate");
      await expectAnimatedIn(stage);
      await expectAnimatedIn(corners.first());
      await expect(corners.first()).toHaveCSS("stroke-linecap", "round");
      await expect(page.locator(".plate-frame-frost")).toHaveCSS("backdrop-filter", "blur(4px)");
      await expect(page.locator(".plate-frame-box")).toHaveCSS("box-shadow", mode === "dark" ? /rgba\(12, 10, 8, 0.48\)/ : /rgba\(23, 19, 15, 0.32\)/);
      const geometry = await page.evaluate(() => {
        const stageBox = document.querySelector(".plate-frame-stage")!.getBoundingClientRect();
        const box = document.querySelector(".plate-frame-box")!.getBoundingClientRect();
        return { stage: [stageBox.width, stageBox.height], box: [box.width, box.height], left: box.left - stageBox.left, top: box.top - stageBox.top };
      });
      // A square stage and a centred square frame at 88% of it (FRAME_FRACTION).
      expect(Math.abs(geometry.stage[0] - geometry.stage[1])).toBeLessThan(1);
      expect(Math.abs(geometry.box[0] - geometry.box[1])).toBeLessThan(1);
      expect(geometry.box[0] / geometry.stage[0]).toBeCloseTo(0.88, 2);
      expect(Math.abs(geometry.left - geometry.top)).toBeLessThan(1);
      await expectEased(page.locator(".plate-frame-controls"));
      expect(await page.getByRole("button", { name: "Zoom out" }).isEnabled()).toBe(true);
      await checkLayout(page, `${width}-${mode}-0-plate-frame`);

      // Default framing: the side dish and the drink at the edges stay out of the upload.
      await page.getByRole("button", { name: "Check photo", exact: true }).click();
      await expect(page.locator(".photo-summary")).toBeVisible();
      const sent = String((seen.photo[0].image as { data: string }).data);
      expect(await imageSize(page, sent)).toEqual({ width: 768, height: 768 });
      const patches = await samplePatches(page, sent);
      for (const [r, g, b] of [...patches.corners, patches.left]) {
        expect(r - b, "no red side dish in a corner").toBeLessThan(60);
        expect(b - r, "no blue drink in a corner").toBeLessThan(60);
        expect(g).toBeGreaterThan(120);
      }
      // The review shows the square that was checked.
      expect(await page.locator(".local-log img.local-preview").getAttribute("src")).toBe(sent);
      await page.getByRole("button", { name: "Back" }).click();

      // Moving the frame changes the crop: drag the photo right, and the red side dish comes into the square.
      await stubPlatePhoto(page);
      await page.getByRole("button", { name: "Library", exact: true }).click();
      await expect(stage).toHaveAttribute("data-ready", "true");
      const before = await stage.locator("img").evaluate(n => getComputedStyle(n).transform);
      const box = (await stage.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.95, box.y + box.height / 2, { steps: 8 });
      await expect(stage).toHaveAttribute("data-moving", "true");
      await expect(corners.first().locator(".plate-frame-glow")).toHaveCSS("opacity", "1");
      await expect(corners.first()).toHaveCSS("transform", "matrix(1, 0, 0, 1, 2, 2)");
      await page.mouse.up();
      await expect(stage).not.toHaveAttribute("data-moving");
      await expect(page.locator(".plate-frame-hint")).toHaveAttribute("data-hidden", "true");
      expect(await stage.locator("img").evaluate(n => getComputedStyle(n).transform)).not.toBe(before);
      await page.getByRole("button", { name: "Zoom in" }).click();
      await expect(page.locator(".plate-frame-zoom span")).toHaveText("1.25×");
      await page.getByRole("button", { name: "Zoom out" }).click();
      await checkLayout(page, `${width}-${mode}-0b-plate-frame-moved`);
      await page.getByRole("button", { name: "Check photo", exact: true }).click();
      await expect(page.locator(".photo-summary")).toBeVisible();
      const moved = await samplePatches(page, String((seen.photo[1].image as { data: string }).data));
      expect(moved.left[0] - moved.left[2], "the side dish is inside the moved frame").toBeGreaterThan(80);
      expect(errors).toEqual([]);
    });

    for (const source of ["library", "camera"] as const) {
      test(`plate frame checks a ${source} photo at ${width} ${mode}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
        const ingredients = [
          usda(171477, "Chicken breast", 165, 31, 0, 3.6),
          usda(169967, "Broccoli", 35, 2.4, 7.2, 0.4),
          usda(168483, "Sweet potato", 90, 2, 21, 0.2),
        ];
        const seen = await seed(page, width, height, "/", {
          ...PHOTO_REPLY, hidden: [], captionItems: [],
          items: ingredients.map(food => ({ ...PHOTO_REPLY.items[0], food, name: food.description })),
        });
        await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), dialog =>
          dialog.getByRole("button", { name: "Close" }).click());
        await enableMealPhotos(page);
        await page.getByTestId("ms-add-button").click();
        await page.getByTestId("log-menu-quick-log").click();
        const camera = source === "camera";
        const original = await page.evaluate(async framed => {
          const img = new Image();
          img.src = "/recipe-images/garlic-herb-chicken-broccoli-sweet-potato.jpg";
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = framed ? 768 : img.naturalWidth;
          canvas.height = framed ? 768 : img.naturalHeight;
          const scale = canvas.height / img.naturalHeight;
          canvas.getContext("2d")!.drawImage(img, (canvas.width - img.naturalWidth * scale) / 2, 0, img.naturalWidth * scale, canvas.height);
          return canvas.toDataURL("image/jpeg", .9);
        }, camera);
        await stubPlatePhoto(page, camera, original);
        // Hold the response before the shutter returns. Camera shots are checked immediately.
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        await page.route(GATEWAY + "/photo-log", async route => {
          if (route.request().method() === "POST") await pending;
          await route.fallback();
        });
        await page.getByRole("button", { name: camera ? "Take photo" : "Library", exact: true }).click();
        const frame = page.locator(".plate-frame");
        const corners = frame.locator("[data-corner]");
        const label = `${width}-${mode}-${source}`;
        await expect(frame.locator("img")).toBeVisible();
        await expect(page.getByRole("group", { name: "Photo framing" })).toHaveCount(camera ? 0 : 1);
        await expect(frame.locator("button")).toHaveCount(camera ? 0 : 2);
        await expect(corners).toHaveCount(4);
        await expect(frame.locator(camera ? ".plate-frame-still" : "[data-ready]")).toBeVisible();
        const positions = () => corners.evaluateAll(nodes => nodes.map(n => {
          const { x, y, width, height } = n.getBoundingClientRect();
          return [x, y, width, height];
        }));
        let resting;
        if (camera) {
          await expect(page.locator(".photo-scan")).toBeVisible();
          await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCSS("background-color", "rgb(41, 39, 37)");
          await expect(page.getByRole("button", { name: "Check photo" })).toHaveCount(0);
          await expect(page.locator(".local-note")).toHaveCount(0);
        } else {
          await checkLayout(page, label + "-framing");
          await expect(page.locator(".local-note input")).toBeInViewport({ ratio: 1 });
          resting = await positions();
          const stage = frame.locator(".plate-frame-stage");
          const box = (await stage.boundingBox())!;
          const fingers = (spread: number) => [-1, 1].map((sign, id) => ({
            id, x: box.x + box.width / 2 + sign * spread, y: box.y + box.height / 2,
          }));
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(40) });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(60) });
          await expect(frame.locator(".plate-frame-zoom span")).toHaveText("1.5×");
          await expect(stage).toHaveAttribute("data-moving", "true");
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await cdp.detach();
          await expect(stage).not.toHaveAttribute("data-moving");
          await stage.press("0");
          await expect(frame.locator(".plate-frame-zoom span")).toHaveText("1×");
          await page.getByRole("button", { name: "Check photo", exact: true }).click();
        }
        try {
          await expect(frame.getByRole("status")).toHaveText("Checking photo…");
          await expect(frame.getByRole("status")).toBeInViewport();
          await expect(corners).toHaveCount(4);
          await expect(frame.locator("button:enabled")).toHaveCount(0);
          const glows = frame.locator(".plate-frame-glow");
          expect(await glows.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).animationDelay))).toEqual(["0s", "0.4s", "0.8s", "1.2s"]);
          await expect(glows.first()).toHaveCSS("animation-name", "plate-scan");
          await checkLayout(page, label + "-scanning");
          if (resting) expect(await positions()).toEqual(resting);
          const status = frame.getByRole("status");
          expect(await status.evaluate(n => n.clientHeight), "single-line status").toBeLessThan(36);
          if (!camera) await expect(page.locator(".local-note input")).toBeInViewport({ ratio: 1 });
          await page.emulateMedia({ reducedMotion: "reduce" });
          await expect(glows.first()).toHaveCSS("animation-name", "none");
          await expect(glows.first()).toHaveCSS("opacity", "0.85");
          if (camera) await page.emulateMedia({ reducedMotion: "no-preference" });
        } finally {
          release();
        }
        await expect(page.locator(".photo-summary")).toBeVisible();
        await expect(frame).toHaveCount(0);
        const sheet = page.getByRole("region", { name: "Edit scanned meal" });
        await expect(sheet).toBeVisible();
        if (camera) await expect(sheet).toHaveCSS("animation-name", "meal-sheet-up");
        else await expect(sheet).not.toHaveCSS("animation-name", "meal-sheet-up");
        await expect(sheet.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
        await expect(sheet.locator(".photo-stats button")).toHaveCount(4);
        await expect(sheet.locator(".photo-coverage")).toBeInViewport({ ratio: 1 });
        await expect(page.locator(".photo-label")).toHaveCount(3);
        await checkLayout(page, label + "-review");
        const picture = (await page.locator(".local-preview").boundingBox())!;
        const panel = (await sheet.boundingBox())!;
        expect(panel.y).toBeGreaterThan(picture.y + 100);
        expect(panel.y).toBeLessThan(picture.y + picture.height);
        await sheet.getByRole("button", { name: "Increase meal quantity" }).click();
        await sheet.getByRole("button", { name: "Fix results" }).click();
        await expect(sheet.locator(".review-line input").first()).toBeInViewport({ ratio: 1 });
        await expect(sheet.locator(".review-line input").first()).toHaveValue("280");
        await sheet.locator(".review-line input").first().fill("125");
        await page.evaluate(() => {
          Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: {
            MikeFoodVision: { captureAndEstimate: async () => ({ status: "cancelled" }) },
          } } });
        });
        await sheet.getByRole("button", { name: "Retake" }).click();
        await expect(sheet.locator(".review-line input").first()).toHaveValue("125");
        await sheet.getByRole("button", { name: "Add food" }).click();
        await expect(sheet.getByPlaceholder("Find a food")).toBeVisible();
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toEqual([]);
        expect(seen.photo).toHaveLength(1);
        const sent = (seen.photo[0].image as { data: string }).data;
        if (camera) {
          expect(await page.evaluate(() => (window as unknown as { __photoCalls: unknown[] }).__photoCalls)).toEqual([{ source: "camera", uploadMaxDimension: 1024 }]);
          expect(await imageSize(page, sent)).toEqual({ width: 768, height: 768 });
        } else {
          expect(await imageSize(page, sent)).toEqual({ width: 352, height: 352 });
        }
        await sheet.getByRole("button", { name: "Summary" }).click();
        await expect(sheet.locator(".meal-quantity output")).toHaveText("1");
        await sheet.getByRole("button", { name: "Decrease meal quantity" }).click();
        await sheet.getByRole("button", { name: "Done" }).click();
        await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
        const result = await page.evaluate(() => ({
          grams: JSON.parse(localStorage.getItem("bloom:v1")!).diary.map((food: { grams: number }) => food.grams),
          history: JSON.parse(localStorage.getItem("mike:portion-history:v1") ?? "{}"),
        }));
        expect(result.grams).toEqual([62.5, 140, 140]);
        expect(Object.keys(result.history)).toHaveLength(1);
        await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
      });
    }
  }
}
