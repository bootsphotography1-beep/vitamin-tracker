import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  glp1ProfileFromStored,
  reminderCadence,
  storedFromGlp1Profile,
  tailorsReminders,
  UNANSWERED_GLP1,
  type Glp1Profile,
} from "../src/lib/glp1Profile";
import { glp1SettingsDetail } from "../src/lib/glp1Copy";

const KEY = "mike.device-prefs.v1";

describe("GLP-1 profile: what the stored answers mean", () => {
  it("reads Yes with its frequency, No without one, and unanswered as unanswered", () => {
    expect(glp1ProfileFromStored({ glp1: "yes", glp1Schedule: "weekly" })).toEqual({ onGlp1: true, frequency: "weekly" });
    expect(glp1ProfileFromStored({ glp1: "yes", glp1Schedule: null })).toEqual({ onGlp1: true, frequency: null });
    expect(glp1ProfileFromStored({ glp1: "no", glp1Schedule: "daily" })).toEqual({ onGlp1: false, frequency: null });
    expect(glp1ProfileFromStored({ glp1: null, glp1Schedule: null })).toEqual(UNANSWERED_GLP1);
    expect(glp1ProfileFromStored({ glp1: null, glp1Schedule: "daily" })).toEqual(UNANSWERED_GLP1);
  });

  it("writes No without a frequency, and clearing removes both answers", () => {
    expect(storedFromGlp1Profile({ onGlp1: false, frequency: "weekly" })).toEqual({ glp1: "no", glp1Schedule: null });
    expect(storedFromGlp1Profile({ onGlp1: null, frequency: "daily" })).toEqual({ glp1: null, glp1Schedule: null });
    expect(storedFromGlp1Profile({ onGlp1: true, frequency: "unsure" })).toEqual({ glp1: "yes", glp1Schedule: "unsure" });
  });

  it("round-trips every profile", () => {
    const profiles: Glp1Profile[] = [
      { onGlp1: true, frequency: "weekly" },
      { onGlp1: true, frequency: "daily" },
      { onGlp1: true, frequency: "unsure" },
      { onGlp1: true, frequency: null },
      { onGlp1: false, frequency: null },
      { onGlp1: null, frequency: null },
    ];
    for (const profile of profiles) {
      expect(glp1ProfileFromStored(storedFromGlp1Profile(profile))).toEqual(profile);
    }
  });

  it("tailors reminders only for Yes", () => {
    expect(tailorsReminders({ onGlp1: true, frequency: null })).toBe(true);
    expect(tailorsReminders({ onGlp1: false, frequency: null })).toBe(false);
    expect(tailorsReminders(UNANSWERED_GLP1)).toBe(false);
    expect(tailorsReminders(null)).toBe(false);
    expect(tailorsReminders(undefined)).toBe(false);
  });

  it("changes cadence only for Yes with Weekly", () => {
    expect(reminderCadence({ onGlp1: true, frequency: "weekly" })).toBe("weekly-check-in");
    expect(reminderCadence({ onGlp1: true, frequency: "daily" })).toBe("meal-check-ins");
    expect(reminderCadence({ onGlp1: true, frequency: "unsure" })).toBe("meal-check-ins");
    expect(reminderCadence({ onGlp1: true, frequency: null })).toBe("meal-check-ins");
    expect(reminderCadence({ onGlp1: false, frequency: "weekly" })).toBe("meal-check-ins");
    expect(reminderCadence(UNANSWERED_GLP1)).toBe("meal-check-ins");
    expect(reminderCadence(null)).toBe("meal-check-ins");
    expect(reminderCadence(undefined)).toBe("meal-check-ins");
  });

  it("labels the More row for every state", () => {
    expect(glp1SettingsDetail(UNANSWERED_GLP1)).toBe("Not set");
    expect(glp1SettingsDetail({ onGlp1: false, frequency: null })).toBe("No");
    expect(glp1SettingsDetail({ onGlp1: true, frequency: null })).toBe("Yes");
    expect(glp1SettingsDetail({ onGlp1: true, frequency: "weekly" })).toBe("Yes, weekly");
    expect(glp1SettingsDetail({ onGlp1: true, frequency: "daily" })).toBe("Yes, daily");
    expect(glp1SettingsDetail({ onGlp1: true, frequency: "unsure" })).toBe("Yes, not sure");
  });
});

describe("devicePrefs is the only place the answers are stored", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.resetModules();
  });
  afterEach(() => window.localStorage.clear());

  it("setGlp1Profile writes through the stored fields and keeps the rest of the prefs", async () => {
    const store = await import("../src/state/devicePrefs");
    store.setDevicePrefs({ agentRowDismissed: true });
    store.setGlp1Profile({ onGlp1: true, frequency: "daily" });
    expect(store.getDevicePrefs()).toMatchObject({ agentRowDismissed: true, glp1: "yes", glp1Schedule: "daily" });
    store.setGlp1Profile({ onGlp1: false, frequency: "weekly" });
    expect(store.getDevicePrefs()).toMatchObject({ glp1: "no", glp1Schedule: null, agentRowDismissed: true });
    store.setGlp1Profile(UNANSWERED_GLP1);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toMatchObject({ glp1: null, glp1Schedule: null, agentRowDismissed: true });
  });
});
