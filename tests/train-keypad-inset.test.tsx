// @vitest-environment happy-dom
/* Build 180: the pad lies over the list's foot, so the list must make room for
 * it (and the floating rest timer) and lift the row being typed in above both. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SetKeypad } from "../src/components/train/SetKeypad";

/** The logger page: a list with one lift, the pad, and (with a rest running) its timer. */
function Harness({ rest = false }: { rest?: boolean }) {
  return <div className="tr tr-logger">
    <div className="tr-scroll">
      <section className="tr-lift">
        <div className="tr-set tr-label"/>
        <div className="tr-set" id="row-1"><label><input data-set-keypad="decimal" aria-label="Weight 1"/></label></div>
        <div className="tr-set" id="row-2"><label><input data-set-keypad="decimal" aria-label="Weight 2"/></label></div>
        <div className="tr-load">Pin at 130 lbs</div>
      </section>
    </div>
    <SetKeypad/>
    {rest && <div className="tr-glassbar"/>}
  </div>;
}

let root: Root;
let host: HTMLDivElement;
const render = (rest = false) => act(() => { root.render(<Harness rest={rest}/>); });
const el = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const pad = () => el('[data-testid="workout-keypad"]');
const list = () => el(".tr-scroll");
const weight = (set: number) => el<HTMLInputElement>(`[aria-label="Weight ${set}"]`);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** happy-dom lays nothing out: give the page its measured boxes. */
function layout(boxes: Array<[string, { top?: number; bottom?: number; height?: number }]>) {
  for (const [selector, box] of boxes) {
    const node = el(selector);
    const bottom = box.bottom ?? 0, top = box.top ?? bottom - (box.height ?? 0);
    Object.defineProperty(node, "offsetHeight", { configurable: true, value: box.height ?? bottom - top });
    node.getBoundingClientRect = () => ({ top, bottom, height: bottom - top, left: 0, right: 390, width: 390, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  }
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const PAGE: Parameters<typeof layout>[0] = [
  [".tr-logger", { top: 0, bottom: 800 }],
  [".tr-scroll", { top: 100, bottom: 800 }],
  ['[data-testid="workout-keypad"]', { height: 240 }],
  ["#row-1", { top: 500, bottom: 540 }],
  ["#row-2", { top: 546, bottom: 586 }],
  [".tr-load", { top: 596, bottom: 640 }],
];

describe("number pad room in the list", () => {
  it("adds the measured pad height under the list, and takes it back after the exit", async () => {
    render();
    layout(PAGE);
    expect(list().style.paddingBottom).toBe("");
    act(() => weight(1).focus());
    expect(list().style.paddingBottom).toBe("256px"); // 240 pad + 16 gap
    act(() => weight(1).blur());
    expect(pad().dataset.open).toBe("false");
    // The room stays while the pad is still leaving.
    await wait(100);
    expect(list().style.paddingBottom).toBe("256px");
    await wait(300);
    expect(list().style.paddingBottom).toBe("");
  });

  it("counts the floating rest timer, and lifts the focused row above it", async () => {
    render(true);
    layout([...PAGE, [".tr-glassbar", { height: 66 }]]);
    act(() => weight(1).focus());
    expect(list().style.paddingBottom).toBe("332px"); // 240 + 66 + 10 + 16
    await wait(400);
    // Floor: 800 − (240 + 66 + 10) − 16 = 468. Row 1 ends at 540.
    expect(list().scrollTop).toBe(72);
  });

  it("keeps the pin line in view under a lift's last set", async () => {
    render();
    layout(PAGE);
    act(() => weight(2).focus());
    await wait(400);
    // Floor: 800 − 240 − 16 = 544. The pin line under the last set ends at 640.
    expect(list().scrollTop).toBe(96);
  });

  it("does not scroll a row that is already clear", async () => {
    render();
    layout([...PAGE, ["#row-1", { top: 200, bottom: 240 }]]);
    act(() => weight(1).focus());
    await wait(400);
    expect(list().scrollTop).toBe(0);
  });

  it("does not replay the entrance when focus moves to another field", async () => {
    render();
    layout(PAGE);
    act(() => weight(1).focus());
    await wait(400);
    const changes: string[] = [];
    const observer = new MutationObserver(records => records.forEach(() => changes.push(pad().dataset.open!)));
    observer.observe(pad(), { attributes: true, attributeFilter: ["data-open"] });
    act(() => weight(2).focus());
    await wait(400);
    observer.disconnect();
    expect(changes).toEqual([]);
    expect(pad().dataset.open).toBe("true");
    expect(list().style.paddingBottom).toBe("256px");
  });

  it("keeps the room when reopened during the exit", async () => {
    render();
    layout(PAGE);
    act(() => weight(1).focus());
    act(() => weight(1).blur());
    await wait(100);
    act(() => weight(2).focus());
    await wait(600);
    expect(list().style.paddingBottom).toBe("256px");
  });

  it("makes more room if a rest timer arrives while the pad is up", async () => {
    // happy-dom holds observer callbacks weakly (GC can drop them), so report the change by hand.
    const watchers: Array<() => void> = [];
    vi.stubGlobal("MutationObserver", class {
      constructor(callback: () => void) { watchers.push(callback); }
      observe() {}
      disconnect() {}
    });
    render();
    layout(PAGE);
    act(() => weight(1).focus());
    await wait(400);
    render(true);
    layout([[".tr-glassbar", { height: 66 }]]);
    act(() => watchers.forEach(changed => changed()));
    await wait(400);
    expect(list().style.paddingBottom).toBe("332px");
  });
});
