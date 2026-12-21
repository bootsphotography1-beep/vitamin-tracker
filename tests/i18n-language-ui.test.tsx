import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LanguageList } from "../src/components/language/LanguageList";
import { LanguagePill } from "../src/components/language/LanguagePill";
import { LanguageSettings, LanguageSettingsRow } from "../src/components/language/LanguageSettings";
import { CaloriesWidget } from "../src/components/today/TodayWidgets";
import { buildCaloriesLeft } from "../src/components/diaryNutrientPreviewModel";
import { LANGUAGE_STORAGE_KEY, getLocale, savedLanguage, setAppLanguage, setDesktopShell, useT } from "../src/i18n";
import { registerCatalogForTests, resetLocaleForTests, setDeviceLanguageTagsForTests } from "../src/i18n/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function render(node: ReactElement) {
  act(() => root.render(node));
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function Greeting() {
  const t = useT();
  return createElement("p", { "data-testid": "greeting" }, t("Welcome to Mike"));
}

beforeEach(() => {
  resetLocaleForTests();
  window.localStorage.clear();
  setDeviceLanguageTagsForTests(["en-US"]);
  registerCatalogForTests("es", {
    "Welcome to Mike": "Te damos la bienvenida a Mike",
    "Device language": "Idioma del dispositivo",
    Language: "Idioma",
  });
  registerCatalogForTests("ja", { "Welcome to Mike": "Mikeへようこそ" });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetLocaleForTests();
});

describe("language list", () => {
  it("lists every language by its own name, checks the current one", () => {
    render(createElement(LanguageList));
    const rows = host.querySelectorAll('[role="radio"]');
    expect(rows).toHaveLength(10);
    expect(host.querySelector('[data-testid="language-option-es"]')?.textContent).toContain("Español");
    expect(host.querySelector('[data-testid="language-option-ja"]')?.textContent).toContain("日本語");
    expect(host.querySelector('[data-testid="language-option-en"]')?.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[data-testid="language-option-es"] [lang="es"]')).not.toBeNull();
  });

  it("switches the whole app live, with no reload", async () => {
    render(createElement("div", null, createElement(Greeting), createElement(LanguageList)));
    expect(host.querySelector('[data-testid="greeting"]')?.textContent).toBe("Welcome to Mike");

    await click(host.querySelector('[data-testid="language-option-es"]'));
    expect(getLocale()).toBe("es");
    expect(savedLanguage()).toBe("es");
    expect(host.querySelector('[data-testid="greeting"]')?.textContent).toBe("Te damos la bienvenida a Mike");
    expect(host.querySelector('[data-testid="language-option-es"]')?.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[data-testid="language-option-en"]')?.getAttribute("aria-checked")).toBe("false");
    expect(document.documentElement.lang).toBe("es");

    await click(host.querySelector('[data-testid="language-option-ja"]'));
    expect(host.querySelector('[data-testid="greeting"]')?.textContent).toBe("Mikeへようこそ");
  });

  it("falls back to English copy for strings a language has not translated", async () => {
    render(createElement(LanguageList));
    await click(host.querySelector('[data-testid="language-option-ja"]'));
    // "Language" (the list's accessible name) has no Japanese entry in this catalogue.
    expect(host.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Language");
  });
});

describe("Settings › Language", () => {
  it("offers the device language first and checks it while nothing is saved", () => {
    render(createElement(LanguageSettings, { onBack: () => undefined }));
    const device = host.querySelector('[data-testid="language-option-device"]');
    expect(device?.getAttribute("aria-checked")).toBe("true");
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(11);
  });

  it("forgets a saved language when the device language is picked", async () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, "es");
    render(createElement(LanguageSettings, { onBack: () => undefined }));
    expect(host.querySelector('[data-testid="language-option-device"]')?.getAttribute("aria-checked")).toBe("false");
    await click(host.querySelector('[data-testid="language-option-device"]'));
    expect(savedLanguage()).toBeNull();
    expect(getLocale()).toBe("en");
    expect(host.querySelector('[data-testid="language-option-device"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("shows the current language on the Profile row", async () => {
    render(createElement(LanguageSettingsRow, { onOpen: () => undefined }));
    expect(host.querySelector('[data-testid="open-language"]')?.textContent).toContain("English");
  });
});

describe("desktop shell", () => {
  it("hides the pickers while the desktop shell is on screen", async () => {
    setDesktopShell(true);
    render(createElement("div", null, createElement(LanguagePill), createElement(LanguageSettingsRow, { onOpen: () => undefined })));
    await settle();
    expect(host.querySelector('[data-testid="language-pill"]')).toBeNull();
    expect(host.querySelector('[data-testid="open-language"]')).toBeNull();
    act(() => setDesktopShell(false));
    expect(host.querySelector('[data-testid="language-pill"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="open-language"]')).not.toBeNull();
  });
});

describe("onboarding pill", () => {
  it("names the current language and opens the sheet", async () => {
    render(createElement(LanguagePill));
    const pill = host.querySelector('[data-testid="language-pill"]');
    expect(pill?.textContent).toContain("English");
    expect(pill?.getAttribute("aria-expanded")).toBe("false");
    await click(pill);
    expect(pill?.getAttribute("aria-expanded")).toBe("true");
    // The sheet is loaded on demand; wait for the lazy chunk.
    for (let i = 0; i < 20 && !document.querySelector('[data-testid="language-sheet"]'); i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(document.querySelector('[data-testid="language-sheet"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="language-sheet"] [role="radio"]')).toHaveLength(10);
  });

  it("shows the calorie target when a translation puts the word before the number", async () => {
    registerCatalogForTests("fr", {
      "{amount} eaten": "{amount} mangé",
      "{amount} target": "objectif {amount}",
      "{eaten} of {target} kcal eaten": "{eaten} sur {target} kcal mangés",
    });
    await act(async () => {
      await setAppLanguage("fr");
    });
    const totals = { energy: { sum: 852 } } as unknown as Parameters<typeof buildCaloriesLeft>[0];
    const calories = buildCaloriesLeft(totals, 2000, true);
    render(createElement(CaloriesWidget, { size: "medium", calories, onOpen: () => undefined }));
    const caption = host.querySelector(".tw-caption")?.textContent ?? "";
    expect(caption).toMatch(/^852 sur 2\s000 kcal mangés$/u);
  });

  it("keeps an open sheet up when the fast shell's welcome hands over to the app's", async () => {
    render(createElement(LanguagePill));
    await click(host.querySelector('[data-testid="language-pill"]'));
    for (let i = 0; i < 20 && !document.querySelector('[data-testid="language-sheet"]'); i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(document.querySelector('[data-testid="language-sheet"]')).not.toBeNull();

    // The app's welcome replaces the fast shell's: a new pill mounts.
    act(() => root.unmount());
    root = createRoot(host);
    render(createElement(LanguagePill));
    await settle();
    const pill = host.querySelector('[data-testid="language-pill"]');
    expect(pill?.getAttribute("aria-expanded")).toBe("true");
    expect(pill?.getAttribute("data-intro")).toBe("played");
    const sheet = document.querySelector('[data-testid="language-sheet"]');
    expect(sheet).not.toBeNull();
    expect(sheet?.closest(".mike-motion-sheet-root")?.classList.contains("lang-sheet-resumed")).toBe(true);

    // Closing it still works, and the pill follows.
    await act(async () => {
      sheet?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(pill?.getAttribute("aria-expanded")).toBe("false");
  });
});
