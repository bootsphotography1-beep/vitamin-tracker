import { beforeEach } from "vitest";
import { setMikeClockForTests } from "../src/lib/mikeMealMoment";
import { setBloodBuddySuggestionsEnabledForTests } from "../src/lib/shadowFoods/flag";

// Mike reads the time of day for meal ideas; pin it so no test depends on the
// hour the suite runs at (tests that care pass `now` explicitly).
setMikeClockForTests(() => new Date(2026, 11, 7, 17, 30));

// The Blood Buddy suggestions flag is off by default in code (build 152). The shadow-foods suites exercise the feature, so they
// run with it on; tests/shadow-foods-flag.test.ts covers the off state.
setBloodBuddySuggestionsEnabledForTests(true);

/** happy-dom in this vitest setup does not ship a working localStorage.
 *  Install a spec-compatible in-memory polyfill so storage.ts behaves as in
 *  a browser, and reset it between tests for isolation. */

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const hasWorkingStorage = (() => {
  try {
    const w = (globalThis as { window?: { localStorage?: Storage } }).window;
    if (!w?.localStorage) return false;
    w.localStorage.setItem("__probe__", "1");
    w.localStorage.removeItem("__probe__");
    return true;
  } catch {
    return false;
  }
})();

if (!hasWorkingStorage) {
  const storage = new MemoryStorage();
  // happy-dom populates globalThis with window globals, so one definition
  // serves both `globalThis.localStorage` and `window.localStorage`.
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
}

beforeEach(() => {
  const w = (globalThis as { window?: { localStorage?: Storage } }).window;
  w?.localStorage?.clear();
  if (typeof document !== "undefined") delete document.documentElement.dataset.mikeTheme;
});
