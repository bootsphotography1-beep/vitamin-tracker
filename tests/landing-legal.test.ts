import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const LANDING = path.resolve(process.cwd(), "landing");
const read = (file: string) => fs.readFileSync(path.join(LANDING, file), "utf8");

describe("landing/ privacy and support pages", () => {
  const privacy = read("privacy.html");
  const support = read("support.html");
  const index = read("index.html");

  it("ships both documents with the expected titles and stylesheets", () => {
    expect(privacy).toContain("<title>Privacy Policy");
    expect(support).toContain("<title>Support");
    for (const html of [privacy, support]) {
      expect(html).toContain('href="./styles.css"');
      expect(html).toContain('href="./legal.css"');
      expect(html).not.toMatch(/<script\b/i);
    }
    expect(privacy).toContain("Effective 3 December 2026");
  });

  it("uses the placeholder contact link, never a real address", () => {
    for (const html of [privacy, support]) {
      expect(html).toContain('<a data-contact href="mailto:support@example.com">Contact support</a>');
      expect(html).toContain("TODO owner email");
      expect(html.match(/mailto:[^"]+/g)).toEqual(["mailto:support@example.com"]);
    }
  });

  it("says plainly that in-app account deletion does not exist yet", () => {
    expect(privacy).toMatch(/does not have a delete-account button yet/i);
    expect(support).toMatch(/does not have a delete-account button yet/i);
  });

  it("links to both pages from the landing footer area", () => {
    expect(index).toContain('href="/privacy"');
    expect(index).toContain('href="/support"');
  });

  it("has no catch-all that would swallow the extensionless paths", () => {
    expect(fs.existsSync(path.join(LANDING, "_redirects"))).toBe(false);
    expect(read("_headers")).not.toMatch(/\/privacy|\/support/);
  });
});
