import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const css = walk("src/styles").filter((f) => f.endsWith(".css"));
const read = (f: string) => readFileSync(f, "utf8");
// Strip comments so prose about a font does not count as using it.
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "");

describe("type: Satoshi replaces the serif", () => {
  it("bundles Fontshare's Satoshi file unmodified, with the licence next to it", () => {
    expect(existsSync("src/assets/fonts/Satoshi-Variable.woff2")).toBe(true);
    // The Fontshare kit's WOFF2 (Satoshi 1.0), byte for byte: no subsetting, no re-encoding.
    const sha = createHash("sha256").update(readFileSync("src/assets/fonts/Satoshi-Variable.woff2")).digest("hex");
    expect(sha).toBe("e739aff9b4d02c264341d6d4872edcda28e79373aeda936f659566a1cd3eb47f");
    expect(statSync("src/assets/fonts/Satoshi-Variable.woff2").size).toBe(42588);
    const lic = read("src/assets/fonts/LICENSE-FFL.txt");
    expect(lic).toMatch(/ITF Free Font License/);
    expect(lic).toMatch(/Version 2\.0/);
  });

  it("no longer loads or names Newsreader anywhere in the app", () => {
    expect(JSON.parse(read("package.json")).dependencies?.["@fontsource/newsreader"]).toBeUndefined();
    const files = [...walk("src").filter((f) => /\.(tsx?|css)$/.test(f))];
    for (const f of files) {
      if (f.includes("/mascot/")) continue;
      expect(code(f), f).not.toMatch(/newsreader/i);
    }
  });

  it("keeps digits out of the display face, so numbers render in the system font", () => {
    const type = read("src/styles/v7/type.css");
    expect(type).toMatch(/font-family: "Mike Display";/);
    expect(type).toMatch(/unicode-range: U\+0000-002F, U\+003A-10FFFF;/);
    expect(type).toMatch(/--font-display: "Mike Display", -apple-system/);
    // 0x30 to 0x39 are the ASCII digits: the range skips exactly those.
    expect(0x2f + 1).toBe("0".charCodeAt(0));
    expect(0x3a - 1).toBe("9".charCodeAt(0));
  });

  it("defines the named type scale", () => {
    const type = read("src/styles/v7/type.css");
    for (const t of ["display", "title", "heading", "subheading", "chip", "body", "body-s", "caption", "button", "num-s", "num-l"]) expect(type).toContain(`--type-${t}:`);
    expect(type).toMatch(/--type-title: 600 33px\/40px/);
    for (const m of type.matchAll(/--type-[\w-]+: \d+ (\d+)px\/(\d+)px/g)) expect(Number(m[2]) % 4, m[0]).toBe(0); // line heights are multiples of 4
  });

  it("has no all caps and no italics in any stylesheet", () => {
    for (const f of css) {
      expect(code(f), f).not.toMatch(/text-transform:\s*uppercase/);
      expect(code(f), f).not.toMatch(/font-style:\s*italic/);
    }
  });
});

describe("onboarding progress: one bar", () => {
  it("names the fixed chrome and each shared element in the motion stylesheet", () => {
    const motion = code("src/styles/onboarding-motion.css");
    for (const name of ["step", "header", "cta", "buddy", "ring"]) {
      expect(motion).toContain(`view-transition-name: onb-${name};`);
      expect(motion).toContain(`::view-transition-group(onb-${name})`);
    }
  });

  it("lets the shared bar lay itself out: no legacy rule stacks the four segments in a column", () => {
    for (const f of css) {
      const rule = /\.tv3-progress\s*\{([^}]*)\}/.exec(code(f));
      if (rule) expect(rule[1], f).not.toMatch(/flex-direction:\s*column|display:\s*flex/);
    }
  });

  it("keeps Back and frees the onboarding headers for the larger progress bar", () => {
    expect(read("src/components/nutrition-setup/NutritionSetup.tsx")).toContain("OnboardingBackButton");
    expect(read("src/components/SigninScreen.tsx")).toContain("OnboardingBackButton");
    for (const f of ["src/components/nutrition-setup/NutritionSetup.tsx", "src/components/SigninScreen.tsx", "src/components/firstmeal/FirstMealTargetsReveal.tsx", "src/components/firstmeal/FirstMealConnectAgent.tsx"]) {
      expect(read(f), f).not.toContain("OnboardingBuddyChip");
    }
  });

  it("holds the intro header at one height whether the Mike mark or the buddy chip is shown", () => {
    expect(code("src/styles/v7/intro.css")).toMatch(/\.v7-intro-top\s*\{[^}]*min-height:\s*calc\(env\(safe-area-inset-top, 0px\) \+ 52px\)/);
  });

  it("draws the goal cards as neutral dark surfaces in dark mode", () => {
    expect(code("src/styles/targets-v3.css")).toMatch(/data-theme="dark"\]\s+\.tv3-goal-card\s*\{[^}]*background:\s*var\(--mike-sunken\)/);
  });

  it("keeps the paywall and pass card in sentence case", () => {
    for (const f of ["src/components/premium/FoundingPaywall.tsx", "src/components/premium/PaywallClaimedScreen.tsx", "src/components/CustomFoodScreen.tsx"]) {
      expect(read(f), f).not.toMatch(/>[A-Z][A-Z ]{4,}</);
    }
  });

  it("uses the full Sprig celebration and the selected buddy on setup screens", () => {
    const result = read("src/components/firstmeal/FirstMealResult.tsx");
    expect(result).toContain('BuddyArt buddy="sprig"');
    expect(result).toContain("fm-sprig-celebration");
    const files = [
      "src/components/firstmeal/FirstMealChooseMeal.tsx",
      "src/components/nutrition-setup/NutritionSetup.tsx",
      "src/components/nutrition-setup/AppleHealthPanel.tsx",
      "src/components/nutrition-setup/MikeActivitySpeech.tsx",
    ];
    for (const f of files) {
      expect(read(f), f).not.toContain("MikeMascot");
      expect(read(f), f).toContain("OnboardingBuddyFace");
    }
  });

  it("replaced the three old styles", () => {
    expect(read("src/components/v7/V7Intro.tsx")).not.toContain("v7-progress");
    expect(read("src/components/v7/V7Intro.tsx")).toContain("OnboardingProgress");
    for (const f of ["src/components/firstmeal/FirstMealFlow.tsx", "src/components/nutrition-setup/NutritionSetup.tsx", "src/components/nutrition-setup/TargetsProgress.tsx"]) expect(read(f), f).toContain("OnboardingProgress");
  });
});
