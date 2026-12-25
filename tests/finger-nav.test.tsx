import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { centreAt, pillFrame, SCRUB_OVERSCROLL_PX, SCRUB_STRETCH_PX, scrubCentre, scrubTarget, tabAt } from "../src/components/motion/dockScrub";
import { cloneForMotion } from "../src/components/motion/RouteBlend";
import { onceGliding, releaseSpring, rubberBand, runWith, springRemaining, VelocityTracker } from "../src/components/motion/releaseMotion";
import { stripPose, TabStrip } from "../src/components/motion/tabStrip";
import { whenQuiet } from "../src/components/motion/whenQuiet";

describe("letting go", () => {
  it("measures the finger's last moments, not the whole drag", () => {
    const speed = new VelocityTracker();
    speed.reset(0, 0);
    for (let t = 16; t <= 800; t += 16) speed.add(t / 20, t);
    for (let i = 1; i <= 7; i++) speed.add(40 + i * 16, 800 + i * 16);
    expect(speed.velocity(912)).toBeGreaterThan(0.9);
    // Held still before it lifted: no speed is left.
    expect(speed.velocity(1_100)).toBe(0);
  });

  it("settles without overshoot, sooner when the finger was faster", () => {
    const omega = (2 * Math.PI) / 320;
    for (let ms = 0; ms <= 600; ms += 10) expect(springRemaining(ms, omega, omega / 2)).toBeGreaterThanOrEqual(0);
    const slow = releaseSpring(300, 0);
    const fast = releaseSpring(300, 3);
    expect(fast.durationMs).toBeLessThan(slow.durationMs);
    expect(slow.durationMs).toBeLessThanOrEqual(420);
    expect(releaseSpring(4, 0).durationMs).toBeGreaterThanOrEqual(140);
  });

  it("resists past an end and never passes the limit", () => {
    expect(rubberBand(0, 7)).toBe(0);
    expect(rubberBand(10, 7)).toBeLessThan(rubberBand(40, 7));
    expect(rubberBand(-4_000, 7)).toBeGreaterThan(-7);
  });
});

describe("the pill under the finger", () => {
  const cells = [{ left: 0, width: 80 }, { left: 80, width: 80 }, { left: 160, width: 80 }];

  it("follows 1:1 between the tabs and resists past the ends", () => {
    for (const x of [40, 73, 120, 199]) expect(scrubCentre(cells, x)).toBe(x);
    expect(scrubCentre(cells, 260)).toBeGreaterThan(200);
    expect(scrubCentre(cells, 5_000)).toBeLessThan(200 + SCRUB_OVERSCROLL_PX);
    expect(tabAt(cells, 80)).toBe(0.5);
    for (const t of [0, 0.3, 1, 1.8]) expect(tabAt(cells, centreAt(cells, t))).toBeCloseTo(t);
  });

  it("is longest half way between two tabs", () => {
    const width = (t: number) => pillFrame(cells, () => 80, t, 0).width;
    expect(width(1)).toBeCloseTo(80);
    expect(width(1.5)).toBeCloseTo(80 + SCRUB_STRETCH_PX);
  });

  it("lands on the nearer tab, and a flick carries to the next one but not past it", () => {
    expect(scrubTarget(0.4, 0, 3)).toBe(0);
    expect(scrubTarget(0.6, 0, 3)).toBe(1);
    expect(scrubTarget(0.2, 0.01, 3)).toBe(1);
    expect(scrubTarget(0.9, -0.01, 3)).toBe(0);
    expect(scrubTarget(2.3, 0.05, 3)).toBe(2);
  });
});

