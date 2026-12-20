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
  { type: "tool", name: "get_today_nutrition" },
  { type: "delta", text: "You’re at 0 kcal so far today. " },
  { type: "delta", text: "Two eggs add about 14 g of protein. Here’s what I’d log. Check it and tap Log it to save." },
  { type: "tool", name: "log_food" },
  { type: "proposal", proposal: { id: "call-1", tool: "log_food", meal: "breakfast", items: [{ name: "Scrambled eggs", grams: 100, usda_query: "egg scrambled" }] } },
  { type: "done", model: "gemini-2.5-flash-lite" },
]);

interface Seen { photo: Record<string, unknown>[]; type: Record<string, unknown>[]; coach: Record<string, unknown>[]; auth: string[] }

async function seed(page: Page, width: number, height: number, path = "/"): Promise<Seen> {
  const seen: Seen = { photo: [], type: [], coach: [], auth: [] };
  await page.setViewportSize({ width, height });
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  // Supabase (fake origin): sync answers empty, auth answers the signed-in user.
  await page.route("https://sync-test.invalid/**", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: /\/auth\/v1\/user/.test(route.request().url()) ? JSON.stringify({ id: "e2e-user", email: "person@example.invalid" }) : "[]",
  }));
  await page.route(GATEWAY + "/**", async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    const cors = { "access-control-allow-origin": "*" };
    seen.auth.push(request.headers().authorization ?? "");
    const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
    await new Promise(r => setTimeout(r, 250));
    if (request.url().endsWith("/photo-log")) { seen.photo.push(body); return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(PHOTO_REPLY) }); }
    if (request.url().endsWith("/type-log")) { seen.type.push(body); return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(TYPE_REPLY) }); }
    if (request.url().endsWith("/coach")) { seen.coach.push(body); return route.fulfill({ status: 200, headers: cors, contentType: "text/event-stream", body: COACH_REPLY }); }
    return route.fulfill({ status: 404, headers: cors, body: "{}" });
  });
  await page.goto(path);
  await page.evaluate(token => {
    localStorage.clear();
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "sprig", glp1: "no", glp1Schedule: null, introDone: true, agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("mike:cloud-ai-consent:v1", "granted");
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({ accessToken: token, refreshToken: "refresh", expiresAt: Date.now() + 8 * 3_600_000, user: { id: "e2e-user", email: "person@example.invalid" } }));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, TOKEN);
  await page.reload();
  await expect(page.locator(".tr-quick")).toBeVisible({ timeout: 15000 });
  return seen;
}

