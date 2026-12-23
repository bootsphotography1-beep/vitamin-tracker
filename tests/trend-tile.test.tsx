import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrendTile, TrendTileLink, useTrendTileClose } from "../src/components/trends/TrendTile";
import { evenPoints, smoothPath, StockLine } from "../src/components/trends/StockLine";
import { PillTabs } from "../src/components/train/PillTabs";

vi.mock("../src/lib/haptics", () => ({ haptic: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null, host: HTMLElement;
function render(node: ReactElement) {
  if (!root) { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); }
  act(() => root!.render(node));
  return host;
}
function cleanup() { act(() => root?.unmount()); root = null; host?.remove(); }
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const withText = (text: string) => [...document.querySelectorAll<HTMLElement>("body *")].filter(el => !el.children.length && el.textContent === text);
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name || b.textContent === name)!;
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const key = (init: KeyboardEventInit) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init })); });

function Inside({ onPage }: { onPage: (el: HTMLButtonElement) => void }) {
  const close = useTrendTileClose();
  return <><p>Everything about sleep</p><TrendTileLink testId="page" onClick={onPage}>Open sleep</TrendTileLink>
    <button type="button" onClick={() => close?.()}>Done</button></>;
}

describe("a Trends square", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] }); });
  afterEach(() => { cleanup(); vi.useRealTimers(); document.body.className = ""; });
  const show = () => {
    const onOpen = vi.fn(), onPage = vi.fn(), behind = vi.fn();
    render(<div className="phone-shell" onClick={behind}>
      <TrendTile id="sleep" testId="tile" title="Sleep" label="Sleep, 7 h 12 min" onOpen={onOpen} expanded={() => <Inside onPage={onPage}/>}><span>7 h 12 min</span></TrendTile></div>);
    return { onOpen, onPage, behind, shell: document.querySelector(".phone-shell")! };
  };
  const settle = () => { act(() => { vi.advanceTimersByTime(50); }); act(() => { vi.advanceTimersByTime(650); }); };
  const open = () => { click(byId("tile")!); settle(); };

  it("grows into its card, holds the page still behind it, and gives focus back", () => {
    const { onOpen, shell } = show();
    expect(withText("Everything about sleep")).toHaveLength(0);
    open();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"][aria-label="Sleep"]')).toBe(document.activeElement);
    expect(byId("tile-overlay")!.dataset.pose).toBe("open");
    expect(shell.hasAttribute("inert")).toBe(true);
    // The square's copy that travels with the card is gone once it has landed.
    expect(document.querySelectorAll(".tt-ghost")).toHaveLength(0);
    click(button("Close"));
    expect(byId("tile-overlay")!.dataset.phase).toBe("closing");
    expect(shell.hasAttribute("inert")).toBe(false);
    settle();
    expect(byId("tile-overlay")).toBeNull();
    expect(document.activeElement).toBe(byId("tile")!);
  });

  it("closes from the glass, from Escape and from its own content", () => {
    show();
    for (const close of [() => click(byId("tile-glass")!), () => key({ key: "Escape" }), () => click(withText("Done")[0])]) {
      open();
      expect(withText("Everything about sleep")).toHaveLength(1);
      close(); settle();
      expect(byId("tile-overlay")).toBeNull();
    }
  });

  it("turns round when it is tapped again on the way back", () => {
    const { onOpen } = show();
    open();
    click(button("Close"));
    act(() => { vi.advanceTimersByTime(120); });
    click(byId("tile")!); settle();
    expect(byId("tile-overlay")!.dataset.phase).toBe("open");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to a page pushed over it, and keeps the card for the way back", () => {
    const { onPage } = show();
    open();
    click(byId("page")!);
    expect(onPage).toHaveBeenCalledWith(byId("page")!);
    document.body.classList.add("mike-pushed-page");
    key({ key: "Escape" }); settle();
    expect(byId("tile-overlay")!.dataset.pose).toBe("open");
  });

  it("keeps a swipe on the glass from switching tabs behind the card", () => {
    show(); open();
    expect(byId("tile-glass")!.closest("[data-page-swipe-ignore]")).toBe(byId("tile-overlay"));
  });

  it("keeps Tab inside the card", () => {
    show(); open();
    const close = button("Close"), done = withText("Done")[0];
    done.focus(); key({ key: "Tab" });
    expect(document.activeElement).toBe(close);
    key({ key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(done);
  });
});

describe("the stock line", () => {
  afterEach(cleanup);
  it("leaves days with nothing recorded out instead of dropping to zero", () => {
    expect(evenPoints([5, null, 7])).toEqual([{ x: 0, y: 5 }, { x: 1, y: 7 }]);
    expect(evenPoints([])).toEqual([]);
  });
  it("passes through every point and never overshoots a peak", () => {
    const points = [{ x: 0, y: 10 }, { x: 10, y: 50 }, { x: 20, y: 50 }, { x: 30, y: 5 }];
    const d = smoothPath(points);
    for (const p of points) expect(d).toContain(`${p.x.toFixed(2)} ${p.y.toFixed(2)}`);
    const ys = [...d.matchAll(/ (-?[\d.]+)/g)].map(m => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThanOrEqual(50);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(5);
  });
  it("draws no dashed or straight guide lines, and nothing at all for one point", () => {
    const container = render(<StockLine points={evenPoints([1, 2, 3])} label="Weight"/>);
    expect(container.querySelectorAll("line, [stroke-dasharray]")).toHaveLength(0);
    expect(container.querySelectorAll("path")).toHaveLength(2);
    render(<StockLine points={evenPoints([1])}/>);
    expect(container.querySelector("svg")).toBeNull();
  });
  it("picks the nearest point under a finger", () => {
    const onPick = vi.fn();
    const container = render(<StockLine points={evenPoints([1, 2, 3, 4, 5])} picked={null} onPick={onPick} label="Weight"/>);
    const line = container.querySelector<HTMLElement>(".sl")!;
    line.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 50, right: 100, bottom: 50, x: 0, y: 0, toJSON: () => "" });
    act(() => { line.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 55 })); });
    expect(onPick).toHaveBeenCalledWith(2);
  });
});

describe("the active pill", () => {
  afterEach(cleanup);
  it("carries its own label in the pill's ink, hidden from readers and never read twice", () => {
    const container = render(<PillTabs label="Compare" value="sleep" onChange={() => undefined} items={[{ id: "weight", label: "Weight" }, { id: "sleep", label: "Sleep" }]}/>);
    const ink = container.querySelector(".tr-pilltabs-ink")!;
    expect(ink.getAttribute("aria-hidden")).toBe("true");
    expect([...ink.children].map(c => c.getAttribute("data-label"))).toEqual(["Weight", "Sleep"]);
    expect(withText("Sleep")).toHaveLength(1);
    expect(button("Sleep").getAttribute("aria-pressed")).toBe("true");
  });
});
