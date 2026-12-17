import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { SigninScreen } from "../src/components/SigninScreen";
import { PRIVACY_POLICY_URL } from "../src/lib/aiConsent";
import { TERMS_URL } from "../src/lib/legalLinks";

/* Onboarding Create account carries one quiet "Terms and Privacy policy" line under the sign-up buttons.
 * It reuses the privacy policy constant; Terms is the single TERMS_URL constant. "Skip for now" stays. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | undefined;

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(
    createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, node))),
  ));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe("Create account legal line", () => {
  it("shows one sentence-case line with both links and keeps Skip for now", () => {
    const host = mount(createElement(SigninScreen, { initialMode: "signup", onboarding: true, onContinueAsGuest: vi.fn() }));
    const line = host.querySelector('[data-testid="signin-legal"]');
    expect(line).not.toBeNull();
    expect(line?.textContent).toBe("By continuing you agree to the Terms and Privacy policy.");
    expect(host.querySelectorAll('[data-testid="signin-legal"]')).toHaveLength(1);

    const terms = host.querySelector<HTMLAnchorElement>('[data-testid="signin-terms-link"]');
    const privacy = host.querySelector<HTMLAnchorElement>('[data-testid="signin-privacy-link"]');
    expect(terms?.textContent).toBe("Terms");
    expect(terms?.getAttribute("href")).toBe(TERMS_URL);
    expect(privacy?.textContent).toBe("Privacy policy");
    expect(privacy?.getAttribute("href")).toBe(PRIVACY_POLICY_URL);
    for (const link of [terms, privacy]) {
      expect(link?.getAttribute("target")).toBe("_blank");
      expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    }

    expect(host.querySelector('[data-testid="signin-skip-account"]')?.textContent).toBe("Skip for now");
  });

  it("does not add the line outside onboarding", () => {
    const host = mount(createElement(SigninScreen, { initialMode: "signup" }));
    expect(host.querySelector('[data-testid="signin-legal"]')).toBeNull();
  });

  it("uses Apple's standard EULA until Mike has its own terms page", () => {
    expect(TERMS_URL).toBe("https://www.apple.com/legal/internet-services/itunes/dev/stdeula/");
  });
});
