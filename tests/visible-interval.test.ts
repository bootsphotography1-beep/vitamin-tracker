// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setVisibleInterval } from "../src/lib/visibleInterval";

let hidden = false;
function setHidden(next: boolean) {
  hidden = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("setVisibleInterval", () => {
  it("stops while hidden and catches up once on return", () => {
    const fn = vi.fn();
    const stop = setVisibleInterval(fn, 1000);
    vi.advanceTimersByTime(2000);
    expect(fn).toHaveBeenCalledTimes(2);
    setHidden(true);
    vi.advanceTimersByTime(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
    setHidden(false);
    expect(fn).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(4);
    stop();
  });

  it("slows to hiddenMs when the work still matters", () => {
    const fn = vi.fn();
    const stop = setVisibleInterval(fn, 200, { hiddenMs: 1000 });
    setHidden(true);
    vi.advanceTimersByTime(3000);
    expect(fn).toHaveBeenCalledTimes(3);
    stop();
  });

  it("does nothing after it is stopped", () => {
    const fn = vi.fn();
    const stop = setVisibleInterval(fn, 1000);
    stop();
    vi.advanceTimersByTime(5000);
    setHidden(true); setHidden(false);
    expect(fn).not.toHaveBeenCalled();
  });
});