describe("the tabs as a strip", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"] }));
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  function strip() {
    const live = document.createElement("div");
    live.append("live");
    document.body.append(live);
    const open = vi.fn();
    const onRest = vi.fn();
    const made = new TabStrip({
      live: () => live,
      copyLive: () => {
        const copy = document.createElement("div");
        copy.dataset.copy = "";
        copy.append("copy");
        document.body.append(copy);
        return copy;
      },
      header: () => null, title: () => null, host: () => document.body, tabs: 3, open, onRest, width: () => 400, bareIndex: 2,
    });
    const page = () => {
      const node = document.createElement("div");
      node.append("page");
      document.body.append(node);
      return node;
    };
    return { live, open, onRest, page, made };
  }

  it("moves the page being left and its neighbour with the finger", () => {
    const { made, live, page } = strip();
    const next = page();
    made.begin(0);
    expect(made.attach(1, next)).toBe(true);
    made.move(0.25);
    expect(live.style.transform).toBe("translate3d(-100.00px, 0, 0) scale(0.9850)");
    expect(next.style.transform).toBe("translate3d(300.00px, 0, 0) scale(0.9550)");
    expect(stripPose(0, 400)).toEqual({ x: 0, scale: 1, opacity: 1 });
  });

  it("opens the tab once, keeps it unseen under its stand-in, and leaves nothing behind", () => {
    const { made, live, open, onRest, page } = strip();
    made.begin(0);
    made.attach(1, page());
    made.move(0.7);
    made.release(1, { durationMs: 200, easing: "linear" });
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(open.mock.calls).toEqual([[1]]);
    expect(live.style.opacity).toBe("0");
    expect(made.opened(1)).toBe(true);
    vi.advanceTimersByTime(300);
    expect(made.active).toBe(false);
    expect(onRest).toHaveBeenCalledOnce();
    expect(live.getAttribute("style") || "").toBe("");
    expect(document.querySelectorAll("[data-copy]").length).toBe(0);
  });

  it("goes back without opening anything when the finger does", () => {
    const { made, live, open } = strip();
    made.begin(1);
    made.move(1.3);
    made.release(1, { durationMs: 200, easing: "linear" });
    vi.advanceTimersByTime(300);
    expect(open).not.toHaveBeenCalled();
    expect(live.getAttribute("style") || "").toBe("");
  });

  it("shows a tab as it was last drawn while it is being drawn again", () => {
    const { made, page } = strip();
    const drawn = page();
    made.attach(2, drawn);
    drawn.remove();
    made.attach(2, null);
    made.begin(0);
    expect(made.has(2)).toBe(true);
    const fresh = page();
    // Something was there already, so the fresh one need not fade in.
    expect(made.attach(2, fresh)).toBe(false);
    made.end();
    // Its stand-in is gone from the screen, and what it showed is kept for the next time.
    expect(document.body.textContent).toBe("live");
    expect(made.hasKept(2)).toBe(true);
  });
});

it("copies a page with its switches the way they stood", () => {
  const page = document.createElement("div");
  page.innerHTML = '<button id="a" role="switch" aria-checked="true" aria-label="Streaks"></button>';
  expect(cloneForMotion(page).innerHTML).toBe('<button aria-checked="true"></button>');
});

describe("joining a glide", () => {
  const glide = (startTime: number | null) => {
    let begin = () => {};
    const ready = new Promise<void>((resolve) => { begin = resolve; });
    return { animation: { startTime, currentTime: 12, playState: "running", ready } as unknown as Animation, begin };
  };

  it("falls in with a glide that did not know yet when it began", async () => {
    const first = glide(null);
    const late = glide(null).animation;
    runWith(late, first.animation);
    expect(late.currentTime).toBe(12);
    expect(late.startTime).toBeNull();
    first.animation.startTime = 480;
    first.begin();
    await first.animation.ready;
    expect(late.startTime).toBe(480);
  });

  it("opens the next page only once the glide can be joined, and never waits for ever", () => {
    let queue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => queue.push(run));
    const frame = () => { const now = queue; queue = []; now.forEach((run) => run(0)); };
    try {
      const { animation } = glide(null);
      const open = vi.fn();
      onceGliding(() => animation, () => {}, open);
      frame(); frame(); frame();
      expect(open).not.toHaveBeenCalled();
      animation.startTime = 480;
      frame();
      expect(open).toHaveBeenCalledTimes(1);

      const stuck = vi.fn();
      onceGliding(() => glide(null).animation, () => {}, stuck);
      for (let i = 0; i < 8; i++) frame();
      expect(stuck).toHaveBeenCalledTimes(1);
      expect(queue).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("work nobody is waiting for", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("waits until the finger has gone and the app has been left alone", () => {
    const run = vi.fn();
    whenQuiet(run, 1_000);
    vi.advanceTimersByTime(900);
    window.dispatchEvent(new Event("touchstart"));
    // Resting on the screen is not leaving it alone.
    vi.advanceTimersByTime(5_000);
    window.dispatchEvent(new Event("touchmove"));
    vi.advanceTimersByTime(5_000);
    expect(run).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("touchend"));
    vi.advanceTimersByTime(900);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(900);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(5_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does nothing once it is called off", () => {
    const run = vi.fn();
    whenQuiet(run, 1_000)();
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(5_000);
    expect(run).not.toHaveBeenCalled();
  });
});
