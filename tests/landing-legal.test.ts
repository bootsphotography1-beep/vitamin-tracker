import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const LANDING = path.resolve(process.cwd(), "landing");
const read = (file: string) => fs.readFileSync(path.join(LANDING, file), "utf8");

describe("landing/ privacy and support pages", () => {
  const privacy = read("privacy.html");

  it("says meal photos are uploaded to Gemini for Pro photo logging, and how long they are kept", () => {
    expect(privacy).toContain("your meal photo is uploaded for AI analysis");
    expect(privacy).toMatch(/Mike Pro or are a founding member[^<]*uploaded for AI analysis by Google’s Gemini API/);
    expect(privacy).toMatch(/Mike’s server does not save the photo/);
    expect(privacy).toMatch(/currently gives as 55 days/);
    expect(privacy).not.toContain("The photo is not uploaded, stored or shared");
  });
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
    expect(privacy).toContain("Effective 1 January 2027");
  });

  it("links the owner's support address and nothing else", () => {
    for (const html of [privacy, support]) {
      expect(html).not.toContain("TODO owner email");
      expect(html.match(/mailto:[^"]+/g)).toEqual(["mailto:bootsphotography1@gmail.com"]);
    }
  });

  it("describes in-app account deletion and signed-in backup", () => {
    for (const html of [privacy, support]) {
      expect(html).not.toMatch(/does not have a delete-account button/i);
      expect(html).toMatch(/Delete account/);
      expect(html).not.toMatch(/In this version/);
    }
    expect(privacy).toMatch(/keeps them in sync on every device you sign in on/);
    expect(privacy).toMatch(/Nothing is added unless you choose Add/);
  });

  it("links to both pages from the landing footer area", () => {
    expect(index).toContain('href="/privacy"');
    expect(index).toContain('href="/support"');
  });

  it("has no catch-all that would swallow the extensionless paths", () => {
    const redirects = fs.existsSync(path.join(LANDING, "_redirects")) ? read("_redirects") : "";
    const rules = redirects.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    for (const rule of rules) {
      const from = rule.split(/\s+/)[0];
      expect(from).not.toMatch(/\*|:splat|^\/$/);
      expect(from).not.toMatch(/^\/(privacy|support)\b/);
    }
    expect(read("_headers")).not.toMatch(/\/privacy|\/support/);
  });

  it("never publishes internal files (README, host configs, env, package files)", () => {
    for (const name of ["README.md", "vercel.json", "netlify.toml", "package.json", ".env", ".env.local"]) {
      expect(fs.existsSync(path.join(LANDING, name))).toBe(false);
    }
  });
});
