import { expect, test } from "@playwright/test";
import { seedSignedIn, tab } from "./boneMonoSeed";

/** Mike logs food only (owner, 2026-12-09): typed food lands in the diary with
 *  a receipt; anything else gets the local logging-only line, never recipe
 *  cards, and nothing leaves the device for an answer. */

const OUT = "docs/design/round18-mike-notes";

for (const colorScheme of ["dark", "light"] as const) {
  test(`Mike logs food and nothing else · ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    // Logging may use the cloud food parser (kind "voice_log"); answers may not:
    // no conversation, coaching or recipe request ever leaves the device.
    const answerCalls: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (/generativelanguage|openrouter|groq|api\.openai/i.test(url)) answerCalls.push(url);
      if (/\/functions\/v1\/mike-chat/.test(url) && request.method() === "POST") {
        const body = request.postData() ?? "";
        if (!/"kind"\s*:\s*"(?:voice_log|vision|label_ocr|barcode)"/.test(body)) answerCalls.push(`${url} ${body.slice(0, 80)}`);
      }
    });
    await seedSignedIn(page, { hour: 18, minute: 40, withDiary: false });
    await tab(page, "Mike");
    const input = page.getByTestId("mc-input");
    await expect(input).toHaveAttribute("placeholder", "What did you eat?");
    await expect(page.getByTestId("mc-empty")).toHaveText("Tell me what you ate and I’ll add it to your diary.");
    await page.screenshot({ path: `${OUT}/${colorScheme}-1-empty.png` });

    await input.fill("2 eggs and toast");
    await input.press("Enter");
    await expect(page.getByTestId("mc-receipt")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${colorScheme}-2-logged.png` });

    await input.fill("What should I have for dinner?");
    await input.press("Enter");
    await expect(page.getByText(/For now I log food/)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".mc-recipe-photo, .mc-recipe-plate, [data-testid^='mc-recipe-']")).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${colorScheme}-3-log-only-reply.png` });

    // A notes page: the next line goes under Mike's answer, with no type bar.
    await expect(page.locator(".mc-composer, [data-testid='mc-send']")).toHaveCount(0);
    await input.fill("a banana");
    await input.press("Enter");
    await expect(page.getByTestId("mc-receipt")).toContainText(/banana/i, { timeout: 15_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${colorScheme}-4-notes-page.png` });

    expect(answerCalls).toEqual([]);

    await tab(page, "Today");
    await expect(page.getByText(/egg/i).first()).toBeVisible();
  });
}
