import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { SleepAnalysisScreen, type SleepAnalysisScreenProps } from "../src/components/SleepAnalysisScreen";
import { analyzeSleepNight, clockLabel, createSleepNightLoader, type SleepNightData } from "../src/lib/sleepAnalysis";
import type { AppleHealthSleepHeartRate, AppleHealthSleepStages } from "../src/lib/appleHealth";
import {
  FIXTURE_DATE,
  FIXTURE_FULL,
  FIXTURE_FULL_EXPECTED as X,
  FIXTURE_NOT_CONNECTED,
  FIXTURE_NO_HR,
  FIXTURE_NO_SLEEP,
  fixtureWeek,
} from "./fixtures/sleepAnalysisFixtures";

/* The Sleep page renders from injected data alone (no native call). */

const noop = () => undefined;

function props(over: Partial<SleepAnalysisScreenProps> & { night?: SleepNightData }): SleepAnalysisScreenProps {
  const { night, ...rest } = over;
  return {
    date: FIXTURE_DATE,
    today: FIXTURE_DATE,
    onBack: noop,
    onChangeNight: noop,
    nights: night ? { [FIXTURE_DATE]: night } : fixtureWeek(),
    ...rest,
  };
}

const html = (p: SleepAnalysisScreenProps) => renderToStaticMarkup(createElement(SleepAnalysisScreen, p));

let mounted: { root: Root; host: HTMLElement } | null = null;
function mount(p: SleepAnalysisScreenProps): HTMLElement {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(SleepAnalysisScreen, p)));
  mounted = { root, host };
  return host;
}
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = null;
  }
});

