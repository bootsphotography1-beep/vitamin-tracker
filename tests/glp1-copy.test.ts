import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildMealCheckInWidgetSnapshot, buildMissedMealScheduleItems } from "../src/lib/mealCheckInNotifications";
import { defaultSchedule } from "../src/lib/reminderSchedule";
import { buildPrivatePayload } from "../src/lib/notificationPayload";
import { UNANSWERED_GLP1 as NO_ANSWER } from "../src/lib/glp1Profile";
import {
  FREQUENCY_TITLES,
  GLP1_BUDDY_NAMES,
  GLP1_SETTINGS_COPY,
  glp1MealCopy,
  glp1ReminderCatalogue,
  glp1SettingsDetail,
  glp1SettingsIntro,
  glp1WeeklyCopy,
  type ReminderCopy,
} from "../src/lib/glp1Copy";
import { BUDDIES } from "../src/components/v7/buddies";
import { UNANSWERED_GLP1, type Glp1Profile } from "../src/lib/glp1Profile";

/* Copy rules for everything GLP-1 related. The reminder lines are what the
 * scheduler can send; the Settings lines are what the person reads on screen. */

const BANNED_BRANDS = [
  "ozempic", "wegovy", "rybelsus", "mounjaro", "zepbound", "saxenda", "victoza",
  "trulicity", "byetta", "bydureon", "adlyxin", "soliqua", "xultophy",
  "semaglutide", "tirzepatide", "liraglutide", "dulaglutide", "exenatide", "lixisenatide", "insulin",
];

/** No dosing, no dose or injection timing, no weight-loss or medical claims. */
const BANNED_CLAIMS = /\b(dose|doses|dosing|dosage|injection|injections|inject|injectable|pen|weight|weight-loss|appetite|cure|cures|diagnose|diagnosis|treat|treatment|prevent|prevents|therapy|clinical|medical)\b|lose weight|fat loss|slim/i;

/** Reminder copy never names the medication at all. */
const REMINDER_ONLY_BANNED = /glp|medication|medicine/i;

/** Proper nouns that may start mid-sentence. */
const PROPER_NOUNS = new Set(["Mike", "Cap", "Sprig", "Ringo", "GLP-1"]);

function settingsStrings(): string[] {
  const details: Glp1Profile[] = [
    UNANSWERED_GLP1,
    { onGlp1: false, frequency: null },
    { onGlp1: true, frequency: null },
    { onGlp1: true, frequency: "weekly" },
    { onGlp1: true, frequency: "daily" },
    { onGlp1: true, frequency: "unsure" },
  ];
  const intros = [null, ...BUDDIES.map((b) => b.id)].map((id) => glp1SettingsIntro(id));
  return [
    ...Object.values(GLP1_SETTINGS_COPY),
    ...Object.values(FREQUENCY_TITLES),
    ...details.map(glp1SettingsDetail),
    ...intros,
  ];
}

function reminderStrings(lines: ReminderCopy[]): string[] {
  return lines.flatMap(({ title, subtitle, body }) => [title, subtitle, body]);
}

const ALL_REMINDER_LINES = glp1ReminderCatalogue();
const ALL_STRINGS = [...reminderStrings(ALL_REMINDER_LINES), ...settingsStrings()];

