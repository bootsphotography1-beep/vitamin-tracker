import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatMessage, messageArguments, messageTags } from "../src/i18n/message";
import { intlTagFor, matchLocale, resolveDeviceLocale } from "../src/i18n/locales";
import {
  LANGUAGE_STORAGE_KEY,
  followDeviceLanguage,
  getAppLanguage,
  getLocale,
  initLocale,
  intlLocale,
  msg,
  preferredLocale,
  savedLanguage,
  setAppLanguage,
  setDesktopShell,
  t,
} from "../src/i18n";
import { registerCatalogForTests, resetLocaleForTests, setDeviceLanguageTagsForTests } from "../src/i18n/store";
import { formatShort, formatLong, relativeDay, relativeLabel, todayKey, addDays } from "../src/lib/dates";
import { groupThousands, formatNumber as formatAmount } from "../src/lib/format";

beforeEach(() => {
  resetLocaleForTests();
  window.localStorage.clear();
});
afterEach(() => {
  resetLocaleForTests();
});

describe("message format (ICU subset)", () => {
  it("fills placeholders and leaves plain text alone", () => {
    expect(formatMessage("Daily targets", undefined, "en-US")).toBe("Daily targets");
    expect(formatMessage("{done} of {total} done", { done: 2, total: 5 }, "en-US")).toBe("2 of 5 done");
  });

  it("picks English plural forms and exact matches", () => {
    const source = "{n, plural, =0 {No foods} one {# food} other {# foods}}";
    expect(formatMessage(source, { n: 0 }, "en-US")).toBe("No foods");
    expect(formatMessage(source, { n: 1 }, "en-US")).toBe("1 food");
    expect(formatMessage(source, { n: 3 }, "en-US")).toBe("3 foods");
  });

  it("uses each language's plural rules", () => {
    // French counts 0 and 1 as "one"; Japanese has a single form.
    expect(formatMessage("{n, plural, one {# repas} other {# repas au total}}", { n: 0 }, "fr")).toBe("0 repas");
    expect(formatMessage("{n, plural, other {#件}}", { n: 1 }, "ja")).toBe("1件");
  });

  it("selects by value, falling back to other", () => {
    const source = "{unit, select, kg {Kilograms} lb {Pounds} other {Units}}";
    expect(formatMessage(source, { unit: "lb" }, "en-US")).toBe("Pounds");
    expect(formatMessage(source, { unit: "st" }, "en-US")).toBe("Units");
  });

  it("returns null for a message that does not parse", () => {
    expect(formatMessage("{n, plural, one {# food}", { n: 1 }, "en-US")).toBeNull();
  });

  it("lists arguments and rich-text tags for catalogue checks", () => {
    expect([...messageArguments("{a} and {n, plural, one {# {b}} other {# {c}}}")].sort()).toEqual(["a", "b", "c", "n"]);
    expect(messageTags("Already have an account? <b>Sign in</b> or <link>help</link>")).toEqual(["b", "link"]);
  });
});

describe("device language resolution", () => {
  it("matches region variants to the shipped language", () => {
    expect(matchLocale("fr-CA")).toBe("fr");
    expect(matchLocale("fr_FR")).toBe("fr");
    expect(matchLocale("de-AT")).toBe("de");
    expect(matchLocale("en-GB")).toBe("en");
    expect(matchLocale("es-419")).toBe("es");
    expect(matchLocale("ja-JP")).toBe("ja");
  });

  it("serves Brazilian Portuguese for every Portuguese", () => {
    expect(matchLocale("pt-BR")).toBe("pt-BR");
    expect(matchLocale("pt-PT")).toBe("pt-BR");
    expect(matchLocale("pt")).toBe("pt-BR");
  });

  it("serves Simplified Chinese only to Simplified readers", () => {
    expect(matchLocale("zh-Hans-CN")).toBe("zh-Hans");
    expect(matchLocale("zh-CN")).toBe("zh-Hans");
    expect(matchLocale("zh-SG")).toBe("zh-Hans");
    expect(matchLocale("zh")).toBe("zh-Hans");
    expect(matchLocale("zh-Hant-TW")).toBeNull();
    expect(matchLocale("zh-TW")).toBeNull();
    expect(matchLocale("zh-HK")).toBeNull();
  });

  it("walks the device list in order and falls back to English", () => {
    expect(resolveDeviceLocale(["nl-NL", "de-DE", "en-US"])).toBe("de");
    expect(resolveDeviceLocale(["zh-Hant-TW", "ja-JP"])).toBe("ja");
    expect(resolveDeviceLocale(["nl-NL", "sv-SE"])).toBe("en");
    expect(resolveDeviceLocale([])).toBe("en");
  });

  it("formats with the device's own region when it speaks the language", () => {
    expect(intlTagFor("fr", ["fr-CA", "en-CA"])).toBe("fr-CA");
    expect(intlTagFor("fr", ["en-US"])).toBe("fr");
    expect(intlTagFor("en", ["en-GB"])).toBe("en-US");
  });
});

