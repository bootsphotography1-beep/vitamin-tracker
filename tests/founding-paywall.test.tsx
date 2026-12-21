// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoundingPaywall } from "../src/components/premium/FoundingPaywall";
import * as haptics from "../src/lib/haptics";
import {
  PAYWALL_CTA_LABELS,
  PREMIUM_BENEFITS,
  PREMIUM_OFFER_DEADLINE_MS, OFFER_CLOSES_MS,
  PREMIUM_PRICES,
} from "../src/lib/premiumOffer";

let container: HTMLDivElement;
let root: Root;

function renderPaywall(props: Partial<Parameters<typeof FoundingPaywall>[0]> = {}) {
  const defaultProps: Parameters<typeof FoundingPaywall>[0] = {
    open: true,
    variant: "subscribe",
    nowOverride: Date.parse("2026-12-07T08:17:51-08:00"),
    onClaim: vi.fn(),
    onDismiss: vi.fn(),
    ...props,
  };
  act(() => {
    root.render(<FoundingPaywall {...defaultProps} />);
  });
  return defaultProps;
}

describe("FoundingPaywall", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("renders prototype frame 1 top to bottom with prices from PREMIUM_PRICES", () => {
    renderPaywall({ firstName: "Fin" });
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const text = dialog.textContent ?? "";

    // Pass card, headline, sub-line, signature.
    expect(text).toContain("Mike");
    expect(text).toContain("Founding member");
    expect(text).toContain("Member");
    expect(text).toContain("Fin");
    expect(text).toContain("Premium");
    expect(text).toContain("Free forever");
    expect(text).toContain("Thanks for downloading.");
    expect(text).toContain("Premium is yours, for good.");
    expect(text).toContain("Claim it once and you'll never pay for Mike.");
    expect(text).toContain("— Fin, who makes Mike");

    // Three timeline nodes; node 3 quotes the configured prices, set in ink via <em>.
    const nodes = dialog.querySelectorAll(".pw-tl .pw-node");
    expect(nodes).toHaveLength(3);
    expect(nodes[0].textContent).toContain("Claim Premium. No card, no trial, nothing to cancel.");
    expect(nodes[1].textContent).toContain("Dec 20, 11:59 PM PT");
    expect(nodes[1].textContent).toContain("Claiming closes.");
    expect(nodes[2].textContent).toContain("Dec 21 onward");
    const priceEm = nodes[2].querySelector("em")!;
    expect(priceEm).not.toBeNull();
    expect(priceEm.textContent).toBe(`${PREMIUM_PRICES.monthly} or ${PREMIUM_PRICES.yearly}`);
    expect(priceEm.textContent).toBe("$5/mo or $30/yr");
    expect(nodes[2].textContent).toContain(
      `Premium becomes ${PREMIUM_PRICES.monthly} or ${PREMIUM_PRICES.yearly} for new people. You keep it free, for life.`,
    );

    // Three chips, then CTA and microcopy.
    const chips = Array.from(dialog.querySelectorAll(".pw-chip")).map((chip) => chip.textContent?.trim());
    expect(chips).toEqual(["Log by text, voice & photo", "AI scanning", "Connect your AI (MCP)", "Future features"]);
    for (const benefit of PREMIUM_BENEFITS.slice(0, 3)) {
      expect(text).toContain(benefit.shortLabel ?? benefit.label);
    }
    expect(text).toContain("No card. No trial. Nothing ever renews.");

    // Variant A's countdown tiles, 2x2 grid and plan rows are gone.
    expect(dialog.querySelector(".pw-timer, .pw-stack, .pw-plans, .pw-plan")).toBeNull();
    expect(text).not.toContain("ENDS DEC 20");
    expect(text).not.toContain("$0 forever");
    expect(text).not.toContain("Claim before Dec 20");

    // 14-segment ring.
    expect(dialog.querySelectorAll(".pw-pass svg path")).toHaveLength(14);
  });

  it("shows the countdown only as the timeline's amber live pill", () => {
    renderPaywall({ nowOverride: Date.parse("2026-12-07T08:17:51-08:00") });
    const live = container.querySelector(".pw-live")!;
    expect(live).not.toBeNull();
    expect(live.getAttribute("aria-hidden")).toBe("true");
    // The offer now closes at 9:00 PM Central (7:00 PM Pacific) on Dec 20.
    expect(live.textContent).toBe("13 days · 10:42:09 left");
    const sr = container.querySelector('[aria-live="polite"]')!;
    expect(sr).not.toBeNull();
    expect(sr.textContent).toContain("Claim closes in");
    expect(sr.textContent).not.toMatch(/\bseconds?\b/);

    const lastDayMs = OFFER_CLOSES_MS - (5 * 3600 + 12 * 60 + 9) * 1000;
    renderPaywall({ nowOverride: lastDayMs });
    expect(container.querySelector(".pw-live")?.textContent).toBe("Last day · 05:12:09");
  });

  it("changes only the CTA text between variants", () => {
    renderPaywall({ variant: "subscribe" });
    let cta = container.querySelector<HTMLButtonElement>("button.pw-cta")!;
    expect(cta.textContent).toBe(PAYWALL_CTA_LABELS.subscribe);
    expect(cta.textContent).toBe("Subscribe forever — it's free");
    const subscribeText = container.querySelector('[role="dialog"]')!.textContent!;

    renderPaywall({ variant: "claim" });
    cta = container.querySelector<HTMLButtonElement>("button.pw-cta")!;
    expect(cta.textContent).toBe(PAYWALL_CTA_LABELS.claim);
    expect(cta.textContent).toBe("Claim my free Premium");
    const claimText = container.querySelector('[role="dialog"]')!.textContent!;

    expect(subscribeText.replace(PAYWALL_CTA_LABELS.subscribe, "")).toBe(
      claimText.replace(PAYWALL_CTA_LABELS.claim, ""),
    );
  });

  it("measures the timeline's final-dot centre into --pw-tl-last", () => {
    renderPaywall();
    const timeline = container.querySelector<HTMLElement>(".pw-tl")!;
    // happy-dom reports offsetHeight 0; the measurement is clamped to 0px.
    expect(timeline.style.getPropertyValue("--pw-tl-last")).toBe("0px");
  });

  it("re-measures --pw-tl-last when open flips from false to true", () => {
    const mockedHeight = 65;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("pw-node") && this.nextElementSibling === null) {
        return mockedHeight;
      }
      return 0;
    });

    renderPaywall({ open: false });
    expect(container.querySelector(".pw-tl")).toBeNull();

    renderPaywall({ open: true });
    const timeline = container.querySelector<HTMLElement>(".pw-tl")!;
    expect(timeline).not.toBeNull();
    expect(timeline.style.getPropertyValue("--pw-tl-last")).toBe(`${mockedHeight - 14}px`);
  });

  it("keeps the gradient line bounded in CSS and static under reduced motion", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/premium-paywall.css"), "utf8");
    expect(css).toContain("height: calc(100% - 14px - var(--pw-tl-last, 74px))");
    expect(css).toContain("animation: pw-tl-draw 600ms 350ms cubic-bezier(0.2, 0.8, 0.2, 1) both;");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.pw-tl::before\s*\{[^}]*animation: none;[^}]*transform: none;/);
  });

  it("meets accessibility, dismiss gestures, focus trap, CTA haptic, and focus restoration", () => {
    const opener = document.createElement("button");
    opener.textContent = "Open";
    document.body.appendChild(opener);
    opener.focus();

    const hapticSpy = vi.spyOn(haptics, "haptic");
    const onClaim = vi.fn();
    const onDismiss = vi.fn();
    renderPaywall({ onClaim, onDismiss });

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Free Founding Member Premium");

    const cta = dialog.querySelector<HTMLButtonElement>("button.pw-cta")!;
    expect(cta.type).toBe("button");
    act(() => cta.click());
    expect(onClaim).toHaveBeenCalledTimes(1);
    expect(hapticSpy).toHaveBeenCalledWith("light");

    const closeBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    act(() => closeBtn.click());
    expect(onDismiss).toHaveBeenCalledWith("close");

    cta.focus();
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    });
    expect(document.activeElement).toBe(closeBtn);
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }));
    });
    expect(document.activeElement).toBe(cta);

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onDismiss).toHaveBeenCalledWith("escape");

    act(() => {
      dialog.dispatchEvent(
        new TouchEvent("touchstart", {
          bubbles: true,
          touches: [{ identifier: 1, clientX: 100, clientY: 100 } as Touch],
        }),
      );
      dialog.dispatchEvent(
        new TouchEvent("touchmove", {
          bubbles: true,
          touches: [{ identifier: 1, clientX: 100, clientY: 195 } as Touch],
        }),
      );
      dialog.dispatchEvent(
        new TouchEvent("touchend", {
          bubbles: true,
          changedTouches: [{ identifier: 1, clientX: 100, clientY: 195 } as Touch],
        }),
      );
    });
    expect(onDismiss).toHaveBeenCalledWith("swipe");

    renderPaywall({ open: false, onClaim, onDismiss });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("returns focus to Today's main container when an auto-shown paywall has no opener", () => {
    const main = document.createElement("main");
    document.body.appendChild(main);
    (document.activeElement as HTMLElement | null)?.blur();

    renderPaywall();
    const closeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    act(() => closeBtn.click());
    renderPaywall({ open: false });

    expect(document.activeElement).toBe(main);
    expect(main.tabIndex).toBe(-1);
  });
});
