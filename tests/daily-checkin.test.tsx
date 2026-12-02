// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDailyCheckInSyncPayload,
  DAILY_CHECKIN_CHANGED_EVENT,
  isMiddayCheckInWindow,
  localDayKey,
  sanitizeDailyCheckIns,
  summarizeDailyCheckIn,
  upsertDailyCheckIn,
  type DailyCheckInEntry,
} from "../src/lib/dailyCheckIn";
import {
  defaultState,
  loadState,
  readDailyCheckIns,
  saveState,
  STORAGE_KEY,
  writeDailyCheckIns,
} from "../src/lib/storage";
import { haptic } from "../src/lib/haptics";
import { DailyCheckInBand, DailyCheckInBandBody, dailyCheckInBandView } from "../src/components/DailyCheckInBand";
import { DailyCheckInSheet } from "../src/components/DailyCheckInSheet";

vi.mock("../src/lib/haptics", () => ({ haptic: vi.fn() }));

const DAY = "2026-11-30";
const NEXT = "2026-12-01";
// Local wall-clock times: the band reads local hours, so build dates from parts.
const at = (hour: number, minute = 0) => new Date(2026, 10, 30, hour, minute);

function entry(overrides: Partial<DailyCheckInEntry> = {}): DailyCheckInEntry {
  return { date: DAY, mood: 4, tags: ["Energized", "Focused"], updatedAt: 100, ...overrides };
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(haptic).mockClear();
});

describe("daily check-in model", () => {
  it("keeps valid rows and drops malformed ones one by one", () => {
    const cleaned = sanitizeDailyCheckIns([
      entry(),
      { date: "2026-13-40", mood: 3, tags: [], updatedAt: 1 },
      { date: NEXT, mood: 9, tags: [], updatedAt: 1 },
      { date: NEXT, mood: 2.5, tags: [], updatedAt: 1 },
      { date: NEXT, mood: 2, tags: [], updatedAt: "soon" },
      null,
      "Good",
    ]);
    expect(cleaned).toEqual([entry()]);
  });

  it("treats a missing list as empty, so legacy payloads read as no check-ins", () => {
    expect(sanitizeDailyCheckIns(undefined)).toEqual([]);
    expect(sanitizeDailyCheckIns("nope")).toEqual([]);
  });

  it("keeps one entry per day: the most recently updated row wins", () => {
    const cleaned = sanitizeDailyCheckIns([entry({ mood: 2, updatedAt: 50 }), entry({ mood: 5, updatedAt: 90 })]);
    expect(cleaned).toEqual([entry({ mood: 5, updatedAt: 90 })]);
  });

  it("trims and caps tags and the note", () => {
    const [cleaned] = sanitizeDailyCheckIns([
      entry({ tags: ["  Calm  ", "Calm", "", 7 as unknown as string], note: `  ${"x".repeat(400)}  ` }),
    ]);
    expect(cleaned.tags).toEqual(["Calm"]);
    expect(cleaned.note).toHaveLength(280);
  });

  it("upserts: a same-day edit replaces that day's entry and leaves other days alone", () => {
    const first = upsertDailyCheckIn([], { date: DAY, mood: 3, tags: ["Tired"] }, 10);
    const other = upsertDailyCheckIn(first, { date: NEXT, mood: 5 }, 20);
    const edited = upsertDailyCheckIn(other, { date: DAY, mood: 4, tags: ["Calm"], note: "Better after a walk" }, 30);
    expect(edited).toEqual([
      { date: DAY, mood: 4, tags: ["Calm"], note: "Better after a walk", updatedAt: 30 },
      { date: NEXT, mood: 5, tags: [], updatedAt: 20 },
    ]);
    expect(first[0].mood).toBe(3);
  });

  it("refuses an invalid date or mood instead of writing it", () => {
    expect(() => upsertDailyCheckIn([], { date: "tomorrow", mood: 3 }, 1)).toThrow();
    expect(() => upsertDailyCheckIn([], { date: DAY, mood: 0 as unknown as 1 }, 1)).toThrow();
  });

  it("builds the signed-in sync payload from sanitized check-ins only", () => {
    const payload = buildDailyCheckInSyncPayload({ dailyCheckIns: [entry(), { bad: true } as unknown as DailyCheckInEntry] });
    expect(payload).toEqual({ dailyCheckIns: [entry()] });
    expect(buildDailyCheckInSyncPayload({})).toEqual({ dailyCheckIns: [] });
  });

  it("summarises mood and tags on one line", () => {
    expect(summarizeDailyCheckIn(entry())).toBe("Good · Energized, Focused");
    expect(summarizeDailyCheckIn({ mood: 1, tags: [] })).toBe("Awful");
  });

  it("uses the 12:00 to 17:00 local window for the midday band", () => {
    expect(isMiddayCheckInWindow(at(11, 59))).toBe(false);
    expect(isMiddayCheckInWindow(at(12, 0))).toBe(true);
    expect(isMiddayCheckInWindow(at(16, 59))).toBe(true);
    expect(isMiddayCheckInWindow(at(17, 0))).toBe(false);
  });

  it("derives the local day key from the device clock", () => {
    expect(localDayKey(at(0, 5))).toBe(DAY);
    expect(localDayKey(at(23, 59))).toBe(DAY);
  });
});

