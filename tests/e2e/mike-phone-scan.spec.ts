import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

// Local, deterministic camera target. Feed the real <video> through MediaStream,
// including on the package step. No camera permission or network is needed.
async function openSearch(page: Page, preview = true) {
  await page.route(url => url.hostname !== "localhost", route => {
    if (route.request().url().includes("off-barcode")) return route.fulfill({
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      json: { status: "not-found" },
    });
    return route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike:streak-popups:v1", "0");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    navigator.mediaDevices.getUserMedia = async () => {
      const label = !!document.querySelector("[data-scan-label]");
      const canvas = document.createElement("canvas");
      canvas.width = 804;
      canvas.height = label ? 1072 : 1748;
      const g = canvas.getContext("2d")!;
      g.scale(2, 2);
      const fill = g.createLinearGradient(0, 0, 380, 460);
      fill.addColorStop(0, "#527371"); fill.addColorStop(.45, "#254945"); fill.addColorStop(1, "#102d29");
      g.fillStyle = fill; g.fillRect(0, 0, 402, 874);
      g.translate(201, label ? 268 : 376);
      g.rotate(label ? 0 : -.055);
      g.shadowColor = "#0004"; g.shadowBlur = 24;
      g.fillStyle = "#f7f9fa";
      if (label) {
        g.fillRect(-132, -220, 264, 440);
        g.shadowBlur = 0;
        g.fillStyle = "#151515";
        g.font = "bold 29px Arial"; g.fillText("Nutrition Facts", -120, -180);
        g.font = "15px Arial"; g.fillText("8 servings per container", -120, -150);
        g.font = "bold 16px Arial"; g.fillText("Serving size            40 g", -120, -124);
        g.fillRect(-120, -114, 240, 9);
        g.font = "bold 24px Arial"; g.fillText("Calories", -120, -72); g.fillText("160", 75, -72);
        g.font = "15px Arial";
        ["Total fat  3 g", "Saturated fat  0.5 g", "Cholesterol  0 mg", "Sodium  10 mg", "Total carbohydrate  27 g", "Dietary fiber  4 g", "Total sugars  1 g", "Protein  5 g"].forEach((value, i) => {
          g.fillRect(-120, -58 + i * 32, 240, 1); g.fillText(value, -120, -36 + i * 32);
        });
      } else {
        g.fillRect(-136, -68, 272, 136);
        g.shadowBlur = 0; g.fillStyle = "#151515";
        for (let x = -117, i = 0; x < 117; i++) {
          const w = [2, 4, 1, 3, 5, 1, 2, 2, 4][i % 9];
          g.fillRect(x, -52, w, 79); x += w + 2 + (i % 3);
        }
        g.font = "18px monospace"; g.textAlign = "center"; g.fillText("0  36000  29145  2", 0, 52);
        g.fillStyle = "#ffffffac"; g.font = "bold 32px Georgia"; g.fillText("Rolled oats", 0, -151);
        g.font = "14px Arial"; g.fillText("Whole grain · 320 g", 0, -120);
        g.fillRect(-110, 186, 220, 1); g.font = "16px Arial"; g.fillText("Keep in a cool, dry place", 0, 218);
      }
      return canvas.captureStream(10);
    };
  });
  await page.goto(preview ? "/?scanPreview=1" : "/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByTestId("search-action-scan")).toBeVisible();
}

