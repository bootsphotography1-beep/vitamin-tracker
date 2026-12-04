import { expect, test, type Request } from "@playwright/test";

/* M2-D1-TEST · guests make ZERO network calls, including the account documents (goals, recipes, portions, prefs).
 *
 * A signed-out guest has recipes, saved portions and a goals profile on this device. Focus, visibility and time must
 * not produce a single request to the Supabase REST or auth paths, and nothing may leave the local origin at all.
 * Independent tester (D1-TEST); runs on E2E_PORT (5411) with its own output dir. */

test.setTimeout(90_000);

const TODAY = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();

test("a guest with recipes, saved portions and goals makes zero network requests (focus, visibility, time)", async ({ page, baseURL }) => {
  const outbound: string[] = [];
  const origin = new URL(baseURL ?? "http://localhost:5411").origin;
  page.on("request", (req: Request) => {
    const url = req.url();
    if (!url.startsWith(origin) && !url.startsWith("data:") && !url.startsWith("blob:")) outbound.push(url);
    if (/\/rest\/v1\/|\/auth\/v1\/|sync-test\.invalid/.test(url)) outbound.push(`SUPABASE ${url}`);
  });

  await page.addInitScript(({ today }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [{ id: "seed-lunch", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 }],
        customFoods: [],
        preferences: { diet: "vegetarian", exclusions: ["dairy"] },
        demo: false,
        savedPortions: [{ id: "portion-1", name: "Half bagel", grams: 60 }],
        customRecipes: [{ id: "recipe-1", name: "Oat bowl", servings: 2, createdAt: 1, ingredients: [] }],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
  }, { today: TODAY });

  await page.goto("/");
  await expect(page.locator("body")).toBeVisible();
  await page.waitForTimeout(1500);

  // Focus, visibility and a clock move: every passive trigger a signed-in session would use.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(1500);

  expect(outbound, `unexpected network: ${outbound.join("\n")}`).toEqual([]);

  // Nothing sync-related was written for a guest either.
  const syncKeys = await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("mike:sync:")));
  expect(syncKeys).toEqual([]);
});
