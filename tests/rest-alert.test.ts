import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { startRest } from "../src/lib/train/rest";
import { newLift, plans, type Draft } from "../src/lib/train/workout";
import { restAlert, workoutActivity } from "../src/lib/train/workoutActivity";

const NOW = 1_766_500_000_000;

describe("the rest notification", () => {
  it.each([[90, "1:30"], [45, "0:45"], [600, "10:00"], [3599, "59:59"]])("a %d second rest says %s", (seconds, time) => {
    expect(restAlert(startRest("row", seconds, NOW), true)).toEqual({
      endAt: NOW + seconds * 1000, sound: true, tone: "classic-bell", volume: 1, title: "Rest is up",
      body: `${time} of rest done. Time for your next set.`,
      template: "{time} of rest done. Time for your next set.",
    });
  });

  it("rings with the sound the person picked, and with the bell for one this version doesn't know", () => {
    const timer = startRest("row", 90, NOW);
    expect(restAlert(timer, true, "warm-gong").tone).toBe("warm-gong");
    expect(restAlert(timer, true, "retired" as never).tone).toBe("classic-bell");
  });

  it("carries the volume, and makes no sound at zero", () => {
    const timer = startRest("row", 90, NOW);
    expect(restAlert(timer, true, undefined, 50)).toMatchObject({ sound: true, volume: 0.25 });
    expect(restAlert(timer, true, undefined, 0)).toMatchObject({ sound: false, volume: 0 });
  });

  it("clears with endAt 0 and still hands over the copy for a rest the strap starts", () => {
    expect(restAlert(undefined, false)).toMatchObject({ endAt: 0, sound: false, body: "", title: "Rest is up", template: expect.stringContaining("{time}") });
  });

  it("keeps {time} in every language, so the native side can fill it in", () => {
    const files = readdirSync("src/i18n/locales").filter(name => !name.includes("content"));
    expect(files.length).toBe(9);
    for (const file of files) {
      const catalog = JSON.parse(readFileSync(`src/i18n/locales/${file}`, "utf8"));
      expect(catalog["{time} of rest done. Time for your next set."], file).toContain("{time}");
    }
  });
});

describe("the Live Activity payload", () => {
  const slot = plans[0]!.days[0]!.slots[0]!;
  const draft = { id: "d", name: "Push", unit: "kg", start: NOW - 60_000, lifts: [newLift(slot)] } as unknown as Draft;

  it("carries the start and end of a running rest in epoch milliseconds", () => {
    const timer = startRest(draft.lifts[0]!.rows[0]!.id, 90, NOW)!;
    expect(workoutActivity({ ...draft, timer })).toMatchObject({ draftId: "d", startedAt: NOW - 60_000, restStart: NOW, restEnd: NOW + 90_000, restLabel: "Rest" });
  });

  it("sends 0 between rests", () => {
    expect(workoutActivity(draft)).toMatchObject({ restStart: 0, restEnd: 0 });
  });
});
