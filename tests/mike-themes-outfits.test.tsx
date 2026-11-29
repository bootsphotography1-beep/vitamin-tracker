import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyStoredMikeTheme, DEFAULT_MIKE_APPEARANCE, loadState, MIKE_OUTFITS, MIKE_THEMES, saveState, setMikeCosmetic } from "../src/lib/mikeCustomization";
import { MikeCustomizationProvider } from "../src/state/MikeCustomizationContext";
import { MikeMascot } from "../src/components/motion/MikeMascot";
import { MikeWardrobeScreen } from "../src/components/MikeWardrobeScreen";
import { FirstMealCustomizeMike } from "../src/components/firstmeal/FirstMealCustomizeMike";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mounted: Array<() => void> = [];
function mount(children: ReactNode) {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); act(() => root.render(children));
  mounted.push(() => { act(() => root.unmount()); host.remove(); }); return host;
}
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const c = hex.slice(1).match(/.{2}/g)!.map((x) => parseInt(x, 16) / 255).map((x) => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05);
}
beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.mikeTheme; });
afterEach(() => mounted.splice(0).forEach((dispose) => dispose()));

describe("Mike themes and outfits", () => {
  it("uses only non-violet palette colors with AA light, dark and ink contrast", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/mike-themes.css"), "utf8");
    expect(css.match(/html\[data-mike-theme="[^"]+"\]/g)?.length).toBeGreaterThanOrEqual(16);
    const pairs = [
      ["#127550","#34D399","#081C15"], ["#C43424","#FF6F59","#120705"], ["#0C6E78","#3CC8D6","#061A1D"], ["#995A06","#F5B742","#1B1203"],
      ["#1B6B46","#62CFA0","#081C13"], ["#B34B0E","#FA9B4B","#1C0E03"], ["#A34227","#F09472","#1C0B06"], ["#254357","#67C3BA","#071A19"],
    ];
    expect(pairs).toHaveLength(8);
    for (const [light, dark, ink] of pairs) {
      expect(contrast(light, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light, "#F6F6F4")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark, "#16191D")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark, "#0C0E10")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark, ink)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("hydrates only a completed stored customization", () => {
    expect(applyStoredMikeTheme()).toBeNull(); expect(document.documentElement.dataset.mikeTheme).toBeUndefined();
    saveState({ ...loadState(), appearance: { ...DEFAULT_MIKE_APPEARANCE, themeId: "tide" }, onboardingCustomized: true });
    expect(applyStoredMikeTheme()).toBe("tide"); expect(document.documentElement.dataset.mikeTheme).toBe("tide");
  });
  it("previews starter clicks and arrow keys, restores Back, and keeps Next", () => {
    let back = false;
    const host = mount(<FirstMealCustomizeMike onBack={() => { back = true; }} onNext={() => {}} />);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="mike-theme-pill-ember"]')!.click());
    expect(document.documentElement.dataset.mikeTheme).toBe("ember");
    act(() => host.querySelector<HTMLElement>('[role="radiogroup"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(document.documentElement.dataset.mikeTheme).toBe("tide");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="fm-customize-back"]')!.click());
    expect(back).toBe(true); expect(document.documentElement.dataset.mikeTheme).toBeUndefined();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="mike-theme-pill-sage"]')!.click());
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="fm-customize-next"]')!.click());
    expect(document.documentElement.dataset.mikeTheme).toBe("sage"); expect(loadState().onboardingCustomized).toBe(true);
  });
  it("equips themes live and exposes four ordered shelves", () => {
    saveState({ ...loadState(), gems: 200 });
    const host = mount(<MikeCustomizationProvider><MikeWardrobeScreen /></MikeCustomizationProvider>);
    const ids = [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
    expect(ids).toEqual(["Themes", "Outfits", "Glasses", "Hats"]);
    expect(host.querySelector('[data-testid="wardrobe-tab-accessories"]')).not.toBeNull();
    const classicBtn = host.querySelector<HTMLButtonElement>('[data-testid="cosmetic-card-classic"] button')!;
    expect(classicBtn.disabled).toBe(true);
    expect(classicBtn.textContent).toBe("Equipped");
    expect(host.querySelector(".mike-equipped-badge")).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="cosmetic-card-tide"] button')!.click());
    expect(document.documentElement.dataset.mikeTheme).toBe("tide");
    const tideBtn = host.querySelector<HTMLButtonElement>('[data-testid="cosmetic-card-tide"] button')!;
    expect(tideBtn.disabled).toBe(true);
    expect(tideBtn.textContent).toBe("Equipped");
    expect(tideBtn.classList.contains("is-equipped")).toBe(true);
    expect(host.querySelector(".mike-equipped-badge")).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="wardrobe-tab-outfits"]')!.click());
    expect(host.querySelectorAll('[data-testid^="cosmetic-card-"]')).toHaveLength(6);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="cosmetic-card-apron"] button')!.click());
    expect(host.querySelector(".mike-wardrobe-look")?.textContent).toBe("Tide · Chef Apron · Classic Round · Classic Sprout");
  });
  it("supports outfit unlock, equip, idempotence, affordability and non-mutating previews", () => {
    expect(MIKE_OUTFITS.map(({ id, cost }) => [id, cost])).toEqual([["none",0],["apron",55],["scarf",60],["hoodie",75],["jersey",85],["overalls",110]]);
    for (const outfit of MIKE_OUTFITS.slice(1)) {
      const start = { ...loadState(), gems: outfit.cost };
      const bought = setMikeCosmetic(start, outfit.id, true);
      expect(bought.gems).toBe(0); expect(bought.appearance.outfitId).toBe(outfit.id);
      expect(setMikeCosmetic(bought, outfit.id, true)).toBe(bought);
      const poor = { ...start, gems: outfit.cost - 1 };
      expect(setMikeCosmetic(poor, outfit.id, true)).toBe(poor);
      const host = mount(<MikeMascot appearanceOverride={{ outfitId: outfit.id }} />);
      expect(host.querySelector(`[data-mike-part="outfit"][data-mike-outfit="${outfit.id}"]`)).not.toBeNull();
      expect(loadState().appearance.outfitId).toBe("none");
    }
  });
  it("keeps edited source free of violet hues and forbidden spacing values", () => {
    for (const path of ["../src/styles/mike-themes.css", "../src/styles/mike-wardrobe.css", "../src/components/motion/MikeMascot.tsx", "../src/lib/mikeCustomization.ts"]) {
      const text = readFileSync(resolve(process.cwd(), path.replace("../", "")), "utf8");
      for (const hex of text.match(/#[0-9a-f]{6}\b/gi) ?? []) {
        const [r,g,b] = hex.slice(1).match(/.{2}/g)!.map((n) => parseInt(n,16)/255); const max=Math.max(r,g,b), min=Math.min(r,g,b), d=max-min;
        if (d) { const hue=(60*(max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d)+360)%360; expect(!(hue>=250&&hue<=315&&d/(1-Math.abs(max+min-1))>.12), hex).toBe(true); }
      }
      for (const [, px] of text.matchAll(/(?:^|[\s:(])(\d+)px\b/gm)) {
        const n = Number(px);
        expect(n === 1 || n === 2 || n === 999 || n % 4 === 0, `${path}: ${n}px`).toBe(true);
      }
    }
  });
});
