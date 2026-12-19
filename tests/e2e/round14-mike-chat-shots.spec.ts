import { devices, expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

test.use({ ...devices["iPhone 13"], browserName: "chromium", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: "America/Chicago" });

const pictures = {
  salmon: "src/assets/food/salmon-spinach.webp",
  grain: "src/assets/food/salmon-bowl.webp",
  avocado: "src/assets/food/guacamole-cup.webp",
};
const recipe = (id: string, title: string, image: keyof typeof pictures, calories: number, category: string) => ({
  id, title, image: `https://mike-recipes.test/photos/${image}`, category,
  url: `https://mike-recipes.test/${id}`, sourceName: "Recipe Test Kitchen",
  ingredients: ["180 g salmon fillet", "1 cup cooked quinoa", "1 cup baby spinach", "½ avocado", "1 tbsp lemon juice", "2 tbsp olive oil"],
  steps: ["Roast the salmon.", "Serve over quinoa with spinach and avocado."],
  servings: 2, prepMinutes: 30, nutritionBasis: "published",
  nutrition: { calories, proteinGrams: 46, carbGrams: 75, fatGrams: 49, fiberGrams: 13 },
  ingredientGrams: [{ food: "salmon", grams: 360 }, { food: "quinoa", grams: 180 }, { food: "spinach", grams: 60 }],
});

async function seed(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 11, 8, 21, 37));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{ id: "shot-oats", date: "2026-12-08", foodId: "usda-173904", grams: 80, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 }],
      customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-shot-session", refreshToken: "local-shot-refresh", expiresAt: Date.now() + 86_400_000,
      user: { id: "user-shot", email: "shots@example.com", firstName: "Fin", foundingPremiumClaimedAt: claimed },
    }));
  });
  const queries: string[] = [];
  await page.route(/sync-test\.invalid|supabase\.co|posthog/, (route) => route.abort());
  await page.route("**/functions/v1/mike-chat", async (route) => {
    const body = route.request().postDataJSON();
    if (body.kind !== "recipes") return route.fulfill({ json: { reply: "I’m here." } });
    queries.push(body.query);
    return route.fulfill({ json: { recipes: body.query.includes("700")
      ? [
        recipe("salmon-quinoa", "Salmon quinoa bowl", "grain", 710, "Lunch"),
        recipe("avocado-salmon", "Avocado salmon salad", "avocado", 690, "Lunch"),
      ]
      : [
        recipe("lemon-salmon", "Lemon salmon with spinach", "salmon", 990, "Dinner"),
        recipe("roasted-salmon", "Roasted salmon and quinoa", "grain", 1040, "Dinner"),
        recipe("salmon-avocado", "Salmon and avocado plate", "avocado", 940, "Dinner"),
      ] } });
  });
  await page.route("https://mike-recipes.test/photos/*", async (route) => {
    const image = new URL(route.request().url()).pathname.split("/").at(-1) as keyof typeof pictures;
    await route.fulfill({ path: resolve(pictures[image]), contentType: "image/webp" });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Mike", exact: true }).click();
  await expect(page.getByTestId("mike-chat-page")).toBeVisible();
  return queries;
}

async function send(page: Page, prompt: string) {
  const input = page.getByRole("textbox", { name: "Message Mike" });
  await input.fill(prompt);
  await input.press("Enter");
}

async function shot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  if (process.env.MIKE_SHOTS_DIR) {
    await page.screenshot({ path: `${process.env.MIKE_SHOTS_DIR}/${name}.png`, animations: "disabled" });
  }
}

// Recipe suggestions are switched off in the app (logging only, owner 2026-12-09:
// "remove meal suggestion for now until we get paying users"). The flow below
// needs them, so it waits for src/lib/mikeFeatures.ts to turn them back on.
// tests/e2e/mike-log-only.spec.ts covers the Mike tab meanwhile.
test.skip(true, "Mike's recipe suggestions are off (logging only, 2026-12-09)");

for (const colorScheme of ["light", "dark"] as const) {
  test(`Mike notes flow · ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const queries = await seed(page);
    await shot(page, `${colorScheme}-1-empty`);

    await send(page, "Give me a 1k cal meal");
    const first = page.getByRole("button", { name: "Open Lemon salmon with spinach" });
    await expect(first).toBeVisible();
    await expect(page.getByTestId("mc-mike-message")).toHaveCount(1);
    expect(queries[0]).toContain("around 1000 calories");
    expect(queries[0]).not.toContain("snack");
    await expect(page.getByTestId("mc-recipe-lemon-salmon")).toContainText("990 kcal");
    await shot(page, `${colorScheme}-2-recipes`);

    await first.click();
    const detail = page.getByTestId("mc-recipe-detail");
    await expect(detail.getByRole("heading", { name: "Lemon salmon with spinach" })).toBeVisible();
    await expect(detail.getByRole("link", { name: "Open recipe on Recipe Test Kitchen" })).toHaveAttribute("href", "https://mike-recipes.test/lemon-salmon");
    await shot(page, `${colorScheme}-3-detail`);
    await detail.getByRole("button", { name: "Log to dinner · 990 kcal" }).click();
    await expect(detail.getByRole("button", { name: "Logged to dinner" })).toBeDisabled();
    await detail.getByRole("button", { name: "Back to Mike" }).click();
    await expect(detail).toHaveCount(0);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await tabs.getByRole("button", { name: "Today", exact: true }).click();
    await tabs.getByRole("button", { name: "Mike", exact: true }).click();
    await expect(first).toBeVisible();

    await send(page, "Give me a 700-calorie lunch");
    await expect(page.getByRole("button", { name: "Open Salmon quinoa bowl" })).toBeVisible();
    await expect(first).toHaveCount(0);
    await expect(page.getByTestId("mc-user-message")).toHaveCount(1);
    await expect(page.getByTestId("mc-mike-message")).toHaveCount(1);
    await shot(page, `${colorScheme}-4-replacement`);

    await send(page, "2 eggs and toast");
    await expect(page.getByTestId("mc-receipt")).toContainText(/Logged to/);
    await expect(page.getByTestId("mc-receipt")).toContainText(/egg/i);
    await expect(page.getByTestId("mc-mike-message")).toHaveCount(0);
    const diary = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary as { name: string }[]);
    expect(diary.map((item) => item.name)).toEqual(expect.arrayContaining([
      "Lemon salmon with spinach", expect.stringMatching(/egg/i), expect.stringMatching(/bread|toast/i),
    ]));
    await shot(page, `${colorScheme}-5-logged`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
}