async function checkLayout(page: Page, label: string) {
  await page.waitForTimeout(340);
  const overflow = await page.locator(".local-log, .local-log .tr-scroll, .local-item, .local-hidden, .local-chips, .local-note, .coach-chat, .coach-log, .coach-bubble, .coach-proposal, .tr-message")
    .evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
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

for (const [width, height, dark] of [[320, 568, false], [390, 844, true]] as const) {
  const mode = dark ? "dark" : "light";

  test(`photo note, hidden-ingredient card and cloud type-to-log at ${width} ${mode}`, async ({ page }) => {
    test.setTimeout(60000);
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
    const seen = await seed(page, width, height);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), async dialog => {
      await dialog.getByRole("button", { name: "Close" }).click();
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });

    await page.locator(".tr-quick").click();
    await expect(page.locator(".local-log p").first()).toHaveText("Describe what you ate or choose a meal photo.");
    await stubPhotoPlugin(page);
    await button("Library").click();
    await expect(page.getByRole("heading", { name: "Add a note" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __photoCalls: unknown[] }).__photoCalls)).toEqual([{ source: "library", uploadMaxDimension: 768 }]);
    const note = page.getByRole("textbox", { name: /Note/ });
    await expect(note).toBeVisible();
    await note.fill("Cooked in 1 tbsp olive oil");
    await expectEased(page.locator(".local-log"));
    await checkLayout(page, `${width}-${mode}-1-photo-note`);

    await button("Check photo").click();
    await expect(page.locator(".local-feedback[role=status]")).toHaveText("Checking photo…");
    await expect(page.locator(".local-item")).toHaveCount(4);
    expect(seen.photo).toHaveLength(1);
    expect(seen.photo[0].caption).toBe("Cooked in 1 tbsp olive oil");
    expect(String((seen.photo[0].image as { data: string }).data)).toMatch(/^data:image\/(webp|jpeg);base64,/);
    expect(seen.auth[0]).toBe("Bearer " + TOKEN);
    await expect(page.locator(".local-item").nth(1)).toContainText("Not sure about this one");
    await expect(page.locator(".local-item").nth(3)).toContainText("Olive oil");

    // How much of each: whole pieces for the nigiri, quarter portions for the rest.
    const nigiri = page.locator(".local-item").nth(2);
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
    const rice = page.getByRole("group", { name: "How much White rice" });
    await expect(rice.locator("output")).toHaveText("1 portion");
    await rice.getByRole("button", { name: "Less", exact: true }).click();
    await expect(rice.locator("output")).toHaveText("¾ portion");
    await expect(page.getByRole("textbox", { name: "White rice grams" })).toHaveValue("135");
    await rice.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "White rice grams" })).toHaveValue("180");

    const card = page.locator(".local-hidden");
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Anything cooked in or added?" })).toBeVisible();
    expect(await page.locator(".local-log .mike-inline-reveal").evaluate(n => getComputedStyle(n).transitionProperty)).toContain("grid-template-rows");
    const butter = card.getByRole("button", { name: /Butter/ });
    await expect(butter).toHaveAttribute("aria-pressed", "false");
    await butter.click();
    await expect(butter).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".local-item")).toHaveCount(5);
    await expectAnimatedIn(page.locator(".local-item[data-origin=hidden]"));
    await expectAnimatedIn(page.locator(".local-item[data-origin=note]"));
    await expectEased(card);
    await page.getByRole("textbox", { name: "Grilled chicken breast grams" }).fill("180");
    await expect(page.getByRole("group", { name: "How much Grilled chicken breast" }).locator("output")).toHaveText("1¼ portions");
    await checkLayout(page, `${width}-${mode}-2-portion-confirm`);
    await card.getByRole("button", { name: /Teriyaki/ }).click();
    await expect(page.locator(".local-item")).toHaveCount(6);
    await card.getByRole("button", { name: /Teriyaki/ }).click();
    await expect(page.locator(".local-item")).toHaveCount(5);

    await button("Log meal").click();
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

    await page.locator(".tr-quick").click();
    await page.locator(".local-log textarea").fill("1 zzqxwv");
    await button("Review meal").click();
    await expect(page.locator(".local-item")).toHaveCount(1);
    await expect(page.locator(".local-item")).toContainText("Zzqxwv protein bar");
    expect(seen.type).toEqual([{ text: "1 zzqxwv" }]);
    await checkLayout(page, `${width}-${mode}-3-type-to-log`);
    await button("Log meal").click();
    await expect(page.locator(".local-log:not(.mike-exit-ghost)")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    // A repeated line comes from the recent cache: no second request.
    await page.locator(".tr-quick").click();
    await page.locator(".local-log textarea").fill("1 zzqxwv");
    await button("Review meal").click();
    await expect(page.locator(".local-item")).toHaveCount(1);
    expect(seen.type).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test(`Coach chat streams, shows tool use and confirms before logging at ${width} ${mode}`, async ({ page }) => {
    test.setTimeout(60000);
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
    const seen = await seed(page, width, height, "/?coachPreview=1");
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

    await chat.getByRole("textbox", { name: "Message Coach" }).fill("Log 2 eggs for breakfast");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator(".coach-me .coach-bubble")).toHaveText("Log 2 eggs for breakfast");
    await expect(chat.locator(".coach-tools span").first()).toHaveText("Checked today’s food");
    await expect(chat.locator(".coach-coach .coach-bubble")).toContainText("Here’s what I’d log.");
    const proposal = chat.locator(".coach-proposal");
    await expect(proposal).toContainText("Breakfast to log");
    await expect(proposal).toContainText("Scrambled eggs");
    await expectAnimatedIn(proposal);
    await expectAnimatedIn(chat.locator(".coach-turn").last());
    await expectEased(proposal);
    expect(seen.coach).toHaveLength(1);
    expect(seen.coach[0]).toMatchObject({ message: "Log 2 eggs for breakfast", snapshot: { today: { kcal: 0 } } });
    // Nothing was written before the person confirmed.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toEqual([]);
    await checkLayout(page, `${width}-${mode}-5-coach-proposal`);

    await proposal.getByRole("button", { name: "Log it" }).click();
    await expect(proposal.getByRole("status")).toHaveText("Logged to Breakfast");
    await expect(proposal.getByRole("button", { name: "Log it" })).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toMatchObject([{ meal: "breakfast", grams: 100 }]);
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    await checkLayout(page, `${width}-${mode}-6-coach-logged`);
    expect(errors).toEqual([]);
  });
}
