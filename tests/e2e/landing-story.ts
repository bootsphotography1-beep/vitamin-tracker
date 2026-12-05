import { expect, type Page } from "@playwright/test";

/* Shared helpers for the landing page's scroll story (landing/story.js). */

export const landing = "/landing/index.html";

/* Scroll the story to progress p (0..1) and wait until the page has drawn that frame. */
export async function scrollToProgress(page: Page, p: number) {
  await page.evaluate((target) => {
    const story = document.querySelector<HTMLElement>("[data-story]")!;
    const stage = story.querySelector<HTMLElement>(".story-stage")!;
    const top = story.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + (story.offsetHeight - stage.clientHeight) * target, behavior: "instant" });
  }, p);
  await expect.poll(() => page.evaluate(() => Number(document.querySelector<HTMLElement>("[data-story]")!.dataset.p))).toBeCloseTo(p, 2);
}

export async function openStory(page: Page) {
  await page.goto(landing);
  await expect(page.locator("html")).toHaveClass(/story-on/);
  await expect(page.locator(".story")).toHaveClass(/is-ready/, { timeout: 20_000 });
  await expect(page.locator(".story-canvas")).toHaveCount(1);
}