describe("GLP-1 copy rules", () => {
  it("never names a drug brand, a drug class word or insulin", () => {
    for (const text of ALL_STRINGS) {
      for (const brand of BANNED_BRANDS) {
        expect(text.toLowerCase(), `"${text}" contains "${brand}"`).not.toContain(brand);
      }
    }
  });

  it("never says deficient or deficiency", () => {
    for (const text of ALL_STRINGS) {
      expect(text, `"${text}"`).not.toMatch(/deficien/i);
    }
  });

  it("makes no dosing, dose-timing, weight-loss or medical claim", () => {
    for (const text of ALL_STRINGS) {
      expect(text, `"${text}"`).not.toMatch(BANNED_CLAIMS);
    }
  });

  it("keeps the medication out of every reminder", () => {
    for (const text of reminderStrings(ALL_REMINDER_LINES)) {
      expect(text, `"${text}"`).not.toMatch(REMINDER_ONLY_BANNED);
    }
  });

  it("uses sentence case and never all caps", () => {
    for (const text of ALL_STRINGS) {
      const allCapsWords = text.match(/\b[A-Z]{2,}\b/g)?.filter((word) => word !== "GLP") ?? [];
      expect(allCapsWords, `"${text}"`).toEqual([]);
    }
    for (const text of reminderStrings(ALL_REMINDER_LINES)) {
      const sentences = text.split(/[.!?]\s+|[.!?]$/).map((s) => s.trim()).filter(Boolean);
      for (const sentence of sentences) {
        expect(sentence[0], `"${sentence}" starts lower case`).toMatch(/[A-Z0-9]/);
        const midSentenceCaps = sentence.split(/\s+/).slice(1).filter((word) => /^[A-Z]/.test(word) && !PROPER_NOUNS.has(word));
        expect(midSentenceCaps, `"${sentence}" has capitals mid-sentence`).toEqual([]);
      }
    }
  });

  it("keeps lock-screen lines short", () => {
    for (const { subtitle, body } of ALL_REMINDER_LINES) {
      expect(subtitle.length).toBeLessThanOrEqual(80);
      expect(body.length).toBeLessThanOrEqual(80);
    }
  });

  it("speaks as the chosen buddy, with that buddy's name as the title", () => {
    expect(GLP1_BUDDY_NAMES).toEqual(Object.fromEntries(BUDDIES.map((b) => [b.id, b.name])));
    for (const buddy of BUDDIES) {
      expect(glp1MealCopy(buddy.id, "lunch", false).title).toBe(buddy.name);
      expect(glp1WeeklyCopy(buddy.id).title).toBe(buddy.name);
    }
  });

  it("falls back to Mike as the title when no buddy is chosen", () => {
    expect(glp1MealCopy(null, "dinner", false).title).toBe("Mike");
    expect(glp1WeeklyCopy(null).title).toBe("Mike");
  });

  it("keeps the approved tailored content: small meals, protein, micronutrients, water", () => {
    const dinner = glp1MealCopy("cap", "dinner", false).subtitle;
    expect(dinner).toContain("Smaller portions");
    expect(dinner).toContain("micronutrient-rich food");
    expect(glp1MealCopy("cap", "breakfast", false).subtitle).toContain("protein");
    expect(glp1MealCopy("cap", "lunch", false).subtitle).toContain("Water");
  });
});

/* No meal ideas or suggestions anywhere a notification or the Today widget can speak. The
 * feature is not designed yet, so none of its wording may reach the lock screen or the widget. */
describe("no meal ideas or suggestions in notification copy", () => {
  const BANNED = /meal[\s-]?ideas?|suggest/i;
  const NOW = new Date("2026-12-10T09:00:00Z");
  const profiles = [NO_ANSWER, { onGlp1: false, frequency: null }, { onGlp1: true, frequency: null }, { onGlp1: true, frequency: "daily" as const }, { onGlp1: true, frequency: "weekly" as const }];
  const water = { id: "w", date: "2026-12-10", meal: "snacks" as const, foodId: "water", name: "Water", grams: 250, addedAt: 1 };

  it("bans the phrase in every scheduled item, widget snapshot and payload the code can produce", () => {
    const strings: string[] = [];
    for (const glp1 of profiles) {
      for (const buddy of [null, "cap", "sprig", "ringo"] as const) {
        for (const privacyMode of ["private", "progress"] as const) {
          for (const diary of [[], [water]]) {
            const input = { schedule: defaultSchedule("UTC"), diary, energyLogged: null, energyTarget: 2000, streakDays: 0, privacyMode, now: NOW, glp1, buddy };
            for (const item of buildMissedMealScheduleItems(input)) strings.push(item.title, item.subtitle, item.body);
            const widget = buildMealCheckInWidgetSnapshot(input);
            strings.push(widget.headline, widget.footer, widget.timeRange ?? "");
          }
        }
      }
    }
    const payload = buildPrivatePayload("occ_0123456789abcdef");
    strings.push(payload.title, payload.body, payload.hint);
    strings.push(...reminderStrings(ALL_REMINDER_LINES));
    for (const text of strings) {
      expect(text, `"${text}"`).not.toMatch(BANNED);
    }
  });

  it("bans the phrase in the native lock-screen copy", () => {
    const swift = readFileSync(join(__dirname, "..", "native/ios/App/App/MikeNotificationsPlugin.swift"), "utf8");
    expect(swift).not.toMatch(BANNED);
  });

  it("uses the neutral private lines for the lock screen and the widget", () => {
    const [mealItem] = buildMissedMealScheduleItems({ schedule: defaultSchedule("UTC"), diary: [], energyLogged: null, energyTarget: 2000, streakDays: 0, privacyMode: "private", now: NOW, glp1: { onGlp1: true, frequency: "daily" } });
    expect(mealItem).toMatchObject({ title: "Mike", subtitle: "Time to log a meal.", body: "Open Mike when you're ready." });
    const widget = buildMealCheckInWidgetSnapshot({ schedule: defaultSchedule("UTC"), diary: [], energyLogged: null, energyTarget: 2000, streakDays: 0, privacyMode: "private", now: NOW });
    expect(widget).toMatchObject({ headline: "Time to log a meal.", footer: "Open Mike when you're ready." });
  });
});

