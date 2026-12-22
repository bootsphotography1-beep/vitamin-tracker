import { describe, expect, it } from "vitest";
import { signinMethods } from "../src/oauth/authorize";
import { renderConsentPage } from "../src/ui/consent";

const base = {
  clientName: "Claude",
  scopes: ["diary:write" as const],
  csrf: "c".repeat(24),
  state: "s".repeat(24),
  providers: { apple: "https://mcp.test/authorize/provider/apple", google: "https://mcp.test/authorize/provider/google" },
  approveAction: "/authorize", returnTo: "claude.ai", emailStartAction: "https://mcp.test/authorize/email/start",
  emailVerifyAction: "https://mcp.test/authorize/email/verify",
  step: "choose" as const,
};

describe("SIGNIN_METHODS", () => {
  it("defaults to all three when unset, empty or unrecognised", () => {
    for (const value of [undefined, "", " , ", "facebook"]) {
      expect([...signinMethods({ SIGNIN_METHODS: value })].sort()).toEqual(["apple", "email", "google"]);
    }
  });

  it("keeps only the listed options, in any case and spacing", () => {
    expect([...signinMethods({ SIGNIN_METHODS: " Google " })]).toEqual(["google"]);
    expect([...signinMethods({ SIGNIN_METHODS: "google,email" })].sort()).toEqual(["email", "google"]);
  });

  it("shows only Google when only Google is on: no Apple button, no email form, no divider", () => {
    const html = renderConsentPage({ ...base, methods: ["google"] });
    expect(html).toContain("Continue with Google");
    expect(html).not.toContain("Continue with Apple");
    expect(html).not.toContain("Continue with email");
    expect(html).not.toContain('class="divider"');
  });

  it("shows everything when methods are omitted", () => {
    const html = renderConsentPage(base);
    expect(html).toContain("Continue with Apple");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Continue with email");
    expect(html).toContain('class="divider"');
  });
});
