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

  it("shows effectiveness instead of the three old top cards", () => {
    expect(markup).toContain('data-testid="sa-badge"');
    expect(markup).toContain("<b>94%</b> Good");
    // Asleep and in-bed time live in the explanation.
    expect(markup).toContain("8h\u00a023m asleep of 8h\u00a055m"); // 502.5 min rounds up
    expect(markup).not.toContain('data-testid="sa-summary"');
    expect(markup).not.toContain("94% efficient");
    expect(markup).not.toContain("Bed–Wake");
  });

  it("draws the four lanes with their time, share of the night and average, over the heart rate", () => {
    const host = mount(props({}));
    const lane = (stage: string) => q(host, `sa-lane-${stage}`)!.querySelector(".sa-lane-head")!.textContent;
    expect(lane("awake")).toBe("Awake 33m · 6%avg 70 bpm");
    expect(lane("rem")).toBe("REM 2h 20m · 26%avg 64 bpm");
    expect(lane("core")).toBe("Core 4h 13m · 47%avg 59 bpm");
    expect(lane("deep")).toBe("Deep 1h 50m · 21%avg 53 bpm");
    expect((markup.match(/data-stage="(awake|rem|core|deep)"/g) ?? []).length).toBeGreaterThan(10);
    expect(markup).toContain("Heart rate through stages");
    expect(markup).toContain('data-testid="sa-hr-line"');
    expect(markup).toContain('role="slider"');
    expect(markup).toContain("Full night");
  });

  it("has none of the old cards", () => {
    for (const gone of ["Heart rate × stage", "Stage breakdown", 'data-testid="sa-stages-button"', 'data-testid="sa-breakdown"']) {
      expect(markup).not.toContain(gone);
    }
  });

  it("lists the night's details", () => {
    const host = mount(props({}));
    const row = (id: string) => q(host, id)!.textContent;
    expect(row("sa-rem-cycles")).toBe("REM cycles4");
    expect(row("sa-awakenings")).toBe("Awakenings4");
    expect(row("sa-lowest")).toBe(`Lowest heart rate52 bpm at ${clockLabel(X.lowest.ms)}`);
    expect(row("sa-asleep-avg")).toBe("Average while asleep59 bpm");
    expect(row("sa-resting")).toBe("Resting (Apple Health)54 bpm");
  });

  it("shows seven nights and no future night", () => {
    expect((markup.match(/data-testid="sa-week-night-/g) ?? []).length).toBe(7);
    expect(markup).toMatch(/aria-label="Next night"[^>]*disabled|disabled=""[^>]*aria-label="Next night"/);
    expect(markup).toContain("Last night");
    expect(markup).toContain("Hours asleep");
  });

  it("renders without a duplicate key warning, also after changing night", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mount(props({}));
    act(() => mounted!.root.render(createElement(SleepAnalysisScreen, props({ date: "2026-12-04" }))));
    expect(error.mock.calls.filter((c) => String(c[0]).includes("same key"))).toEqual([]);
    error.mockRestore();
  });
});

describe("SleepAnalysisScreen: empty states", () => {
  it("not connected offers Connect Apple Health", () => {
    const m = html(props({ night: FIXTURE_NOT_CONNECTED }));
    expect(m).toContain("Connect Apple Health");
    expect(m).not.toContain("Night details");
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
    expect(m).not.toContain('data-testid="sa-lowest"');
    expect(m).toContain("Night details");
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
    expect(q(host, "sa-hero")).not.toBeNull();
    expect(q(host, "sa-no-hr-note")).toBeNull();
    expect(q(host, "sa-hr-card")).not.toBeNull();
    expect(q(host, "sa-lowest")!.textContent).toContain("52 bpm");
    expect(q(host, "sa-readout-stage")!.textContent).toBe("Deep"); // the line starts on the lowest reading
  });

  it("no sleep says so", () => {
    const m = html(props({ night: FIXTURE_NO_SLEEP }));
    expect(m).toContain("No sleep recorded for this night.");
    expect(m).not.toContain("Night details");
  });

  it("shows loading until an injected loader resolves, then the night", async () => {
    const loadNight = vi.fn(async (d: string) => fixtureWeek()[d] ?? FIXTURE_NO_SLEEP);
    const host = mount({ date: FIXTURE_DATE, today: FIXTURE_DATE, onBack: noop, onChangeNight: noop, loadNight });
    expect(q(host, "sa-loading")).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q(host, "sa-hero")).not.toBeNull();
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

  it("Full night opens the landscape view, which closes back to the page", async () => {
    const host = mount(props({}));
    const card = q(host, "sa-full-night")!;
    expect(card.tagName).toBe("BUTTON");
    act(() => card.click());

    const overlay = document.body.querySelector<HTMLElement>('[data-testid="sl-landscape"]');
    expect(overlay).not.toBeNull();
    expect(overlay!.textContent).toContain("Cycle 1");
    expect(overlay!.querySelector('[data-testid="sl-hr-line"]')).not.toBeNull();

    act(() => {
      document.body.querySelector<HTMLElement>('[data-testid="sl-close"]')!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(document.body.querySelector('[data-testid="sl-landscape"]')).toBeNull();
  });
});
