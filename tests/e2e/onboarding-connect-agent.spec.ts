import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** The optional "Connect your AI agent" step, reached through the real first run by a signed-in
 *  Premium account. Needs the MCP server's URL in the build:
 *
 *    VITE_AGENT_MCP_URL=https://mike-mcp.bootsphotography1.workers.dev npx playwright test onboarding-connect-agent
 *
 *  Every request off this machine is blocked. Set CONNECT_AGENT_SHOTS to a folder to keep screenshots. */

const MCP = process.env.VITE_AGENT_MCP_URL ?? "";
const SHOTS = process.env.CONNECT_AGENT_SHOTS;
const S_CURVE = "cubic-bezier(0.65, 0, 0.35, 1)";
const USER = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";
const ROWS = [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }];

test.skip(!MCP, "Needs VITE_AGENT_MCP_URL.");
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"] });
test.setTimeout(75_000);

const id = (page: Page, name: string) => page.getByTestId(name);

/** Welcome, one banana, save, skip the targets: the step comes next for a signed-in account. */
async function reachChoice(page: Page, language?: string) {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) =>
    route.request().url().includes("/rest/v1/user_entitlements") ? route.fulfill({ json: ROWS }) : route.abort());
  await page.addInitScript(({ USER, ROWS, language }) => {
    if (localStorage.getItem("mike:auth-session:v1")) return;
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-agent", refreshToken: "local-agent-r", expiresAt: Date.now() + 86_400_000,
      user: { id: USER, email: "agent@example.com", firstName: "Sam" },
    }));
    localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: USER, rows: ROWS, fetchedAt: Date.now() }));
    if (language) localStorage.setItem("mike:language:v1", language);
  }, { USER, ROWS, language });
  await page.goto("/");
  await id(page, "fm-get-started").click();
  await page.locator(".fm-starters button").first().click();
  await id(page, "portion-commit-lane").getByRole("button").first().click();
  await id(page, "fm-save-meal").click();
  await id(page, "fm-skip-account").click();
  const alerts = id(page, "fm-notifications-skip");
  await expect(alerts.or(id(page, "fm-connect-agent-choice"))).toBeVisible();
  if (await alerts.isVisible()) await alerts.click();
  await expect(id(page, "fm-connect-agent-choice")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-onb-vt");
  await page.evaluate(() => document.fonts.ready);
}

async function openHow(page: Page) {
  await id(page, "fm-connect-agent-yes").click();
  await expect(id(page, "fm-connect-agent-how")).toBeVisible();
  await settled(page);
}

/** Every animation inside the step has finished. */
const settled = (page: Page) => expect.poll(() => id(page, "fm-connect-agent").evaluate((el) =>
  el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length)).toBe(0);

const noSidewaysScroll = (page: Page) => id(page, "fm-overlay").evaluate((el) => {
  const wide = [...el.querySelectorAll<HTMLElement>(".fm-connect-agent *")]
    .filter((n) => n.getBoundingClientRect().right > innerWidth + 0.5 || n.getBoundingClientRect().left < -0.5);
  return { overflow: el.scrollWidth - el.clientWidth, wide: wide.map((n) => n.className || n.tagName) };
});

const shoot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

for (const colorScheme of ["dark", "light"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    test("choice, how to connect, copy and Continue", async ({ page }) => {
      await reachChoice(page);
      await settled(page);
      // Both answers are on screen without scrolling.
      await expect(id(page, "fm-connect-agent-yes")).toBeInViewport({ ratio: 1 });
      await expect(id(page, "fm-connect-agent-skip")).toBeInViewport({ ratio: 1 });
      await shoot(page, `1-choice-${colorScheme}`);
      const axe = () => new AxeBuilder({ page }).include(".fm-connect-agent").analyze();
      expect((await axe()).violations).toEqual([]);

      await openHow(page);
      await expect(id(page, "fm-connect-agent-continue")).toBeInViewport({ ratio: 1 });
      await expect(id(page, "fm-connect-agent-link")).toHaveText(`${MCP}/mcp`);
      await expect(id(page, "fm-connect-agent-guide")).toHaveAttribute("href", `${MCP}/`);
      await shoot(page, `2-how-to-connect-${colorScheme}`);
      expect((await axe()).violations).toEqual([]);

      await id(page, "fm-connect-agent-copy").click();
      await expect(id(page, "fm-connect-agent-copy")).toHaveText("Copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${MCP}/mcp`);
      const before = await id(page, "fm-connect-agent-continue").boundingBox();
      for (const app of ["chatgpt", "grok", "other"]) {
        await id(page, `fm-connect-agent-tab-${app}`).click();
        await settled(page);
        await expect(id(page, `fm-connect-agent-steps-${app}`)).toBeVisible();
        await expect(id(page, "fm-connect-agent-steps-claude")).toBeHidden();
        await shoot(page, `3-how-to-connect-${app}-${colorScheme}`);
      }
      // Switching apps never moves the page.
      expect(await id(page, "fm-connect-agent-continue").boundingBox()).toEqual(before);
      // "Copied" has faded back, so contrast is not read half way through a fade.
      await expect(id(page, "fm-connect-agent-copy")).toHaveText("Copy link");
      await settled(page);
      expect((await axe()).violations).toEqual([]);

      await id(page, "fm-connect-agent-continue").click();
      await expect(id(page, "fm-overlay")).toHaveCount(0);
      await expect(id(page, "today-screen")).toBeVisible();
    });
  });
}

