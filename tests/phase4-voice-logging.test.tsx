import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { MealIdeasSection } from "../src/components/MealIdeasSection";
import { useMikeChatContext } from "../src/components/MikeChatPage";
import { useNutritionProfile } from "../src/components/reference/useNutritionProfile";
import { FOODS } from "../src/data/foods";
import { FOOD_SCALE_PROMPT } from "../src/lib/mikeChat";
import { startSpeechCapture, SpeechCaptureError } from "../src/lib/nativeSpeech";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";
import { recordUsualPick, USUAL_PICKS_STORAGE_KEY } from "../src/lib/usualFoods";
import {
  inferMealSlotFromText,
  isLikelyFoodLogUtterance,
  parseFoodLogLocally,
  resolveVoiceFoodItems,
} from "../src/lib/voiceFoodLog";
import { parseVoiceLogResult } from "../supabase/functions/mike-chat/foodLogParser";
import { handleRequest } from "../supabase/functions/mike-chat/index";

/** The Mike tab is now the notes page; the recipe chat that used to sit on it
 *  (still behind the weekly-plan chat) is mounted directly here. */
function AskMikeRecipesPanel() {
  const { profile } = useNutritionProfile();
  const getChatContext = useMikeChatContext();
  return createElement(MealIdeasSection, { profile, getChatContext });
}

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function Providers({ children }: { children: ReactNode }) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, children));
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 4 WS 9: Edge Function foodLogParser & intent routing", () => {
  it("strips forbidden calorie claims from cloud replies and handles kind=voice_log", async () => {
    const stripped = parseVoiceLogResult(
      JSON.stringify({
        intent: "log_food",
        mealSlot: "breakfast",
        items: [
          {
            spoken: "2 scrambled eggs",
            query: "scrambled eggs",
            quantity: 2,
            unit: "large egg",
            estimatedGrams: 100,
            confidence: 0.94,
          },
        ],
        reply: "Logged 2 eggs at 180 kcal and 12g protein.",
      }),
    );
    expect(stripped.intent).toBe("log_food");
    expect(stripped.mealSlot).toBe("breakfast");
    expect(stripped.reply).not.toMatch(/180|kcal|protein/i);

    const fetchMock = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/rpc/take_voice_log_slot") ? Response.json(0) : new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      intent: "log_food",
                      mealSlot: "dinner",
                      items: [
                        {
                          spoken: "grilled chicken breast",
                          query: "chicken breast",
                          quantity: 1,
                          unit: "serving",
                          estimatedGrams: 140,
                          confidence: 0.91,
                        },
                      ],
                      reply: "Got it — check these portions for Dinner and tap Log.",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const res = await handleRequest(
      new Request("https://demo.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json", apikey: "anon-test" },
        body: JSON.stringify({
          kind: "voice_log",
          prompt: "I had grilled chicken breast for dinner",
          currentHour: 19,
        }),
      }),
      {
        env: {
          MIKE_AI_PROVIDER: "gemini",
          MIKE_AI_API_KEY: "test-key",
          MIKE_AI_ALLOW_GUEST: "true",
          SUPABASE_SERVICE_ROLE_KEY: "test-service",
          SUPABASE_URL: "https://demo.supabase.co",
          SUPABASE_ANON_KEY: "anon-test",
        },
        fetch: fetchMock,
      },
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.intent).toBe("log_food");
    expect(json.mealSlot).toBe("dinner");
    expect(json.items).toHaveLength(1);
    expect(json.items[0].estimatedGrams).toBe(140);
  });

  it("classifies food-logging utterances vs nutrition questions, recipes, and food scale Q&A", () => {
    expect(isLikelyFoodLogUtterance("I had 2 scrambled eggs and a banana for breakfast")).toBe(true);
    expect(isLikelyFoodLogUtterance("I had chicken, rice and broccoli")).toBe(true);
    expect(isLikelyFoodLogUtterance("Log my breakfast")).toBe(true);
    expect(isLikelyFoodLogUtterance("What am I low on today?")).toBe(false);
    expect(isLikelyFoodLogUtterance("How much protein did I eat today?")).toBe(false);
    expect(isLikelyFoodLogUtterance(FOOD_SCALE_PROMPT)).toBe(false);
    expect(isLikelyFoodLogUtterance("Suggest a high-protein dinner")).toBe(false);

    expect(inferMealSlotFromText("two eggs for breakfast", new Date("2026-12-02T20:00:00"))).toBe("breakfast");
    expect(inferMealSlotFromText("2 eggs and toast", new Date("2026-12-02T09:00:00"))).toBe("breakfast");
    expect(inferMealSlotFromText("salad", new Date("2026-12-02T13:00:00"))).toBe("lunch");
  });

  it("parses compound sentences locally, prioritizes Your usual foods, and keeps null nutrients honest", async () => {
    const parsed = parseFoodLogLocally(
      "I had two scrambled eggs, two slices of sourdough toast with butter, and black coffee for breakfast",
    );
    expect(parsed.mealSlot).toBe("breakfast");
    expect(parsed.items.map((i) => i.query)).toEqual(["scrambled eggs", "sourdough toast", "butter", "black coffee"]);
    expect(parsed.items[0].quantity).toBe(2);
    expect(parsed.items[1].quantity).toBe(2);

    const banana = FOODS.find((f) => /banana/i.test(f.name))!;
    // Record "banana" as a usual pick three times so it qualifies as "Your usual"
    recordUsualPick("banana", banana.id);
    recordUsualPick("banana", banana.id);
    recordUsualPick("banana", banana.id);

    const resolved = await resolveVoiceFoodItems(
      [
        {
          spoken: "1 banana",
          query: "banana",
          quantity: 1,
          unit: "banana",
          estimatedGrams: 118,
          confidence: 0.9,
        },
        {
          spoken: "1 mystery moonfruitbar",
          query: "zqwxv-nonexistent-item",
          quantity: 1,
          unit: "serving",
          estimatedGrams: 50,
          confidence: 0.5,
        },
      ],
      {
        offlineOnly: true,
        customFoods: [
          {
            id: "custom-no-kcal",
            name: "Trace Salt Water",
            servingGrams: 250,
            servingLabel: "1 cup",
            perServing: { sodium: 120 },
            createdAt: 1,
          },
        ],
      },
    );

    expect(resolved[0].food?.id).toBe(banana.id);
    expect(resolved[0].sourceLabel).toBe("Your usual");
    expect(resolved[0].checked).toBe(true);
    expect(resolved[1].food).toBeNull();
    expect(resolved[1].checked).toBe(false);
    expect(resolved[1].calories).toBeNull();

    // Custom food without energy keeps calories null (never 0)
    const sparseResolved = await resolveVoiceFoodItems(
      [
        {
          spoken: "Trace Salt Water",
          query: "Trace Salt Water",
          quantity: 1,
          unit: "cup",
          estimatedGrams: 250,
          confidence: 0.9,
        },
      ],
      {
        offlineOnly: true,
        customFoods: [
          {
            id: "custom-no-kcal",
            name: "Trace Salt Water",
            servingGrams: 250,
            servingLabel: "1 cup",
            perServing: { sodium: 120 },
            createdAt: 1,
          },
        ],
      },
    );
    expect(sparseResolved[0].food?.id).toBe("custom-no-kcal");
    expect(sparseResolved[0].calories).toBeNull();
    window.localStorage.removeItem(USUAL_PICKS_STORAGE_KEY);
  });
});

