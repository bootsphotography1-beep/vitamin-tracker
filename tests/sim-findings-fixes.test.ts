import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* Fixes from the iOS simulator Figma-vs-sim check (Dec 12). Static checks: the layout itself is verified on the simulator. */
const read = (path: string) => readFileSync(path, "utf8");

describe("simulator findings", () => {
  it("the Meals name sheet sees the error token (it is portaled outside .meals-page) and lifts above the keyboard", () => {
    const css = read("src/styles/meals-manager.css");
    expect(css).toMatch(/:root\s*\{[^}]*--meals-error:\s*#d23b2e/);
    expect(css).toMatch(/:root\[data-theme="dark"\]\s*\{[^}]*--meals-error:\s*#f0604d/);
    expect(css).toMatch(/html\.kb-open \.mike-motion-sheet\s*\{[^}]*bottom:\s*var\(--kb-inset/);
  });

  it("the Undo toast floats above the tab bar and the plus button", () => {
    const css = read("src/styles/app.css");
    expect(css).toMatch(/--mike-undo-toast-bottom-compact:\s*92px/);
    expect(css).toMatch(/--mike-undo-toast-bottom-wide:\s*92px/);
  });

  it("the fixed toast keeps its translateX(-50%) centring through the pop-in (it was clipped at the right edge)", () => {
    const css = read("src/styles/app.css");
    const keyframes = /@keyframes mike-toast-pop-in\s*\{([^@]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(keyframes).toMatch(/from\s*\{[^}]*translate3d\(-50%/);
    expect(keyframes).toMatch(/to\s*\{[^}]*translateX\(-50%\)/);
    // The base rule that centres it.
    expect(css).toMatch(/\.toast \{\s*position: fixed;\s*left: 50%;[^}]*transform: translateX\(-50%\)/);
    // .toast is no longer in the shared pop-in list (that ended at `transform: none`), and uses its own keyframes.
    const shared = /\.mike-brain-popup\s*\{\s*animation: mike-pop-in/.test(css);
    expect(shared).toBe(true);
    expect(css).toMatch(/\n  \.toast \{\s*animation: mike-toast-pop-in/);
    // In-flow variants (static, transform: none) keep the plain pop-in.
    expect(css).toMatch(/\.fm-journey \.toast\.toast-inline,\s*\.mike-chat-compose-band > \.toast \{\s*animation-name: mike-pop-in/);
  });

  it("the serving unit menu shows full unit codes (no detail column that squeezes 'fl oz' to 'f')", () => {
    const src = read("src/components/CustomFoodScreen.tsx");
    expect(src).toMatch(/label: u\.shortLabel \}\)\)/);
    expect(src).not.toMatch(/detail: u\.label/);
  });

  it("the edit sheet says Delete entry with the quiet Undo caption", () => {
    const src = read("src/components/PortionScreen.tsx");
    expect(src).toContain("<span>{t(\"Delete entry\")}</span>");
    expect(src).toContain("Deletes right away. Undo shows on Today for a few seconds.");
  });
});
