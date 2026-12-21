import { loadSessions, type MikeChatSession } from "./mikeChatHistory";
import type { NutritionProfile } from "./nutrientReference";
import { t } from "../i18n";

export const GETTING_STARTED_STORAGE_KEY = "mike:getting-started:v1";
export const GETTING_STARTED_EVENT = "mike:getting-started-changed";

export type GettingStartedStepId =
  | "targets"
  | "first-meal"
  | "weigh-measure"
  | "trends"
  | "ask-mike";

export interface GettingStartedSignals {
  readonly measuringGuideOpened: boolean;
  readonly trendsOpened: boolean;
  readonly chatSent: boolean;
  readonly dismissed: boolean;
}

export interface GettingStartedStep {
  readonly id: GettingStartedStepId;
  readonly number: 1 | 2 | 3 | 4 | 5;
  readonly title: string;
  readonly actionLabel: string;
  readonly actionAriaLabel: string;
  readonly done: boolean;
}

export interface GettingStartedChecklistState {
  readonly steps: readonly GettingStartedStep[];
  readonly completedCount: number;
  readonly totalCount: 5;
  readonly allDone: boolean;
  readonly dismissed: boolean;
  readonly visible: boolean;
}

const DEFAULT_SIGNALS: GettingStartedSignals = {
  measuringGuideOpened: false,
  trendsOpened: false,
  chatSent: false,
  dismissed: false,
};

function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function readGettingStartedSignals(): GettingStartedSignals {
  const storage = safeLocalStorage();
  if (!storage) return DEFAULT_SIGNALS;
  try {
    const raw = storage.getItem(GETTING_STARTED_STORAGE_KEY);
    if (!raw) return DEFAULT_SIGNALS;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_SIGNALS;
    }
    const record = parsed as Record<string, unknown>;
    if ("version" in record && record.version !== 1) {
      return DEFAULT_SIGNALS;
    }
    return {
      measuringGuideOpened: record.measuringGuideOpened === true,
      trendsOpened: record.trendsOpened === true,
      chatSent: record.chatSent === true,
      dismissed: record.dismissed === true,
    };
  } catch {
    return DEFAULT_SIGNALS;
  }
}

function setSignalFlag(flag: keyof GettingStartedSignals): void {
  const current = readGettingStartedSignals();
  if (current[flag]) return;

  const next: GettingStartedSignals = {
    ...current,
    [flag]: true,
  };

  const storage = safeLocalStorage();
  if (storage) {
    try {
      storage.setItem(
        GETTING_STARTED_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          measuringGuideOpened: next.measuringGuideOpened,
          trendsOpened: next.trendsOpened,
          chatSent: next.chatSent,
          dismissed: next.dismissed,
        }),
      );
    } catch {
      // Ignore quota/private-mode storage failures.
    }
  }

  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event(GETTING_STARTED_EVENT));
    }
  } catch {
    // Ignore event dispatch failures in non-DOM environments.
  }
}

export function recordMeasuringGuideOpened(): void {
  setSignalFlag("measuringGuideOpened");
}

export function recordTrendsOpened(): void {
  setSignalFlag("trendsOpened");
}

export function recordChatSent(): void {
  setSignalFlag("chatSent");
}

export function dismissGettingStarted(): void {
  setSignalFlag("dismissed");
}

export function resetGettingStartedForTests(): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(GETTING_STARTED_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}

export function hasNutritionProfileTargets(
  profile: NutritionProfile | null | undefined,
): boolean {
  if (!profile) return false;
  return Boolean(
    profile.sex ||
      profile.age != null ||
      profile.ageBand ||
      profile.heightCm != null ||
      profile.weightKg != null ||
      profile.activity ||
      profile.goal ||
      profile.goalDeltaKg != null ||
      profile.goalPaceKgPerWeek != null ||
      profile.calorieMode === "manual",
  );
}

export function hasSentMikeChatHistory(
  sessions?: readonly MikeChatSession[],
): boolean {
  const list = sessions ?? loadSessions();
  return list.some(
    (session) =>
      Array.isArray(session.messages) &&
      session.messages.some((message) => message.role === "user"),
  );
}

export function buildGettingStartedState(input: {
  profile: NutritionProfile | null | undefined;
  diaryCount: number;
  signals?: GettingStartedSignals;
  hasChatHistory?: boolean;
}): GettingStartedChecklistState {
  const signals = input.signals ?? readGettingStartedSignals();
  const hasChatHistory = input.hasChatHistory ?? hasSentMikeChatHistory();

  const steps: readonly GettingStartedStep[] = [
    {
      id: "targets",
      number: 1,
      title: t("Set your targets"),
      actionLabel: t("Set up"),
      actionAriaLabel: t("Set up targets"),
      done: hasNutritionProfileTargets(input.profile),
    },
    {
      id: "first-meal",
      number: 2,
      title: t("Log your first meal"),
      actionLabel: t("Log"),
      actionAriaLabel: t("Log your first meal"),
      done: input.diaryCount > 0,
    },
    {
      id: "weigh-measure",
      number: 3,
      title: t("Learn to weigh & measure"),
      actionLabel: t("Guide"),
      actionAriaLabel: t("Guide: learn to weigh and measure"),
      done: signals.measuringGuideOpened,
    },
    {
      id: "trends",
      number: 4,
      title: t("Check your macros & micros"),
      actionLabel: t("Trends"),
      actionAriaLabel: t("Trends: check your macros and micros"),
      done: signals.trendsOpened,
    },
    {
      id: "ask-mike",
      number: 5,
      title: t("Ask Mike a question"),
      actionLabel: t("Ask"),
      actionAriaLabel: t("Ask Mike a question"),
      done: Boolean(hasChatHistory || signals.chatSent),
    },
  ];

  const completedCount = steps.filter((step) => step.done).length;
  const allDone = completedCount === 5;
  const dismissed = signals.dismissed;

  return {
    steps,
    completedCount,
    totalCount: 5,
    allDone,
    dismissed,
    visible: !dismissed && !allDone,
  };
}

export type PendingPreferencesSubpage = "profile" | "notifications" | "privacy";

const PENDING_PREFERENCES_SUBPAGE_KEY = "mike:pending-preferences-subpage";
let pendingPreferencesSubpageMemory: PendingPreferencesSubpage | null = null;

export function setPendingPreferencesSubpage(
  subpage: PendingPreferencesSubpage,
): void {
  const validSubpage =
    subpage === "profile" || subpage === "notifications" || subpage === "privacy" ? subpage : null;
  pendingPreferencesSubpageMemory = validSubpage;
  const storage = safeSessionStorage();
  if (!storage || !validSubpage) return;
  try {
    storage.setItem(PENDING_PREFERENCES_SUBPAGE_KEY, validSubpage);
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

export function consumePendingPreferencesSubpage(): PendingPreferencesSubpage | null {
  const inMemory = pendingPreferencesSubpageMemory;
  pendingPreferencesSubpageMemory = null;

  let stored: string | null = null;
  const storage = safeSessionStorage();
  if (storage) {
    try {
      stored = storage.getItem(PENDING_PREFERENCES_SUBPAGE_KEY);
      storage.removeItem(PENDING_PREFERENCES_SUBPAGE_KEY);
    } catch {
      stored = null;
    }
  }

  if (inMemory) return inMemory;
  return stored === "profile" || stored === "notifications" || stored === "privacy" ? stored : null;
}