describe("Phase 4 WS 9: Native speech bridge + Talk to Mike VoiceFoodLogCard UI", () => {
  it("bridges Capacitor MikeSpeech listener events and degrades cleanly when speech is absent", async () => {
    await expect(startSpeechCapture({})).rejects.toBeInstanceOf(SpeechCaptureError);

    let emitTranscript: ((data: { text?: string; isFinal?: boolean }) => void) | undefined;
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      Plugins: {
        MikeSpeech: {
          availability: vi.fn(async () => ({
            available: true,
            onDeviceSupported: true,
            speechStatus: "authorized",
            micStatus: "granted",
          })),
          startListening: vi.fn(async () => ({ started: true, onDevice: true })),
          stopListening: vi.fn(async () => ({ text: "2 scrambled eggs and a banana" })),
          cancelListening: vi.fn(async () => ({ cancelled: true })),
          addListener: vi.fn((event: string, cb: (data: { text?: string; isFinal?: boolean }) => void) => {
            if (event === "transcript") emitTranscript = cb;
            return { remove: vi.fn() };
          }),
        },
      },
    };

    const partials: string[] = [];
    const session = await startSpeechCapture({ onPartial: (t) => partials.push(t) });
    expect(session.source).toBe("native");
    emitTranscript?.({ text: "2 scrambled", isFinal: false });
    expect(partials).toEqual(["2 scrambled"]);
    const final = await session.stop();
    expect(final).toBe("2 scrambled eggs and a banana");
  });

  it("dictates via mic -> listening UI -> VoiceFoodLogCard -> adjust & swap -> Log -> Undo", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });

    let emitTranscript: ((data: { text?: string; isFinal?: boolean }) => void) | undefined;
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      Plugins: {
        MikeSpeech: {
          availability: vi.fn(async () => ({
            available: true,
            onDeviceSupported: true,
            speechStatus: "authorized",
            micStatus: "granted",
          })),
          startListening: vi.fn(async () => ({ started: true, onDevice: true })),
          stopListening: vi.fn(async () => ({ text: "I had 2 scrambled eggs and a banana for breakfast" })),
          cancelListening: vi.fn(async () => ({ cancelled: true })),
          addListener: vi.fn((event: string, cb: (data: { text?: string; isFinal?: boolean }) => void) => {
            if (event === "transcript") emitTranscript = cb;
            return { remove: vi.fn() };
          }),
        },
      },
    };

    const host = mount(createElement(Providers, null, createElement(AskMikeRecipesPanel)));

    const restInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Talk to Mike"]')!;
    expect(restInput.placeholder).toBe("Tell Mike what you ate, or ask a question…");

    // Tap mic button on resting card -> opens fullscreen chat & enters listening state
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="mike-voice-mic"]')!.click();
      await new Promise((r) => setTimeout(r, 15));
    });

    const dialog = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector(".mike-chat-fs-composer.is-listening")).not.toBeNull();
    expect(dialog.querySelector('[data-testid="mike-voice-stop"]')).not.toBeNull();
    expect(dialog.querySelector('[data-testid="mike-voice-cancel"]')).not.toBeNull();

    act(() => {
      emitTranscript?.({ text: "I had 2 scrambled eggs", isFinal: false });
    });
    expect(dialog.querySelector<HTMLTextAreaElement>(".mike-ask-input")!.value).toBe("I had 2 scrambled eggs");

    // Stop dictation -> auto-submits utterance and displays VoiceFoodLogCard
    await act(async () => {
      dialog.querySelector<HTMLButtonElement>('[data-testid="mike-voice-stop"]')!.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    const card = dialog.querySelector('[data-testid="voice-log-card"]')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('[data-testid="ql-context-pill"]')?.textContent).toContain("Breakfast");
    expect(card.querySelector('[data-testid="ql-time"]')?.textContent).toMatch(/\d:\d\d [AP]M$/);
    expect(card.textContent).toContain("Log 2 items to Breakfast");

    // No +/- steppers in logging: the amount is typed.
    expect(card.querySelector('[data-testid^="voice-step-plus-"]')).toBeNull();
    expect(card.querySelector('[data-testid^="voice-step-minus-"]')).toBeNull();
    const firstInput = card.querySelector<HTMLInputElement>('[data-testid^="voice-amount-"]')!;
    const firstItemId = firstInput.getAttribute("data-testid")!.replace("voice-amount-", "");
    const beforeVal = firstInput.value;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(firstInput, String(Number(beforeVal) + 3));
      firstInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const afterVal = card.querySelector<HTMLInputElement>(`[data-testid="voice-amount-${firstItemId}"]`)!.value;
    expect(afterVal).not.toBe(beforeVal);

    // Swap opens inline picker
    click(card.querySelector(`[data-testid="voice-swap-btn-${firstItemId}"]`));
    expect(card.querySelector(`[data-testid="voice-swap-picker-${firstItemId}"]`)).not.toBeNull();

    // Commit to Diary
    click(card.querySelector('[data-testid="voice-log-submit"]'));
    expect(dialog.querySelector('[data-testid="voice-log-card-logged"]')?.textContent).toContain("Logged to Breakfast");
    expect(loadState().state.diary.filter((e) => e.meal === "breakfast")).toHaveLength(2);
    expect(loadState().state.diary.every((e) => typeof e.addedAt === "number")).toBe(true);

    // Undo restores card and removes entries from diary
    click(dialog.querySelector('[data-testid="voice-log-undo"]'));
    expect(dialog.querySelector('[data-testid="voice-log-card"]')).not.toBeNull();
    expect(loadState().state.diary.filter((e) => e.meal === "breakfast")).toHaveLength(0);

    // Verify starter chips on new chat include logging-first chips + preserved food scale guide
    click(dialog.querySelector('[data-testid="mike-chat-new"]'));
    const chipsText = dialog.querySelector(".mike-chat-prompts")?.textContent ?? "";
    expect(chipsText).toContain("Log my breakfast");
    expect(chipsText).toContain("I had chicken, rice and broccoli");
    expect(chipsText).toContain("What am I low on today?");
    expect(chipsText).toContain("How do I use a food scale?");
  });
});
