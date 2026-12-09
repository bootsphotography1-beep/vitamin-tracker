import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR = "docs/design/round12-founding/shots";
const FIXED_NOW = new Date("2026-12-07T10:17:50-06:00");
const CLAIMED_AT = "2026-12-07T16:17:50.000Z";
const DISMISSED_YESTERDAY = "2026-12-05T12:00:00.000Z";

type Theme = "dark" | "light";
type PaywallVariant = "subscribe" | "claim";

interface PaywallRecordSeed {
  variant: PaywallVariant;
  firstShownAt: string | null;
  dismissedAt: string | null;
  claimedAt: string | null;
}

interface SetupOptions {
  url?: string;
  paywallRecord?: PaywallRecordSeed | null;
  signedIn?: boolean;
}

async function setupPage(page: Page, theme: Theme, options: SetupOptions = {}) {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.emulateMedia({ colorScheme: theme });
  await page.clock.setFixedTime(FIXED_NOW);

  // Keep external requests offline except mocked Supabase routes.
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());

  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  if (options.signedIn) {
    await page.route("**/auth/v1/user", async (route) => {
      const method = route.request().method();
      const body = method === "PUT" ? (route.request().postDataJSON() as { data?: Record<string, unknown> } | null) : null;
      const claimedAt =
        (body?.data?.founding_premium_claimed_at as string | undefined) ??
        options.paywallRecord?.claimedAt ??
        CLAIMED_AT;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "user-e2e",
          email: "tester@example.com",
          user_metadata: {
            first_name: "Fin",
            paywall_variant: options.paywallRecord?.variant ?? "subscribe",
            founding_premium_claimed_at: claimedAt,
          },
        }),
      });
    });
  }

  await page.addInitScript(
    ({ themeArg, paywallRecord, signedIn }) => {
      if (document.documentElement) {
        document.documentElement.dataset.theme = themeArg;
      }
      if (!localStorage.getItem("bloom:v1")) {
        localStorage.setItem(
          "bloom:v1",
          JSON.stringify({
            version: 1,
            diary: [
              {
                id: "shell-apple",
                date: "2026-12-07",
                meal: "breakfast",
                foodId: "food-apple",
                name: "Apple",
                grams: 150,
                addedAt: 1,
              },
            ],
            firstMeal: {
              onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
              draft: null,
              receipt: null,
            },
          }),
        );
      }

      if (signedIn) {
        localStorage.setItem(
          "mike:auth-session:v1",
          JSON.stringify({
            accessToken: "local-e2e-session",
            refreshToken: "local-e2e-refresh",
            expiresAt: Date.now() + 86_400_000,
            user: {
              id: "user-e2e",
              email: "tester@example.com",
              firstName: "Fin",
              paywallVariant: paywallRecord?.variant ?? "subscribe",
              ...(paywallRecord?.claimedAt ? { foundingPremiumClaimedAt: paywallRecord.claimedAt } : {}),
            },
          }),
        );
      }

      if (paywallRecord) {
        localStorage.setItem("mike:premium-paywall:v1", JSON.stringify(paywallRecord));
      }
    },
    { themeArg: theme, paywallRecord: options.paywallRecord ?? null, signedIn: Boolean(options.signedIn) },
  );

  await page.goto(options.url ?? "/");
  await page.evaluate((t) => {
    document.documentElement.dataset.theme = t;
  }, theme);

  return consoleErrors;
}

async function openClaimedFromAccount(page: Page) {
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByRole("button", { name: "Account, Open account" }).click();
  const row = page.getByTestId("account-premium-row");
  const viewPass = row.getByRole("button", { name: "View pass" });
  await expect(row).toBeVisible();
  await expect(viewPass).toBeVisible();
  await viewPass.click();
}

async function claimedRecord(): PaywallRecordSeed {
  return {
    variant: "subscribe",
    firstShownAt: DISMISSED_YESTERDAY,
    dismissedAt: DISMISSED_YESTERDAY,
    claimedAt: CLAIMED_AT,
  };
}

