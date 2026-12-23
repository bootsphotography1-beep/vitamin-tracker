import { expect, type Page } from "@playwright/test";
import { openMike, openTab } from "./trainTrendsSeed";

/** A made-up, repeatable week of nights behind a mocked MikeHealth bridge. Not a test itself. */

export interface SleepSeed {
  dark?: boolean;
  reduced?: boolean;
  heart?: "ok" | "empty" | "denied" | "slow";
  stages?: "staged" | "unstaged" | "none";
  inBed?: boolean;
}

export async function openSleepDetails(page: Page, seed: SleepSeed = {}) {
  await page.addInitScript(({ heart, stages, inBed }) => {
    localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    const today = new Date(2026, 11, 22, 12);
    const back = (date: string) => Math.round((today.getTime() - new Date(date + "T12:00").getTime()) / 86_400_000);
    // In bed 11:04 PM, up 6:52 AM. Deep early, REM late, short wakes.
    const night: [string, number][] = [
      ["awake", 14], ["core", 22], ["deep", 38], ["core", 14], ["rem", 9], ["core", 18], ["awake", 4],
      ["core", 12], ["deep", 34], ["core", 24], ["rem", 18], ["awake", 3], ["core", 30], ["deep", 18],
      ["core", 26], ["rem", 26], ["awake", 6], ["core", 46], ["rem", 32], ["awake", 5], ["core", 29],
      ["rem", 36], ["awake", 4],
    ];
    const lengths = [1, 0.9, 1.01, 0.89, 1, 1.03, 0.92];
    const read = (date: string) => {
      const offset = back(date);
      if (offset < 0) return null;
      const [y, m, d] = date.split("-").map(Number);
      const start = new Date(y, m - 1, d - 1, 23, 4 + ((offset * 11) % 25)).getTime();
      let cursor = start;
      const segments = night.map(([stage, minutes], i) => {
        const scale = offset === 0 ? 1 : lengths[offset % 7] * (1 + 0.12 * Math.sin(offset * 2.3 + i * 1.7));
        const from = cursor;
        cursor += Math.max(2, Math.round(minutes * scale)) * 60_000;
        return { stage, from, to: cursor };
      });
      const level: Record<string, number> = { awake: 68, rem: 62, core: 57, deep: 53.5 };
      const samples: { t: string; bpm: number }[] = [];
      let value = 66;
      for (let at = start + 120_000; at < cursor; at += 300_000) {
        const p = (at - start) / (cursor - start);
        const stage = segments.find((s) => at >= s.from && at < s.to)?.stage ?? "core";
        const drift = 4.5 * Math.exp(-p * 9) - 2.6 * Math.exp(-((p - 0.55) ** 2) / 0.045) + 3.5 * p ** 3;
        value += (level[stage] + drift - value) * 0.62;
        samples.push({ t: new Date(at).toISOString(), bpm: Math.round(value + 0.45 * Math.sin(samples.length * 2.1 + offset)) });
      }
      return { start, end: cursor, segments, samples };
    };
    const iso = (ms: number) => new Date(ms).toISOString();
    Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: { MikeHealth: {
      availability: async () => ({ available: true }),
      requestAccess: async () => ({}),
      recentWorkouts: async () => ({ workouts: [] }),
      sleepDuration: async ({ date }: { date: string }) => {
        const n = read(date);
        return { minutes: n ? Math.round(n.segments.filter((s) => s.stage !== "awake").reduce((sum, s) => sum + s.to - s.from, 0) / 60_000) : null };
      },
      sleepStages: async ({ date }: { date: string }) => {
        const n = stages === "none" ? null : read(date);
        if (!n) return { status: "no_data", segments: [] };
        return {
          status: "ready",
          segments: n.segments.map((s) => ({ stage: stages === "unstaged" && s.stage !== "awake" ? "unspecified" : s.stage, startIso: iso(s.from), endIso: iso(s.to) })),
          inBed: inBed ? [{ startIso: iso(n.start), endIso: iso(n.end) }] : [],
        };
      },
      sleepHeartRate: async ({ date }: { date: string }) => {
        if (heart === "slow") await new Promise(() => {});
        if (heart === "empty" || heart === "denied") return { status: heart, samples: [] };
        const n = read(date);
        return n ? { status: "ok", samples: n.samples, restingBpm: 55 } : { status: "empty", samples: [] };
      },
    } } } });
  }, { heart: seed.heart ?? "ok", stages: seed.stages ?? "staged", inBed: seed.inBed ?? true });
  await openMike(page, { dark: seed.dark ?? true, reduced: seed.reduced, health: false });
  await openTab(page, "Trends");
  await page.getByTestId("charts-card-sleep").click();
  await page.getByTestId("charts-card-sleep-details").click();
  await expect(page.getByTestId("sleep-analysis-page")).toBeVisible();
}
