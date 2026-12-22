import { describe, expect, it } from "vitest";
import { ALL_SCOPES, DEFAULT_SCOPES } from "../src/env";
import { cleanScopes } from "../src/oauth/authorize";
import { renderConsentPage } from "../src/ui/consent";

describe("workout consent scopes are explicit and opt-in", () => {
  it("defaults to the diary only when the client omits scope", () => {
    expect(DEFAULT_SCOPES).toEqual(["diary:read", "diary:write"]);
    expect(DEFAULT_SCOPES).not.toContain("workout:read");
    expect(DEFAULT_SCOPES).not.toContain("workout:write");
    for (const requested of [undefined, []]) {
      expect(cleanScopes(requested as string[] | undefined), JSON.stringify(requested)).toEqual(["diary:read", "diary:write"]);
    }
  });

  it("does not grant diary permissions for unknown scopes", () => {
    expect(cleanScopes(["admin:everything"])).toEqual([]);
  });

  it("grants workout scopes only when the client explicitly requests them, without adding diary defaults", () => {
    expect(cleanScopes(["workout:read"])).toEqual(["workout:read"]);
    expect(cleanScopes(["workout:write"])).toEqual(["workout:write"]);
    expect(cleanScopes(["diary:read", "workout:write", "workout:write"])).toEqual(["diary:read", "workout:write"]);
    expect(cleanScopes([...ALL_SCOPES])).toEqual(["diary:read", "diary:write", "workout:read", "workout:write"]);
  });

  it("the consent page names both workout permissions when they are requested", () => {
    const html = renderConsentPage({
      clientName: "Claude",
      scopes: ["diary:read", "workout:read", "workout:write"],
      csrf: "c".repeat(24),
      state: "s".repeat(24),
      providers: { apple: "/a", google: "/g" },
      approveAction: "/authorize", returnTo: "claude.ai", emailStartAction: "/authorize/email/start",
      emailVerifyAction: "/authorize/email/verify",
      step: "approve",
      userEmail: "sam@example.test",
    });
    expect(html).toContain("See today’s food and your targets");
    expect(html).toContain("Only the summary you choose to share");
    expect(html).toContain("Suggest workouts");
  });
});