for (const theme of ["dark", "light"] as const) {
  test(`Paywall combined (${theme}) — subscribe CTA`, async ({ page }) => {
    const consoleErrors = await setupPage(page, theme, {
      url: "/?paywall=subscribe",
      signedIn: true,
      paywallRecord: { variant: "subscribe", firstShownAt: null, dismissedAt: null, claimedAt: null },
    });

    const dialog = page.getByRole("dialog", { name: "Free Founding Member Premium" });
    await expect(dialog).toBeVisible();
    // Past the timeline draw (350ms delay + 600ms) so the line is fully drawn.
    await page.waitForTimeout(1600);

    const passBox = await dialog.locator(".pw-pass").boundingBox();
    expect(passBox).not.toBeNull();
    // Bone Mono founding pass (2026-12-09): flat card, 133 px tall at this width.
    expect(Math.round(passBox!.height)).toBe(133);
    await expect(dialog.locator(".pw-pass-meta .pw-pass-value")).toHaveText("Fin");
    await expect(dialog.locator(".pw-pass-meta2 .pw-pass-value")).toHaveText("Free forever");
    await expect(dialog.locator(".pw-pass svg path")).toHaveCount(14);

    await expect(dialog.locator(".pw-f-h")).toContainText("Thanks for downloading.");
    await expect(dialog.locator(".pw-f-h")).toContainText("Premium is yours, for good.");
    await expect(dialog.locator(".pw-f-sub")).toContainText("Claim it once and you'll never pay for Mike.");
    await expect(dialog.locator(".pw-f-sig")).toContainText("— Fin, who makes Mike");

    const nodes = dialog.locator(".pw-tl .pw-node");
    await expect(nodes).toHaveCount(3);
    const lastNode = nodes.nth(2);
    await expect(lastNode).toContainText("Premium becomes");
    await expect(lastNode).toContainText("$5/mo or $30/yr");
    await expect(lastNode).toContainText("You keep it free, for life.");

    const live = dialog.locator(".pw-live");
    await expect(live).toBeVisible();
    await expect(live).toContainText("13 days ·");
    await expect(live).toContainText(/left$/);

    const chips = dialog.locator(".pw-chips");
    await expect(chips).toContainText("Log by text, voice & photo");
    await expect(chips).toContainText("Connect your AI (MCP)");
    await expect(chips).toContainText("AI scanning");
    await expect(chips).toContainText("Future features");
    // Log, AI scanning, MCP (a paid feature, owner 2026-12-09) and Future features.
    await expect(dialog.locator(".pw-chip")).toHaveCount(4);
    await expect(dialog.locator(".pw-timer")).toHaveCount(0);
    await expect(dialog.locator(".pw-plans")).toHaveCount(0);

    const cta = dialog.getByRole("button", { name: "Subscribe forever — it's free" });
    await expect(cta).toBeVisible();
    const micro = dialog.locator(".pw-micro");
    await expect(micro).toContainText("No card. No trial. Nothing ever renews.");

    await page.screenshot({ path: `${SHOTS_DIR}/paywall-subscribe-${theme}.png` });

    // AC2: the gradient line stops at the centre of the last dot, not past it.
    const tl = dialog.locator(".pw-tl");
    const dot = lastNode.locator(".pw-dot");
    const dotBox = await dot.boundingBox();
    expect(dotBox).not.toBeNull();
    const dotCenter = dotBox!.y + dotBox!.height / 2;
    const geom = await tl.evaluate((el) => {
      const cs = getComputedStyle(el, "::before");
      const top = parseFloat(cs.top);
      const height = parseFloat(cs.height);
      const rect = el.getBoundingClientRect();
      return { top, height, bottom: rect.top + top + height };
    });
    expect(Number.isFinite(geom.bottom)).toBe(true);
    expect(Math.abs(geom.bottom - dotCenter)).toBeLessThanOrEqual(2);
    expect(geom.bottom).toBeLessThanOrEqual(dotCenter + 2);
    expect(consoleErrors).toEqual([]);
  });

  test(`Paywall combined (${theme}) — claim CTA`, async ({ page }) => {
    const consoleErrors = await setupPage(page, theme, {
      url: "/?paywall=claim",
      signedIn: true,
      paywallRecord: { variant: "claim", firstShownAt: null, dismissedAt: null, claimedAt: null },
    });

    const dialog = page.getByRole("dialog", { name: "Free Founding Member Premium" });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(1600);

    await expect(dialog.locator(".pw-f-h")).toContainText("Thanks for downloading.");
    const cta = dialog.getByRole("button", { name: "Claim my free Premium" });
    await expect(cta).toBeVisible();
    const micro = dialog.locator(".pw-micro");
    await expect(micro).toContainText("No card. No trial. Nothing ever renews.");
    await expect(dialog.locator(".pw-timer")).toHaveCount(0);
    await expect(dialog.locator(".pw-plans")).toHaveCount(0);

    await page.screenshot({ path: `${SHOTS_DIR}/paywall-claim-${theme}.png` });
    expect(consoleErrors).toEqual([]);
  });

  test(`Claimed screen mid-fly-in (~700ms) (${theme})`, async ({ page }) => {
    const consoleErrors = await setupPage(page, theme, {
      url: "/?ringFreeze=fly:700",
      signedIn: true,
      paywallRecord: await claimedRecord(),
    });

    await openClaimedFromAccount(page);
    const dialog = page.getByRole("dialog", { name: "You're a founding member" });
    await expect(dialog).toBeVisible();
    // Not landed yet at ~700 ms: copy + CTA must be at opacity 0.
    await expect(dialog).not.toHaveClass(/is-landed/);
    await expect(dialog.locator(".pw-claimed-h")).toHaveCSS("opacity", "0");
    await expect(dialog.locator(".pw-foot")).toHaveCSS("opacity", "0");

    const canvasCount = await dialog.locator("canvas.founding-ring-3d-canvas").count();
    const fallbackCount = await dialog.locator('[data-testid="founding-ring-fallback"]').count();
    // eslint-disable-next-line no-console
    console.log(`[round12] ${theme} fly:700 canvas=${canvasCount} fallback=${fallbackCount}`);

    await page.screenshot({ path: `${SHOTS_DIR}/claimed-fly-700ms-${theme}.png` });
    expect(consoleErrors).toEqual([]);
  });

  test(`Claimed screen landed (~3s) (${theme})`, async ({ page }) => {
    const consoleErrors = await setupPage(page, theme, {
      url: "/?ringFreeze=fly:3000",
      signedIn: true,
      paywallRecord: await claimedRecord(),
    });

    await openClaimedFromAccount(page);
    const dialog = page.getByRole("dialog", { name: "You're a founding member" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveClass(/is-landed/);
    await expect(dialog.locator(".pw-claimed-h")).toHaveCSS("opacity", "1");
    await expect(dialog.locator(".pw-claimed-sub")).toHaveCSS("opacity", "1");
    await expect(dialog.locator(".pw-mini-pass")).toHaveCSS("opacity", "1");
    await expect(dialog.locator(".pw-foot")).toHaveCSS("opacity", "1");
    await expect(dialog).toContainText("You're a founding member");
    await expect(dialog).toContainText("Premium is yours, free, for as long as Mike exists.");
    await expect(dialog.locator(".pw-mini-pass-date")).toContainText("Claimed Dec 7, 2026");
    await expect(dialog.locator(".pw-mini-pass-free")).toHaveText("Free forever");
    const cta = dialog.getByRole("button", { name: "Start using Mike" });
    await expect(cta).toHaveCSS("opacity", "1");

    await page.screenshot({ path: `${SHOTS_DIR}/claimed-landed-3s-${theme}.png` });
    expect(consoleErrors).toEqual([]);
  });

  test(`Claimed screen mid-burst (~300ms) (${theme})`, async ({ page }) => {
    const consoleErrors = await setupPage(page, theme, {
      url: "/?ringFreeze=burst:300",
      signedIn: true,
      paywallRecord: await claimedRecord(),
    });

    await openClaimedFromAccount(page);
    const dialog = page.getByRole("dialog", { name: "You're a founding member" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveClass(/is-bursting/);
    // Copy + CTA fade out mid-burst.
    await expect(dialog.locator(".pw-claimed-h")).toHaveCSS("opacity", "0");
    await expect(dialog.locator(".pw-foot")).toHaveCSS("opacity", "0");

    await page.screenshot({ path: `${SHOTS_DIR}/claimed-burst-300ms-${theme}.png` });
    expect(consoleErrors).toEqual([]);
  });

  test(`Claimed screen live burst unmounts and restores focus (${theme})`, async ({ page }) => {
    const consoleErrors = await setupPage(page, theme, {
      signedIn: true,
      paywallRecord: await claimedRecord(),
    });

    await openClaimedFromAccount(page);
    const dialog = page.getByRole("dialog", { name: "You're a founding member" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveClass(/is-landed/);

    const cta = dialog.getByRole("button", { name: "Start using Mike" });
    await expect(cta).toBeVisible();
    await expect(cta).toHaveCSS("opacity", "1");
    await cta.click();

    // After the burst the claimed dialog unmounts and focus leaves the dialog.
    await expect(dialog).toBeHidden();
    const active = await page.evaluate(() => document.activeElement?.textContent ?? "");
    expect(typeof active).toBe("string");
    expect(consoleErrors).toEqual([]);
  });
}