for (const look of ["light", "dark"] as const) {
  test("phone scan " + look, async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ colorScheme: look });
    await openSearch(page);
    const shot = async (name: string, wait = 650) => {
      await page.waitForTimeout(wait);
      if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + "/C-" + look + "-" + name + ".png" });
    };
    await shot("01-entry");
    await page.getByTestId("search-action-scan").tap();
    await expect(page.locator(".sc-feed")).toHaveAttribute("data-on", "true");
    await shot("02-barcode");
    await page.getByRole("button", { name: "Type barcode" }).tap();
    await page.getByLabel("Barcode number").fill("036000291452");
    await page.getByRole("button", { name: "Look up barcode" }).tap();
    await expect(page.getByText("Barcode not recognized")).toBeVisible();
    await shot("03-miss");
    await page.getByRole("button", { name: "Scan nutrition label" }).tap();
    await expect(page.locator(".package-stage")).toHaveAttribute("data-live", "live");
    await shot("04-label");
    await page.locator(".package-scan .tr-back").tap();
    await page.getByTestId("search-action-photo").tap();
    await expect(page.locator(".sc-dialog")).toHaveAttribute("data-mode", "Food");
    await shot("05-food");
    await page.getByRole("button", { name: "Take food photo" }).tap();
    await expect(page.locator(".sc-tag")).toHaveCount(3);
    await shot("06-tags", 810);
    await expect(page.getByText("Check amount")).toBeVisible();
    await expect(page.locator(".sc-cta")).toHaveText("Add to today · Leaves 1,420 kcal");
    await shot("07-review", 950);
    await page.getByRole("button", { name: "View meal photo" }).tap();
    await page.getByRole("button", { name: "Close photo" }).tap();
    const field = page.getByLabel("White rice grams");
    const cta = page.locator(".sc-cta");
    const initial = await cta.innerText();
    await field.fill("0");
    await expect(cta).toBeDisabled();
    await field.fill("145");
    await field.blur();
    await expect(cta).toBeEnabled();
    await expect(cta).not.toHaveText(initial);
    await expect(page.getByText("Check amount")).toHaveCount(0);
    await shot("08-cta");
    await page.getByRole("button", { name: "Scan again" }).tap();
    await page.getByRole("button", { name: "Take food photo" }).tap();
    await expect(cta).toBeEnabled();
    await page.waitForTimeout(880);
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        const count = Number(document.querySelector(".td-card .scan-count")?.textContent?.replace(",", ""));
        if (count > 1420 && count < 2000) {
          observer.disconnect();
          sessionStorage.setItem("saw-count", "yes");
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await cta.tap();
    await expect(page.locator(".halo-ring .scan-meal-thumb")).toHaveCount(1);
    await expect(page.locator(".halo-row")).toHaveCount(3);
    await expect(page.locator(".halo-ring .scan-meal-thumb")).toBeInViewport();
    await expect(page.locator(".td-figure strong")).toHaveText("1,420");
    expect(await page.evaluate(() => sessionStorage.getItem("saw-count"))).toBe("yes");
    await shot("09-today", 2200);
    expect(errors).toEqual([]);
  });
}

for (const look of ["light", "dark"] as const) {
  test("default barcode scan keeps the feed behind the match in " + look, async ({ page }) => {
    test.setTimeout(90_000);
    const reduced = look === "dark";
    await page.emulateMedia({ colorScheme: look, reducedMotion: reduced ? "reduce" : "no-preference" });
    await openSearch(page, false);
    await expect(page.getByTestId("search-action-scan")).toHaveCount(1);
    await expect(page.getByTestId("search-action-photo")).toHaveCount(0);
    await page.getByTestId("search-action-scan").tap();
    await expect(page.locator(".sc-modes")).toHaveCount(0);
    await expect(page.locator(".sc-dialog")).toHaveAttribute("data-mode", "Barcode");
    await expect(page.locator(".sc-feed")).toHaveAttribute("data-on", "true");
    const shot = async (name: string) => {
      if (!process.env.SHOTS_DIR) return;
      await page.waitForTimeout(750);
      await page.screenshot({ path: process.env.SHOTS_DIR + "/C-" + look + "-" + name + ".png" });
    };
    await shot("10-default-barcode");
    await page.route("**/off-barcode", route => route.fulfill({
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      json: { status: "match", foods: [{ dataset: "openfoodfacts", gtinUpc: "036000291452", name: "Rolled oats",
        ingredients: "Oats", per100g: { energy: 390, protein: 12, carbohydrates: 68, totalFat: 7 } }] },
    }));
    await page.getByRole("button", { name: "Type barcode" }).tap();
    await page.getByLabel("Barcode number").fill("036000291452");
    await page.getByRole("button", { name: "Look up barcode" }).tap();
    await expect(page.getByText("Open Food Facts", { exact: true })).toBeVisible();
    await expect(page.locator(".sc-feed")).toHaveAttribute("data-on", "true");
    await expect(page.locator(".sc-card")).toHaveCSS("animation-name", reduced ? "sc-fade" : "sc-rise");
    await expect(page.locator(".sc-card")).toHaveCSS("animation-timing-function", "cubic-bezier(0.65, 0, 0.35, 1)");
    expect(await page.locator(".sc-feed").evaluate(el => {
      const stream = (el as HTMLVideoElement).srcObject as MediaStream;
      return stream.getVideoTracks().some(track => track.readyState === "live");
    })).toBe(true);
    await expect(page.locator(".sc-card")).not.toContainText("% match");
    await expect(page.getByText("Scan nutrition label")).toHaveCount(0);
    await shot("11-barcode-match");
    await page.getByRole("button", { name: "Close scan" }).tap();
    await expect(page.locator(".sc-dialog")).toHaveCount(0);
  });
}
