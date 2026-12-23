// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdInPlace } from "../src/components/motion/holdInPlace";

/* Opening a meal on an iPhone snapped Today down by the height of the revealed rows: the scroller's
 * position dropped. The tapped header is held where it was for as long as the meal is moving. */

let scroller: HTMLDivElement;
let header: HTMLButtonElement;
/** Where the header sits in the scroller's content. */
const offset = 900;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  scroller = document.createElement("div");
  scroller.className = "scroll-viewport";
  header = document.createElement("button");
  scroller.appendChild(header);
  document.body.appendChild(scroller);
  scroller.scrollTop = 600;
  scroller.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  header.getBoundingClientRect = () => ({ top: 100 + offset - scroller.scrollTop }) as DOMRect;
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("holdInPlace", () => {
  it("puts the scroller back when the page is moved during the animation", () => {
    holdInPlace(header);
    scroller.scrollTop = 250;
    vi.advanceTimersByTime(20);
    expect(scroller.scrollTop).toBe(600);
  });

  it("corrects on the scroll event itself, before the next frame", () => {
    holdInPlace(header);
    scroller.scrollTop = 250;
    scroller.dispatchEvent(new Event("scroll"));
    expect(scroller.scrollTop).toBe(600);
  });

  it("lets go once the meal has finished moving", () => {
    holdInPlace(header);
    vi.advanceTimersByTime(1000);
    scroller.scrollTop = 250;
    vi.advanceTimersByTime(100);
    expect(scroller.scrollTop).toBe(250);
  });

  it.each(["touchstart", "wheel", "pointerdown"])("never fights the person: %s lets go", (type) => {
    holdInPlace(header);
    scroller.dispatchEvent(new Event(type));
    scroller.scrollTop = 250;
    vi.advanceTimersByTime(100);
    expect(scroller.scrollTop).toBe(250);
  });

  it("a second tap takes over from where the header is now", () => {
    holdInPlace(header);
    scroller.dispatchEvent(new Event("pointerdown"));
    scroller.scrollTop = 500;
    holdInPlace(header);
    scroller.scrollTop = 100;
    vi.advanceTimersByTime(20);
    expect(scroller.scrollTop).toBe(500);
  });

  it("does nothing outside a scroller", () => {
    expect(() => holdInPlace(document.createElement("button"))).not.toThrow();
  });
});
