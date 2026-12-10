import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FoodRow } from "../src/components/v7/FoodRow";
import { AmountCard, type UnitGroup } from "../src/components/v7/AmountCard";
import { ConnectionCard } from "../src/components/v7/ConnectCards";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

function click(el: Element | null | undefined): void {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).click());
}

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
});

describe("FoodRow", () => {
  const micros = [
    { short: "Mn", pct: 100, tone: "mineral" as const },
    { short: "B1", pct: 50, tone: "vitamin" as const },
    { short: "Vit C", pct: 10, tone: "vitamin" as const },
  ];

  it("renders the name, at most two nutrient dots and the serving", () => {
    const host = mount(createElement(FoodRow, { name: "Rolled oats", micros, serving: "1/2 cup (40 g)" }));
    expect(host.querySelector(".v7-food-name")?.textContent).toBe("Rolled oats");
    expect(host.querySelectorAll(".v7-dot")).toHaveLength(2);
    expect(host.querySelector(".v7-food-meta")?.textContent).toContain("Mn");
    expect(host.querySelector(".v7-food-meta")?.textContent).toContain("B1");
    expect(host.querySelector(".v7-food-meta")?.textContent).not.toContain("Vit C");
    expect(host.querySelector(".v7-serving")?.textContent).toBe("1/2 cup (40 g)");
  });

  it("the + button toggles through onToggle and exposes aria-pressed", () => {
    const onToggle = vi.fn();
    const host = mount(createElement(FoodRow, { name: "Rolled oats", micros, serving: "40 g", onToggle }));
    const add = host.querySelector<HTMLButtonElement>("button.v7-add")!;
    expect(add.getAttribute("aria-pressed")).toBe("false");
    expect(add.getAttribute("aria-label")).toBe("Add Rolled oats");
    click(add);
    expect(onToggle).toHaveBeenCalledTimes(1);

    act(() => mounted!.root.render(createElement(FoodRow, { name: "Rolled oats", micros, serving: "40 g", added: true, onToggle })));
    const added = host.querySelector("button.v7-add")!;
    expect(added.getAttribute("aria-pressed")).toBe("true");
    expect(added.getAttribute("aria-label")).toBe("Remove Rolled oats");
  });
});

describe("AmountCard", () => {
  const groups: UnitGroup[] = [
    { label: "Serving", options: [{ id: "serving", label: "serving", grams: "40 g" }] },
    { label: "Weight", options: [{ id: "g", label: "g", grams: "1 g", name: "grams" }, { id: "oz", label: "oz", grams: "28.3 g" }] },
    { label: "Volume", options: [{ id: "cup", label: "cup", grams: "90 g" }] },
  ];
  const render = (onUnitChange = vi.fn()) =>
    mount(createElement(AmountCard, { value: "40", unitId: "g", groups, onUnitChange, perLabel: "per 40 g", unitTestId: "unit" }));
  const menu = (host: HTMLElement) => host.querySelector('[role="menu"]')!;

  it("the unit pill opens a menu with Serving, Weight and Volume groups", () => {
    const host = render();
    expect(menu(host).getAttribute("data-open")).toBe("false");
    const pill = host.querySelector('[data-testid="unit"]')!;
    expect(pill.textContent).toContain("g");
    click(pill);
    expect(menu(host).getAttribute("data-open")).toBe("true");
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    const labels = Array.from(menu(host).querySelectorAll('[role="group"]')).map((g) => g.getAttribute("aria-label"));
    expect(labels).toEqual(["Serving", "Weight", "Volume"]);
    // The selected row shows its own name, the others their gram equivalent.
    const selected = menu(host).querySelector('[aria-checked="true"]')!;
    expect(selected.textContent).toContain("grams");
  });

  it("selecting a row calls onUnitChange and closes the menu", () => {
    const onUnitChange = vi.fn();
    const host = render(onUnitChange);
    click(host.querySelector('[data-testid="unit"]'));
    const oz = Array.from(menu(host).querySelectorAll('[role="menuitemradio"]')).find((b) => b.textContent?.startsWith("oz"));
    click(oz);
    expect(onUnitChange).toHaveBeenCalledWith("oz");
    expect(menu(host).getAttribute("data-open")).toBe("false");
  });

  it("Escape closes the menu", () => {
    const host = render();
    click(host.querySelector('[data-testid="unit"]'));
    expect(menu(host).getAttribute("data-open")).toBe("true");
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu(host).getAttribute("data-open")).toBe("false");
  });
});

describe("ConnectionCard", () => {
  it("shows the server URL and QR, and no token row unless a token is given", () => {
    const host = mount(createElement(ConnectionCard, { url: "https://mcp.example.invalid/mcp" }));
    expect(host.textContent).toContain("https://mcp.example.invalid/mcp");
    expect(host.textContent).not.toContain("Connection token");
    expect(host.querySelector(".v7-qr-row")).not.toBeNull();
  });

  it("adds a token row when a token prop is given", () => {
    const host = mount(createElement(ConnectionCard, { url: "https://mcp.example.invalid/mcp", token: { masked: "mk_live_••••", copyValue: "mk_live_secret" } }));
    expect(host.textContent).toContain("Connection token");
    expect(host.textContent).toContain("mk_live_••••");
  });
});

describe("v7 stylesheets", () => {
  const dir = resolve(process.cwd(), "src/styles/v7");
  const files = readdirSync(dir).filter((f) => f.endsWith(".css"));

  it("has stylesheets to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s has no all caps and no italic", (file) => {
    const css = readFileSync(resolve(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/text-transform\s*:\s*uppercase/i);
    expect(css).not.toMatch(/italic/i);
  });
});