const q = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("SleepAnalysisScreen: full night", () => {
  const markup = html(props({}));

  it("shows the summary row", () => {
    expect(markup).toContain("Asleep");
    expect(markup).toContain("8h 23m"); // 502.5 min rounds up
    expect(markup).toContain("8h 55m");
    expect(markup).toContain("94% efficient");
    expect(markup).not.toContain("94% efficiency");
    expect(markup).toContain(`${clockLabel(X.startMs)} – ${clockLabel(X.endMs)}`);
  });

  it("draws the hypnogram lanes and the heart-rate line in one SVG", () => {
    expect(markup).toContain('data-testid="sa-hr-line"');
    expect(markup).toContain("Awake");
    expect(markup).toContain("REM");
    expect((markup.match(/data-stage="(awake|rem|core|deep)"/g) ?? []).length).toBeGreaterThan(10);
    // Two runs = two separate polylines (the gap is not bridged).
    expect((markup.match(/class="sa-hr"/g) ?? []).length).toBe(2);
  });

  it("lists heart rate by stage, the lowest reading and the asleep average", () => {
    expect(markup).toContain("Heart rate × stage");
    expect(markup).toContain("53 bpm"); // deep 53.4
    expect(markup).toContain("64 bpm"); // rem 64.4
    expect(markup).toContain("70 bpm"); // awake
    expect(markup).toContain(`52 bpm at ${clockLabel(X.lowest.ms)} (Deep)`);
    expect(markup).toContain("59 bpm"); // average while asleep 58.9
    expect(markup).toContain("54 bpm"); // resting
  });

  it("shows the stage breakdown with REM cycles and awakenings", () => {
    expect(markup).toContain("Stage breakdown");
    expect(markup).toMatch(/<strong>4<\/strong><span>REM cycles<\/span>/);
    expect(markup).toMatch(/<strong>4<\/strong><span>awakenings<\/span>/);
  });

  it("shows seven nights and no future night", () => {
    expect((markup.match(/data-testid="sa-week-night-/g) ?? []).length).toBe(7);
    expect(markup).toMatch(/aria-label="Next night"[^>]*disabled|disabled=""[^>]*aria-label="Next night"/);
    expect(markup).toContain("Last night");
  });
});

describe("SleepAnalysisScreen: empty states", () => {
  it("not connected offers Connect Apple Health", () => {
    const m = html(props({ night: FIXTURE_NOT_CONNECTED }));
    expect(m).toContain("Connect Apple Health");
    expect(m).not.toContain("Stage breakdown");
  });

  it("the CTA calls the injected callback", () => {
    const onConnectHealth = vi.fn();
    const host = mount(props({ night: FIXTURE_NOT_CONNECTED, onConnectHealth }));
    act(() => q(host, "sa-connect")!.click());
    expect(onConnectHealth).toHaveBeenCalledTimes(1);
  });

  it("sleep without heart rate shows the hypnogram and the Apple Watch note only", () => {
    const m = html(props({ night: FIXTURE_NO_HR }));
    expect(m).toContain("Heart rate during sleep needs an Apple Watch worn to bed.");
    expect(m).not.toContain('data-testid="sa-hr-line"');
    expect(m).not.toContain("Heart rate × stage");
    expect(m).toContain("Stage breakdown");
    expect(m).toContain('data-stage="deep"');
  });

  it("renders bridge-shaped {tMs,bpm} heart rate through the production loader: 52 bpm in Deep, no Apple Watch note", async () => {
    const analysis = analyzeSleepNight(FIXTURE_FULL);
    if (analysis.kind !== "ready") throw new Error("fixture must be ready");
    const hr: AppleHealthSleepHeartRate = {
      status: "ok",
      samples: analysis.heartRate!.points.map((p) => ({ tMs: p.ms, bpm: p.bpm })),
    };
    const loadNight = createSleepNightLoader({
      connected: () => true,
      readStages: async () => FIXTURE_FULL.stages as AppleHealthSleepStages,
      readHeartRate: async () => hr,
    });
    const host = mount({ date: FIXTURE_DATE, today: FIXTURE_DATE, onBack: noop, onChangeNight: noop, loadNight });
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(q(host, "sa-summary")).not.toBeNull();
    expect(q(host, "sa-no-hr-note")).toBeNull();
    expect(q(host, "sa-hr-line")).not.toBeNull();
    expect(q(host, "sa-lowest")!.textContent).toContain("52 bpm");
    expect(q(host, "sa-lowest")!.textContent).toContain("Deep");
  });

  it("no sleep says so", () => {
    const m = html(props({ night: FIXTURE_NO_SLEEP }));
    expect(m).toContain("No sleep recorded for this night.");
    expect(m).not.toContain("Stage breakdown");
  });

  it("shows loading until an injected loader resolves, then the night", async () => {
    const loadNight = vi.fn(async (d: string) => fixtureWeek()[d] ?? FIXTURE_NO_SLEEP);
    const host = mount({ date: FIXTURE_DATE, today: FIXTURE_DATE, onBack: noop, onChangeNight: noop, loadNight });
    expect(q(host, "sa-loading")).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q(host, "sa-summary")).not.toBeNull();
    // The selected night and the seven-night window, each loaded once.
    expect(loadNight).toHaveBeenCalledTimes(7);
  });
});

describe("SleepAnalysisScreen: interaction", () => {
  it("back, previous night and a week bar report the right day keys", () => {
    const onBack = vi.fn();
    const onChangeNight = vi.fn();
    const host = mount(props({ onBack, onChangeNight }));
    act(() => q(host, "sa-back")!.click());
    act(() => q(host, "sa-prev")!.click());
    act(() => q(host, "sa-week-night-2026-12-03")!.click());
    act(() => q(host, "sa-next")!.click()); // disabled: today is the newest night
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onChangeNight.mock.calls).toEqual([["2026-12-04"], ["2026-12-03"]]);
  });

  it("the keyboard scrubber reads a moment of the night with its ARIA value text", () => {
    const host = mount(props({}));
    const surface = q(host, "sa-surface")!;
    expect(surface.getAttribute("role")).toBe("slider");
    expect(q(host, "sa-readout")!.dataset.active).toBe("false");
    act(() => {
      surface.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(q(host, "sa-readout")!.dataset.active).toBe("true");
    expect(q(host, "sa-readout")!.textContent).toContain(clockLabel(X.endMs));
    expect(surface.getAttribute("aria-valuetext")).toContain("Awake");
    act(() => {
      surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(q(host, "sa-readout")!.dataset.active).toBe("false");
  });

  it("a touch drag shows the hairline and reading, and lifting the finger clears it", () => {
    const host = mount(props({}));
    const surface = q(host, "sa-surface")!;
    surface.getBoundingClientRect = () => ({ left: 0, top: 0, right: 320, bottom: 220, width: 320, height: 220, x: 0, y: 0, toJSON: () => ({}) });
    const fire = (type: string, clientX: number) =>
      act(() => {
        const e = new Event(type, { bubbles: true }) as Event & { clientX: number; pointerId: number; pointerType: string };
        Object.assign(e, { clientX, pointerId: 1, pointerType: "touch" });
        surface.dispatchEvent(e);
      });
    fire("pointerdown", 150);
    expect(q(host, "sa-hairline")).not.toBeNull();
    expect(q(host, "sa-readout")!.textContent).toMatch(/·/);
    fire("pointermove", 200);
    fire("pointerup", 200);
    expect(q(host, "sa-hairline")).toBeNull();
  });
});
