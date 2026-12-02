/** Daily streak display and pop-up preferences. Stored independently in
 *  localStorage so toggling doesn't rewrite `bloom:v1` diary data. */

export const STREAKS_VISIBLE_KEY = "mike:streaks-visible:v1";
export const STREAK_POPUPS_KEY = "mike:streak-popups:v1";
export const STREAK_PREFS_EVENT = "mike:streak-prefs-change";

let memoryStreaksVisible = true;
let memoryStreakPopups = true;

function readFlag(key: string, memoryFallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return true;
    return raw !== "0" && raw !== "false";
  } catch {
    return memoryFallback;
  }
}

function writeFlag(key: string, value: boolean, updateMemory: (v: boolean) => void): boolean {
  updateMemory(value);
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Still reflect in-memory within this session when storage is blocked.
  }
  try {
    window.dispatchEvent(new CustomEvent(STREAK_PREFS_EVENT, { detail: { key, value } }));
  } catch {
    // Headless environments without CustomEvent ignore event dispatch.
  }
  return true;
}

export function isStreaksVisible(): boolean {
  return readFlag(STREAKS_VISIBLE_KEY, memoryStreaksVisible);
}

export function setStreaksVisible(visible: boolean): boolean {
  return writeFlag(STREAKS_VISIBLE_KEY, visible, (v) => {
    memoryStreaksVisible = v;
  });
}

export function isStreakPopupsEnabled(): boolean {
  return readFlag(STREAK_POPUPS_KEY, memoryStreakPopups);
}

export function setStreakPopupsEnabled(enabled: boolean): boolean {
  return writeFlag(STREAK_POPUPS_KEY, enabled, (v) => {
    memoryStreakPopups = v;
  });
}