test("Not right now goes straight to Today", async ({ page }) => {
  await reachChoice(page);
  await id(page, "fm-connect-agent-skip").click();
  await expect(id(page, "fm-overlay")).toHaveCount(0);
  await expect(id(page, "today-screen")).toBeVisible();
});

test("every reveal inside the step eases in and out on the S-curve", async ({ page }) => {
  await reachChoice(page);
  await settled(page);
  // Collect whatever starts moving inside the step, with its duration and curve.
  await page.evaluate(() => {
    const seen: Record<string, { easing: string; duration: number }> = {};
    Object.assign(window, { seen });
    const note = (event: AnimationEvent | TransitionEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest?.(".fm-connect-agent")) return;
      for (const animation of target.getAnimations()) {
        const css = animation as CSSAnimation & CSSTransition;
        const name = css.animationName ?? css.transitionProperty;
        // A keyframe animation keeps its curve on the keyframes, a transition on its timing.
        const frame = (animation.effect as KeyframeEffect).getKeyframes()[0]?.easing;
        const timing = animation.effect!.getComputedTiming();
        if (name === "visibility") continue;
        seen[`${target.className || target.tagName}:${name}`] = {
          easing: css.animationName ? frame! : timing.easing!, duration: Number(timing.duration),
        };
      }
    };
    document.addEventListener("animationstart", note, true);
    document.addEventListener("transitionrun", note, true);
  });
  await openHow(page);
  await id(page, "fm-connect-agent-tab-grok").click();
  await settled(page);
  await id(page, "fm-connect-agent-copy").click();
  await settled(page);
  await id(page, "fm-connect-agent-back").click();
  await expect(id(page, "fm-connect-agent-choice")).toBeVisible();
  await settled(page);
  const seen = await page.evaluate(() => (window as unknown as { seen: Record<string, { easing: string; duration: number }> }).seen);
  const names = Object.keys(seen).join("\n");
  for (const part of ["fmca-panel:fmca-out", "fmca-in", "fmca-back:width", "fmca-thumb:transform", "fmca-swap:fmca-swap"]) expect(names).toContain(part);
  expect(Object.entries(seen).filter(([, motion]) => motion.easing !== S_CURVE)).toEqual([]);
  expect(Object.values(seen).every((motion) => motion.duration > 100)).toBe(true);
});

test("Reduce Motion swaps the panels with only a short fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await reachChoice(page);
  await id(page, "fm-connect-agent-yes").click();
  const moving = await id(page, "fm-connect-agent").evaluate((el) =>
    el.getAnimations({ subtree: true }).map((a) => (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty));
  expect(moving.filter((name) => name !== "fmca-fade")).toEqual([]);
  await expect(id(page, "fm-connect-agent-how")).toBeVisible();
});

test.describe("small phone", () => {
  test.use({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 1 });
  test("everything can be reached at 320 × 568", async ({ page }) => {
    await reachChoice(page);
    expect(await noSidewaysScroll(page)).toEqual({ overflow: 0, wide: [] });
    await id(page, "fm-connect-agent-skip").scrollIntoViewIfNeeded();
    await expect(id(page, "fm-connect-agent-skip")).toBeInViewport({ ratio: 1 });
    await openHow(page);
    expect(await noSidewaysScroll(page)).toEqual({ overflow: 0, wide: [] });
    await expect(page.getByRole("heading", { name: "How to connect" })).toBeInViewport();
    await id(page, "fm-connect-agent-continue").scrollIntoViewIfNeeded();
    await expect(id(page, "fm-connect-agent-continue")).toBeInViewport({ ratio: 1 });
  });
});

for (const language of ["de", "es", "fr", "hi", "it", "ja", "ko", "pt-BR", "zh-Hans"]) {
  test(`fits in ${language}`, async ({ page }) => {
    await reachChoice(page, language);
    await expect(id(page, "fm-connect-agent-yes")).not.toHaveText("Connect my AI agent");
    expect(await noSidewaysScroll(page)).toEqual({ overflow: 0, wide: [] });
    await settled(page);
    await shoot(page, `languages/${language}-choice`);
    await openHow(page);
    expect(await noSidewaysScroll(page)).toEqual({ overflow: 0, wide: [] });
    await shoot(page, `languages/${language}-how`);
  });
}