describe("daily check-in storage in bloom:v1", () => {
  const legacyPayload = {
    version: 1,
    diary: [{ id: "e1", date: DAY, foodId: "banana", grams: 110, name: "Banana", meal: "breakfast", addedAt: 1 }],
    customFoods: [],
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
  };

  it("loads a payload written before check-ins existed, unchanged and without error", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyPayload));
    const { state, error } = loadState();
    expect(error).toBeNull();
    expect(state.diary).toEqual(legacyPayload.diary);
    expect(state.dailyCheckIns).toBeUndefined();
    expect(readDailyCheckIns()).toEqual([]);
  });

  it("writes check-ins inside bloom:v1 and keeps every other field on disk", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyPayload));
    expect(writeDailyCheckIns([entry()])).toBeNull();
    const onDisk = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(onDisk.diary).toEqual(legacyPayload.diary);
    expect(onDisk.dailyCheckIns).toEqual([entry()]);
    expect(readDailyCheckIns()).toEqual([entry()]);
    expect(loadState().state.dailyCheckIns).toEqual([entry()]);
  });

  it("removes the field when the last check-in is cleared", () => {
    writeDailyCheckIns([entry()]);
    expect(writeDailyCheckIns([])).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}")).not.toHaveProperty("dailyCheckIns");
  });

  it("keeps check-ins through a full saveState round trip", () => {
    saveState({ ...defaultState(), dailyCheckIns: [entry()] });
    expect(loadState().state.dailyCheckIns).toEqual([entry()]);
  });

  it("never overwrites a saved payload it cannot read", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not json");
    const error = writeDailyCheckIns([entry()]);
    expect(error).toMatch(/unreadable/);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("{not json");
  });

  it("announces a change so open surfaces re-read the list", () => {
    const seen = vi.fn();
    window.addEventListener(DAILY_CHECKIN_CHANGED_EVENT, seen);
    writeDailyCheckIns([entry()]);
    window.removeEventListener(DAILY_CHECKIN_CHANGED_EVENT, seen);
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe("Today band states", () => {
  it("shows the midday band inside the window when unanswered", () => {
    expect(dailyCheckInBandView(undefined, at(13))).toBe("midday");
  });

  it("shows the compact prompt outside the window when unanswered", () => {
    expect(dailyCheckInBandView(undefined, at(9))).toBe("compact");
    expect(dailyCheckInBandView(undefined, at(18))).toBe("compact");
  });

  it("collapses to the summary once answered, at any hour", () => {
    expect(dailyCheckInBandView(entry(), at(13))).toBe("summary");
    expect(dailyCheckInBandView(entry(), at(20))).toBe("summary");
  });

  it("renders the midday band: accent-soft, curious Mike, five faces, none pre-selected", () => {
    const html = renderToStaticMarkup(<DailyCheckInBandBody view="midday" onPickMood={() => {}} onOpen={() => {}} onEdit={() => {}} />);
    expect(html).toContain("How are you feeling today?");
    expect(html).toContain("mike-checkin-band");
    expect(html).toContain('data-expression="curious"');
    expect(html).toContain('aria-label="Mike, curious"');
    expect(html.match(/class="mike-checkin-face"/g)).toHaveLength(5);
    for (const label of ["Awful, 1 of 5", "Low, 2 of 5", "Okay, 3 of 5", "Good, 4 of 5", "Great, 5 of 5"]) {
      expect(html).toContain(`aria-label="${label}"`);
    }
    expect(html).not.toContain('aria-pressed="true"');
  });

  it("renders the compact prompt as one row with no faces", () => {
    const html = renderToStaticMarkup(<DailyCheckInBandBody view="compact" onPickMood={() => {}} onOpen={() => {}} onEdit={() => {}} />);
    expect(html).toContain("How are you feeling today?");
    expect(html).toContain("mike-checkin-row");
    expect(html).not.toContain("mike-checkin-face");
  });

  it("renders the answered summary with mood, tags and an Edit control", () => {
    const html = renderToStaticMarkup(<DailyCheckInBandBody view="summary" entry={entry()} onPickMood={() => {}} onOpen={() => {}} onEdit={() => {}} />);
    expect(html).toContain("Good · Energized, Focused");
    expect(html).toContain("Edit today&#x27;s check-in");
    expect(html).not.toContain("mike-checkin-face");
  });

  it("renders a blank sheet with Save disabled until a face is chosen", () => {
    const html = renderToStaticMarkup(<DailyCheckInSheet date={DAY} onSave={() => null} onClose={() => {}} />);
    expect(html).toContain("How are you feeling?");
    expect(html).toMatch(/<button[^>]*class="mike-checkin-save"[^>]*disabled/);
    expect(html).not.toContain('aria-pressed="true"');
    expect(html.match(/class="mike-checkin-tag"/g)).toHaveLength(6);
  });
});

describe("DailyCheckInBand interaction", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const button = (label: string) => {
    const found = [...container.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
    if (!found) throw new Error(`No button "${label}"`);
    return found;
  };

  it("picks a face, adds a tag, saves once, then collapses and edits the same day", () => {
    act(() => root.render(<DailyCheckInBand now={at(13, 15)} />));
    expect(container.querySelector(".mike-checkin-band")).not.toBeNull();

    // Tapping a face on the band opens the sheet with that face selected.
    act(() => button("Good, 4 of 5").click());
    expect(haptic).toHaveBeenCalledWith("selection");
    const sheetFace = container.querySelector('.mike-checkin-sheet button[aria-label="Good, 4 of 5"]');
    expect(sheetFace?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector<HTMLButtonElement>(".mike-checkin-save")?.disabled).toBe(false);

    act(() => button("Energized").click());
    act(() => button("Save check-in").click());
    expect(haptic).toHaveBeenCalledWith("success");

    expect(readDailyCheckIns()).toEqual([expect.objectContaining({ date: DAY, mood: 4, tags: ["Energized"] })]);
    expect(container.querySelector(".mike-checkin-sheet")).toBeNull();
    expect(container.querySelector(".mike-checkin-summary")?.textContent).toContain("Good · Energized");

    // Same-day edit overwrites the single entry for today.
    act(() => button("Edit today's check-in").click());
    expect(container.querySelector('.mike-checkin-sheet button[aria-label="Good, 4 of 5"]')?.getAttribute("aria-pressed")).toBe("true");
    act(() => (container.querySelector('.mike-checkin-sheet button[aria-label="Great, 5 of 5"]') as HTMLButtonElement).click());
    act(() => button("Save check-in").click());

    const saved = readDailyCheckIns();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual(expect.objectContaining({ date: DAY, mood: 5, tags: ["Energized"] }));
  });

  it("keeps the sheet open and shows the error when the save cannot be written", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not json");
    act(() => root.render(<DailyCheckInBand now={at(9)} />));
    act(() => button("How are you feeling today?").click());
    act(() => (container.querySelector('.mike-checkin-sheet button[aria-label="Okay, 3 of 5"]') as HTMLButtonElement).click());
    act(() => button("Save check-in").click());
    expect(container.querySelector(".mike-checkin-sheet")).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/unreadable/);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("{not json");
  });

  it("re-reads check-ins that change elsewhere, so the band collapses without a reload", () => {
    act(() => root.render(<DailyCheckInBand now={at(14)} />));
    expect(container.querySelector(".mike-checkin-band")).not.toBeNull();
    act(() => {
      writeDailyCheckIns(upsertDailyCheckIn([], { date: DAY, mood: 2 }, 5));
    });
    expect(container.querySelector(".mike-checkin-summary")?.textContent).toContain("Low");
    expect(container.querySelector(".mike-checkin-band")).toBeNull();
  });
});