describe("app language state", () => {
  it("defaults to the device language when Mike ships it", async () => {
    setDeviceLanguageTagsForTests(["es-MX", "en-US"]);
    registerCatalogForTests("es", {});
    await initLocale();
    expect(getLocale()).toBe("es");
    expect(document.documentElement.lang).toBe("es");
    expect(savedLanguage()).toBeNull();
  });

  it("defaults to English when the device language is not shipped", async () => {
    setDeviceLanguageTagsForTests(["nl-NL"]);
    await initLocale();
    expect(getLocale()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("saves a choice, which then wins over the device language", async () => {
    setDeviceLanguageTagsForTests(["de-DE"]);
    registerCatalogForTests("ja", {});
    await setAppLanguage("ja");
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("ja");
    expect(preferredLocale()).toBe("ja");
    expect(getLocale()).toBe("ja");
    expect(document.documentElement.lang).toBe("ja");
  });

  it("forgets the choice when following the device again", async () => {
    setDeviceLanguageTagsForTests(["fr-CA"]);
    registerCatalogForTests("fr", {});
    registerCatalogForTests("it", {});
    await setAppLanguage("it");
    await followDeviceLanguage();
    expect(savedLanguage()).toBeNull();
    expect(getLocale()).toBe("fr");
    expect(intlLocale()).toBe("fr-CA");
  });

  it("ignores a corrupt saved value", () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, "klingon");
    setDeviceLanguageTagsForTests(["en-US"]);
    expect(savedLanguage()).toBeNull();
    expect(preferredLocale()).toBe("en");
  });

  it("lets the last of overlapping picks win", async () => {
    registerCatalogForTests("es", {});
    registerCatalogForTests("de", {});
    await Promise.all([setAppLanguage("es"), setAppLanguage("de")]);
    expect(getLocale()).toBe("de");
    expect(savedLanguage()).toBe("de");
  });

  it("keeps the desktop shell in English whatever the phone shows", async () => {
    registerCatalogForTests("de", { "Daily targets": "Tagesziele" });
    await setAppLanguage("de");
    expect(t("Daily targets")).toBe("Tagesziele");
    setDesktopShell(true);
    expect(getLocale()).toBe("en");
    expect(getAppLanguage()).toBe("de");
    expect(t("Daily targets")).toBe("Daily targets");
    expect(document.documentElement.lang).toBe("en");
    setDesktopShell(false);
    expect(t("Daily targets")).toBe("Tagesziele");
  });
});

describe("translation lookup", () => {
  it("translates, interpolates and falls back to English for missing keys", async () => {
    registerCatalogForTests("es", {
      "{done} of {total} done": "{done} de {total} listos",
      "Back": "Atrás",
      ["muscle\u0004Back"]: "Espalda",
    });
    await setAppLanguage("es");
    expect(t("{done} of {total} done", { done: 1, total: 3 })).toBe("1 de 3 listos");
    expect(t("Not translated yet")).toBe("Not translated yet");
    expect(t("Back")).toBe("Atrás");
    expect(t.ctx("muscle", "Back")).toBe("Espalda");
    expect(t(msg.ctx("muscle", "Back"))).toBe("Espalda");
  });

  it("falls back to English when a translation is broken", async () => {
    registerCatalogForTests("fr", { "{n, plural, one {# food} other {# foods}}": "{n, plural, one {# aliment}" });
    await setAppLanguage("fr");
    expect(t("{n, plural, one {# food} other {# foods}}", { n: 2 })).toBe("2 foods");
  });

  it("renders English context keys as their English text", () => {
    expect(t.ctx("muscle", "Back")).toBe("Back");
    expect(t(msg.ctx("workout", "Set"))).toBe("Set");
  });
});

describe("dates and numbers", () => {
  it("keeps English formats byte-identical", () => {
    expect(formatShort("2026-11-15")).toBe("Sun, Nov 15");
    expect(formatLong("2026-11-15")).toBe("Sunday, November 15, 2026");
    expect(groupThousands(1300)).toBe("1,300");
    expect(formatAmount(1.25, "g")).toBe("1.3");
    expect(relativeLabel(todayKey())).toBe("Today");
    expect(relativeLabel(addDays(todayKey(), -1))).toBe("Yesterday");
  });

  it("formats dates and numbers in the app language", async () => {
    registerCatalogForTests("de", { Today: "Heute" });
    setDeviceLanguageTagsForTests(["de-DE"]);
    await setAppLanguage("de");
    expect(formatShort("2026-11-15")).toBe("So., 15. Nov.");
    expect(groupThousands(1300)).toBe("1.300");
    expect(formatAmount(1.25, "g")).toBe("1,3");
    expect(relativeLabel(todayKey())).toBe("Heute");
    expect(relativeDay(todayKey())).toBe("today");
    expect(relativeDay(addDays(todayKey(), -1))).toBe("yesterday");
    expect(relativeDay(addDays(todayKey(), -2))).toBeNull();
  });
});
