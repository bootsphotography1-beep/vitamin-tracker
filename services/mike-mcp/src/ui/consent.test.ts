import { describe, expect, it } from "vitest";
import { escapeHtml, safeHref } from "./html";
import { renderConsentPage, renderDonePage, renderErrorPage } from "./consent";

const base = {
  clientName: "Claude",
  scopes: ["diary:write", "diary:read"] as Array<"diary:read" | "diary:write">,
  csrf: "csrf-token",
  state: "state-123",
  providers: { apple: "/auth/apple?s=1", google: "/auth/google?s=1" },
  approveAction: "/auth/approve",
  returnTo: "claude.ai",
  emailStartAction: "/auth/email/start",
  emailVerifyAction: "/auth/email/verify",
  step: "choose" as const,
};

describe("code step carries the email to verify", () => {
  it("posts the email back with the code", () => {
    const html = renderConsentPage({ clientName: "Claude", scopes: ["diary:write"], csrf: "c", state: "s", providers: { apple: "/a", google: "/g" }, approveAction: "/authorize", returnTo: "claude.ai", emailStartAction: "/authorize/email/start", emailVerifyAction: "/authorize/email/verify", email: "a&b@example.com", step: "code" });
    expect(html).toContain('<input type="hidden" name="email" value="a&amp;b@example.com">');
  });
});

describe("escapeHtml", () => {
  it("escapes the five HTML-significant characters", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("escapes ampersands before other entities so nothing is double-decoded", () => {
    expect(escapeHtml("&lt;script&gt;")).toBe("&amp;lt;script&amp;gt;");
  });

  it("leaves ordinary text untouched", () => {
    expect(escapeHtml("Claude Desktop 1.2 — café")).toBe("Claude Desktop 1.2 — café");
  });

  it("neutralises a script injection attempt", () => {
    const out = escapeHtml(`"><script>alert(1)</script>`);
    expect(out).not.toContain("<script>");
    expect(out).not.toContain('"');
  });
});

describe("safeHref", () => {
  it("allows https and relative links", () => {
    expect(safeHref("https://appleid.apple.com/auth")).toBe("https://appleid.apple.com/auth");
    expect(safeHref("/auth/google?s=1")).toBe("/auth/google?s=1");
  });

  it("blocks javascript: and data: URLs", () => {
    expect(safeHref("javascript:alert(1)")).toBe("#");
    expect(safeHref("  JavaScript:alert(1)")).toBe("#");
    expect(safeHref("data:text/html,hi")).toBe("#");
  });
});

describe("renderConsentPage", () => {
  it("escapes the client name in the heading", () => {
    const html = renderConsentPage({ ...base, clientName: `<img src=x onerror="alert(1)">` });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("choose step offers Apple, Google and an email form posting csrf and state", () => {
    const html = renderConsentPage(base);
    expect(html).toContain("Connect Claude to Mike");
    expect(html).toContain('href="/auth/apple?s=1"');
    expect(html).toContain("Continue with Apple");
    expect(html).toContain('href="/auth/google?s=1"');
    expect(html).toContain("Continue with Google");
    expect(html).toContain('method="post" action="/auth/email/start"');
    expect(html).toContain('name="email"');
    expect(html).toContain('name="csrf" value="csrf-token"');
    expect(html).toContain('name="state" value="state-123"');
  });

  it("code step posts a 6-digit code to the verify action", () => {
    const html = renderConsentPage({ ...base, step: "code", email: "a@b.co" });
    expect(html).toContain('action="/auth/email/verify"');
    expect(html).toContain('name="code"');
    // Supabase sends 6 to 10 digits (this project: 8), so the field takes any of them.
    expect(html).toContain('pattern="[0-9]{6,10}"');
    expect(html).toContain("a@b.co");
  });

  it("approve step shows the user email, plain-word scopes and Allow/Cancel decisions", () => {
    const html = renderConsentPage({ ...base, step: "approve", userEmail: "fin@example.com" });
    expect(html).toContain("fin@example.com");
    expect(html).toContain("Log food");
    expect(html).toContain("See the food you’ve logged and your targets");
    expect(html).toContain("claude.ai");
    expect(html).toContain('name="decision" value="approve"');
    expect(html).toContain('name="decision" value="deny"');
  });

  it("approve step shows workout scopes in plain words only when the client asked for them", () => {
    const html = renderConsentPage({ ...base, step: "approve", scopes: ["workout:read", "workout:write"] });
    expect(html).toContain("Only what you save to your account or share in Mike");
    expect(html).toContain('form="grant" type="checkbox" name="scope" value="workout:read">');
    expect(html).toContain('form="grant" type="checkbox" name="scope" value="workout:write">');
    expect(html).toContain("Suggest workouts");
    expect(html).not.toContain("Log food");
  });

  it("every form on every step names where it posts, so no step depends on the address it is served from", () => {
    for (const step of ["choose", "code", "approve"] as const) {
      const forms = renderConsentPage({ ...base, step }).match(/<form\b[^>]*>/g)!;
      expect(forms.length).toBeGreaterThan(0);
      for (const form of forms) expect(form, step).toMatch(/ action="\/auth\/[a-z/]+"/);
    }
  });

  it("approve step drops unknown scopes", () => {
    const html = renderConsentPage({
      ...base,
      step: "approve",
      scopes: ["diary:write", "admin:everything" as "diary:read"],
    });
    expect(html).not.toContain("admin:everything");
    expect(html).toContain("Log food");
  });

  it("shows an error message escaped and with role=alert", () => {
    const html = renderConsentPage({ ...base, error: "Code <expired>" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Code &lt;expired&gt;");
  });

  it("never includes external scripts and uses no script tags", () => {
    for (const step of ["choose", "code", "approve"] as const) {
      const html = renderConsentPage({ ...base, step, userEmail: "x@y.z", email: "x@y.z" });
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<script[^>]+src=/i);
    }
  });
});

describe("renderDonePage and renderErrorPage", () => {
  it("done page says the connection worked", () => {
    expect(renderDonePage()).toContain("You’re connected");
  });

  it("error page escapes the message", () => {
    const html = renderErrorPage({ message: "<b>bad</b>" });
    expect(html).toContain("&lt;b&gt;bad&lt;/b&gt;");
    expect(html).not.toContain("<b>bad</b>");
  });
});
