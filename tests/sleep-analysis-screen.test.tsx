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

  it("draws the stages-only card and no heart-rate line, axis or scrub", () => {
    expect(markup).toContain('data-testid="sa-stages-button"');
    expect(markup).toContain("Stages");
    expect(markup).toContain("Full night");
    expect(markup).toContain("Awake");
    expect(markup).toContain("REM");
    expect((markup.match(/data-stage="(awake|rem|core|deep)"/g) ?? []).length).toBeGreaterThan(10);
    expect(markup).toContain("1h 50m"); // Deep
    expect(markup).toContain("2h 20m"); // REM
    expect(markup).not.toContain('data-testid="sa-hr-line"');
    expect(markup).not.toContain('data-testid="sa-surface"');
    expect(markup).not.toContain('role="slider"');
    expect(markup).not.toContain('data-testid="sa-readout"');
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
    expect(q(host, "sa-hr-card")).not.toBeNull();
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

  it("the whole stages card opens the landscape view, which closes back to the page", async () => {
    const host = mount(props({}));
    const card = q(host, "sa-stages-button")!;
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
