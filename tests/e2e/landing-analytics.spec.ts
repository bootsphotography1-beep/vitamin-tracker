import { expect, test, type BrowserContext } from "@playwright/test";
import zlib from "node:zlib";
import { landing, openStory, scrollToProgress } from "./landing-story";

/*
 * The landing page's analytics (landing/analytics.js): where visitors leave the story.
 * Analytics is switched on here as it is for a visitor on iPhone Safari, but config.js is swapped for
 * one with a test key whose host is a stand-in on the test server, so nothing can reach PostHog.
 */

const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const BEATS = ["food", "chat", "nutrients", "ring", "fill", "mike", "signup"];

type Sent = { event: string; properties: Record<string, unknown>; raw: string };

/* What posthog-js sent: one event or a batch, as JSON, gzip or base64 form data. */
function decode(url: string, body: Buffer | null): Sent[] {
  if (!body?.length) return [];
  const compression = new URL(url).searchParams.get("compression");
  let text = body[0] === 0x1f && body[1] === 0x8b ? zlib.gunzipSync(body).toString("utf8") : body.toString("utf8");
  if (text.startsWith("data=")) {
    const value = decodeURIComponent(text.slice(5).split("&")[0].replace(/\+/g, " "));
    text = compression === "base64" || !/^[[{]/.test(value) ? Buffer.from(value, "base64").toString("utf8") : value;
  }
  const parsed = JSON.parse(text);
  const list: Array<{ event: string; properties?: Record<string, unknown> }> = Array.isArray(parsed) ? parsed : Array.isArray(parsed.batch) ? parsed.batch : [parsed];
  return list.map((e) => ({ event: e.event, properties: e.properties ?? {}, raw: JSON.stringify(e) }));
}

async function recordAnalytics(context: BrowserContext) {
  const sent: Sent[] = [];
  // A real visitor's browser: not driven by automation, and (like Safari) no user-agent brand list.
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
    Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => undefined, configurable: true });
  });
  await context.route("**/landing/config.js*", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.MIKE_BETA_CONFIG = { endpoint: location.origin + "/__signup", posthogKey: "phc_landingTest123", posthogHost: location.origin + "/__posthog", testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664" };`,
  }));
  await context.route("**/__posthog/**", async (route) => {
    const request = route.request();
    sent.push(...decode(request.url(), request.postDataBuffer()));
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"status":1}' });
  });
  return sent;
}

const named = (sent: Sent[], event: string) => sent.filter((e) => e.event === event);

test.describe("analytics, as on a visitor's iPhone", () => {
  test.use({ userAgent: IPHONE_SAFARI });

  test("reports the load, every beat once and in order, and how far the visit got when it leaves", async ({ page, context }) => {
    const sent = await recordAnalytics(context);
    await openStory(page);
    for (const p of [0.16, 0.3, 0.44, 0.6, 0.8, 1]) await scrollToProgress(page, p);
    await expect.poll(() => named(sent, "story_beat_reached").length).toBe(7);

    const beats = named(sent, "story_beat_reached");
    expect(beats.map((e) => e.properties.beat_name)).toEqual(BEATS);
    expect(beats.map((e) => e.properties.beat)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // each beat event already counts itself as the furthest point reached
    expect(beats.map((e) => e.properties.story_furthest_beat_name)).toEqual(BEATS);
    expect(beats[5].properties.beat_caption).toBe("Meet Mike.");

    const ready = named(sent, "story_ready");
    expect(ready).toHaveLength(1);
    expect(ready[0].properties.story_mode).toBe("3d");
    expect(ready[0].properties.load_ms).toBeGreaterThan(0);

    // leaving: PostHog's page-leave event carries the furthest beat (sent as a beacon on pagehide)
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
    await expect.poll(() => named(sent, "$pageleave")[0]?.properties.story_furthest_beat_name).toBe("signup");
    expect(named(sent, "$pageview")).toHaveLength(1);

    // nothing about the visit is kept on the device, and no person profiles are made
    expect(await page.evaluate(() => document.cookie)).toBe("");
    expect(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /^ph_|posthog/i.test(k)))).toEqual([]);
    for (const e of sent) expect(e.properties.$process_person_profile).toBe(false);
  });

  test("the signup reports each step but never the email address", async ({ page, context }) => {
    const sent = await recordAnalytics(context);
    await context.route("**/__signup", (route) => route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true, mode: "instant", alreadySignedUp: false, testflightUrl: "https://testflight.apple.com/join/TEST1234", email: "visitor@example.com" }),
    }));
    await context.route("https://apps.apple.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>TestFlight</title>" }));
    await openStory(page);
    await scrollToProgress(page, 1);

    const email = page.getByLabel("Email address");
    await email.fill("not-an-email");
    await page.getByRole("button", { name: "Join TestFlight" }).click();
    await email.fill("visitor@example.com");
    await page.getByRole("button", { name: "Join TestFlight" }).click();

    // on the list: one button to install TestFlight, and never the beta's join link
    await expect(page.getByText("You’re on the list.")).toBeVisible();
    await expect(page.getByText("We’ll let you know when the first public beta is available.")).toBeVisible();
    await expect(page.locator('a[href*="testflight.apple.com"]')).toHaveCount(0);
    const install = page.getByRole("link", { name: "Install TestFlight" });
    await expect(install).toHaveAttribute("href", "https://apps.apple.com/app/testflight/id899247664");
    const [store] = await Promise.all([context.waitForEvent("page"), install.click()]);
    await store.close();

    await expect.poll(() => named(sent, "beta_testflight_install_clicked").length).toBe(1);
    expect(named(sent, "beta_signup_started")).toHaveLength(1);
    expect(named(sent, "beta_signup_failed").map((e) => e.properties.reason)).toEqual(["invalid_email"]);
    expect(named(sent, "beta_signup_unlocked")[0].properties).toMatchObject({ mode: "instant", already_signed_up: false, beta_signed_up: true });
    for (const e of sent) {
      expect(e.raw).not.toContain("visitor@example.com");
      expect(e.raw).not.toContain("not-an-email");
    }
  });

  test("the skip link counts as a jump to the signup, not as seeing every beat", async ({ page, context }) => {
    const sent = await recordAnalytics(context);
    await openStory(page);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Email address")).toBeFocused();
    await expect.poll(() => named(sent, "story_beat_reached").map((e) => e.properties.beat_name)).toEqual(["food", "signup"]);
    expect(named(sent, "story_skipped_to_signup").map((e) => e.properties.from_beat)).toEqual([1]);
  });

  test("the plain page (reduced motion) reports its beats as they scroll into view", async ({ page, context }) => {
    const sent = await recordAnalytics(context);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(landing);
    await expect.poll(() => named(sent, "story_ready")[0]?.properties).toMatchObject({ story_mode: "static", static_reason: "reduced_motion" });
    await expect.poll(() => named(sent, "story_beat_reached").map((e) => e.properties.beat)).toEqual([1]);
    await page.getByRole("button", { name: "Join TestFlight" }).scrollIntoViewIfNeeded();
    await expect.poll(() => named(sent, "story_beat_reached").map((e) => e.properties.beat)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

test("test runs never load or send analytics", async ({ page }) => {
  // the real config.js and key, in an automated browser: analytics stays off
  const calls: string[] = [];
  page.on("request", (request) => { if (/posthog/i.test(request.url())) calls.push(request.url()); });
  await openStory(page);
  await scrollToProgress(page, 0.5);
  expect(await page.evaluate(() => (window as unknown as { mikeAnalytics?: { enabled: boolean } }).mikeAnalytics?.enabled)).toBe(false);
  expect(calls).toEqual([]);
});
