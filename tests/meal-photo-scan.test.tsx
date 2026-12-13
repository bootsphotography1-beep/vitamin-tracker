import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FOODS } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import { MealPhotoScan, type MealPhotoScanProps } from "../src/components/MealPhotoScan";
import {
  confirmedItem,
  guessesFromVision,
  mealPhotoScanReady,
  onDeviceRecogniser,
  resolvePlateGuesses,
  setMealPhotoCloudEstimateEnabled,
  setMealPhotoScanEnabled,
  type MealPhotoRecogniser,
  type RecogniseOutcome,
} from "../src/lib/mealPhotoScan";
import type { NativeFoodVisionAnalyzedResult, NativeFoodVisionPlugin } from "../src/lib/nativeFoodVision";
import type { VoiceLogResolvedItem } from "../src/lib/voiceFoodLog";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  record: vi.fn(),
  online: vi.fn(),
  cloudAvailable: vi.fn(),
  cloudAnalyze: vi.fn(),
}));

vi.mock("../src/lib/premiumGate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/premiumGate")>();
  return { ...actual, gatePremiumFeature: mocks.gate, recordSuccessfulFeatureUse: mocks.record };
});
vi.mock("../src/lib/onlineFoodSearch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/onlineFoodSearch")>();
  return { ...actual, searchOnlineFoods: mocks.online };
});
vi.mock("../src/lib/geminiVision", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/geminiVision")>();
  return { ...actual, cloudVisionAvailable: mocks.cloudAvailable, analyzePhotoWithGemini: mocks.cloudAnalyze };
});

const foods = FOODS as Food[];

function analyzed(labels: { identifier: string; confidence: number }[]): NativeFoodVisionAnalyzedResult {
  return {
    status: "analyzed",
    source: "camera",
    model: "apple-vision-classify",
    previewDataUrl: "data:image/jpeg;base64,AAAA",
    labels,
    subjectAreaRatio: 0.3,
    suggestedAnchorId: "cupped-hand",
    suggestedFineTunePercent: 0,
    segmentationMethod: "foreground_mask",
  };
}

function installPlugin(overrides: Partial<NativeFoodVisionPlugin> = {}): NativeFoodVisionPlugin {
  const plugin: NativeFoodVisionPlugin = {
    checkPermissions: vi.fn(async () => ({ camera: "granted", cameraHardwareAvailable: true, visionOnDeviceAvailable: true })),
    requestCameraPermission: vi.fn(),
    captureAndEstimate: vi.fn(async () => analyzed([{ identifier: "banana", confidence: 0.9 }])),
    analyzeImage: vi.fn(),
    openAppSettings: vi.fn(async () => ({ opened: true })),
    ...overrides,
  } as NativeFoodVisionPlugin;
  (window as unknown as { Capacitor: unknown }).Capacitor = {
    getPlatform: () => "ios",
    Plugins: { MikeFoodVision: plugin },
  };
  return plugin;
}

let mounted: { root: Root; host: HTMLElement } | undefined;

async function mount(props: Partial<MealPhotoScanProps> & { recogniser?: MealPhotoRecogniser }) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const full: MealPhotoScanProps = {
    mealSlot: "breakfast",
    freeDuringOnboarding: false,
    onConfirmed: vi.fn(),
    onCancel: vi.fn(),
    catalogFoods: foods,
    ...props,
  };
  await act(async () => {
    root.render(createElement(MealPhotoScan, full));
  });
  await act(async () => {
    await Promise.resolve();
  });
  mounted = { root, host };
  return { host, props: full };
}

function recogniserOf(outcome: RecogniseOutcome): MealPhotoRecogniser & { recognise: ReturnType<typeof vi.fn> } {
  return { recognise: vi.fn(async () => outcome) };
}

const BANANA_AND_JUNK: RecogniseOutcome = {
  status: "guesses",
  origin: "camera",
  previewDataUrl: "data:image/jpeg;base64,AAAA",
  guesses: [
    { seen: "banana", query: "banana", grams: 118, confidence: 0.9, include: true },
    { seen: "zzqx unobtainium paste", query: "zzqx unobtainium paste", grams: 40, confidence: 0.8, include: true },
  ],
};

const phaseOf = (host: HTMLElement) => host.querySelector("[data-testid='meal-photo-scan']")?.getAttribute("data-phase");
const problemOf = (host: HTMLElement) => host.querySelector("[data-testid='meal-photo-scan']")?.getAttribute("data-problem");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.gate.mockReset().mockResolvedValue({ allowed: true, reason: "within_allowance" });
  mocks.record.mockReset();
  mocks.online.mockReset().mockResolvedValue({ foods: [] });
  mocks.cloudAvailable.mockReset().mockReturnValue(false);
  mocks.cloudAnalyze.mockReset();
  setMealPhotoScanEnabled(true);
  setMealPhotoCloudEstimateEnabled(false);
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("mealPhotoScanReady", () => {
  it("is false on the web and true only with the iOS Apple Vision plugin", () => {
    expect(mealPhotoScanReady()).toBe(false);
    installPlugin();
    expect(mealPhotoScanReady()).toBe(true);
    setMealPhotoScanEnabled(false);
    expect(mealPhotoScanReady()).toBe(false);
  });
});

describe("on-device recogniser (Apple Vision, mocked plugin)", () => {
  it("turns Vision labels into guesses; only the best match starts ticked", async () => {
    installPlugin({
      captureAndEstimate: vi.fn(async () => analyzed([
        { identifier: "banana", confidence: 0.9 },
        { identifier: "apple", confidence: 0.3 },
        { identifier: "plate", confidence: 0.95 },
      ])),
    });
    const outcome = await onDeviceRecogniser({ foods }).recognise("camera", "breakfast");
    expect(outcome.status).toBe("guesses");
    if (outcome.status !== "guesses") return;
    expect(outcome.origin).toBe("camera");
    expect(outcome.guesses[0]).toMatchObject({ query: "banana", include: true });
    expect(outcome.guesses.slice(1).every((guess) => !guess.include)).toBe(true);
    expect(outcome.guesses.every((guess) => guess.grams >= 5)).toBe(true);
  });

  it("reports nothing recognised for a scene with no food label", async () => {
    installPlugin({ captureAndEstimate: vi.fn(async () => analyzed([{ identifier: "plate", confidence: 0.9 }])) });
    expect((await onDeviceRecogniser({ foods }).recognise("library", "lunch")).status).toBe("nothing");
  });

  it("maps cancel, permission, camera and model states", async () => {
    installPlugin({ captureAndEstimate: vi.fn(async () => ({ status: "cancelled" as const })) });
    expect((await onDeviceRecogniser({ foods }).recognise("camera", "lunch")).status).toBe("cancelled");
    installPlugin({ captureAndEstimate: vi.fn(async () => ({ status: "permission_denied" as const })) });
    expect((await onDeviceRecogniser({ foods }).recognise("camera", "lunch")).status).toBe("permission_denied");
    installPlugin({ captureAndEstimate: vi.fn(async () => ({ status: "camera_unavailable" as const })) });
    expect((await onDeviceRecogniser({ foods }).recognise("camera", "lunch")).status).toBe("camera_unavailable");
    installPlugin({ checkPermissions: vi.fn(async () => ({ camera: "granted" as const, cameraHardwareAvailable: true, visionOnDeviceAvailable: false })) });
    expect(await onDeviceRecogniser({ foods }).recognise("camera", "lunch")).toEqual({ status: "unsupported", reason: "model_unavailable" });
    installPlugin({ captureAndEstimate: vi.fn(async () => { throw new Error("boom"); }) });
    expect((await onDeviceRecogniser({ foods }).recognise("camera", "lunch")).status).toBe("error");
  });

  it("is unsupported without the plugin (web)", async () => {
    expect(await onDeviceRecogniser({ foods }).recognise("camera", "lunch")).toEqual({ status: "unsupported", reason: "no_plugin" });
  });

  it("never sends the photo to the cloud while the cloud switch is off", async () => {
    installPlugin();
    mocks.cloudAvailable.mockReturnValue(true);
    mocks.cloudAnalyze.mockResolvedValue([{ name: "oatmeal, cooked", grams: 240, preparation: "", confidence: 0.9 }]);
    const outcome = await onDeviceRecogniser({ foods }).recognise("camera", "breakfast");
    expect(mocks.cloudAnalyze).not.toHaveBeenCalled();
    expect(outcome.status === "guesses" && outcome.origin).toBe("camera");
  });

  it("uses the cloud read only when the owner switches it on, and falls back when it fails", async () => {
    installPlugin();
    setMealPhotoCloudEstimateEnabled(true);
    mocks.cloudAvailable.mockReturnValue(true);
    mocks.cloudAnalyze.mockResolvedValueOnce([{ name: "oatmeal, cooked", grams: 240, preparation: "", confidence: 0.9 }]);
    const cloud = await onDeviceRecogniser({ foods }).recognise("camera", "breakfast");
    expect(cloud.status === "guesses" && cloud.origin).toBe("gemini");
    mocks.cloudAnalyze.mockRejectedValueOnce(new Error("offline"));
    const fallback = await onDeviceRecogniser({ foods }).recognise("camera", "breakfast");
    expect(fallback.status === "guesses" && fallback.origin).toBe("camera");
  });
});

describe("resolving guesses", () => {
  it("resolves through the food resolver and marks unmatched foods, never inventing one", async () => {
    const [banana, junk] = await resolvePlateGuesses(
      [
        { seen: "banana", query: "banana", grams: 118, confidence: 0.9, include: true },
        { seen: "zzqx unobtainium paste", query: "zzqx unobtainium paste", grams: 40, confidence: 0.9, include: true },
      ],
      { catalogFoods: foods, offlineOnly: true },
    );
    expect(banana!.item.food).not.toBeNull();
    expect(banana!.item.grams).toBe(118);
    expect(banana!.include).toBe(true);
    expect(junk!.item.food).toBeNull();
    expect(junk!.include).toBe(false);
    expect(junk!.item.checked).toBe(false);
  });

  it("recomputes nutrition from the edited grams", async () => {
    const [banana] = await resolvePlateGuesses(
      [{ seen: "banana", query: "banana", grams: 100, confidence: 0.9, include: true }],
      { catalogFoods: foods, offlineOnly: true },
    );
    const edited = confirmedItem(banana!.item, 200);
    expect(edited.grams).toBe(200);
    expect(edited.calories).toBeCloseTo((banana!.item.calories ?? 0) * 2, 0);
  });

  it("guessesFromVision ignores generic scene labels", () => {
    expect(guessesFromVision(analyzed([{ identifier: "tableware", confidence: 0.9 }, { identifier: "food", confidence: 0.9 }]), foods)).toEqual([]);
  });
});

describe("<MealPhotoScan /> estimate → review → confirm", () => {
  it("shows every guess for review and returns only what the person confirms", async () => {
    const recogniser = recogniserOf(BANANA_AND_JUNK);
    const { host, props } = await mount({ recogniser });
    expect(phaseOf(host)).toBe("review");
    expect(host.textContent).toContain("check every food and amount");
    expect(host.textContent).toContain("No match for “zzqx unobtainium paste”");
    // Nothing is returned until the person taps the confirm button.
    expect(props.onConfirmed).not.toHaveBeenCalled();

    // The shared photo review shows approximate grams (read-only) since the photo-estimate review lost its
    // +/- steppers; the scan returns the estimated grams as shown.
    const confirmButton = host.querySelector<HTMLButtonElement>(".photo-review-log")!;
    expect(confirmButton.textContent).toMatch(/^Log 1 item to Breakfast · \d+ kcal$/);
    act(() => confirmButton.click());
    act(() => confirmButton.click());

    expect(props.onConfirmed).toHaveBeenCalledTimes(1);
    const items = (props.onConfirmed as ReturnType<typeof vi.fn>).mock.calls[0]![0] as VoiceLogResolvedItem[];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ unit: "g", checked: true });
    expect(items[0]!.grams).toBeGreaterThan(0);
    expect(items[0]!.food).not.toBeNull();
    expect(items[0]!.calories).toBeGreaterThan(0);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("an unticked food is not returned", async () => {
    const { host, props } = await mount({ recogniser: recogniserOf(BANANA_AND_JUNK) });
    const box = host.querySelector<HTMLInputElement>(".photo-review-check input")!;
    act(() => box.click());
    const confirmButton = host.querySelector<HTMLButtonElement>(".photo-review-log")!;
    expect(confirmButton.disabled).toBe(true);
    act(() => confirmButton.click());
    expect(props.onConfirmed).not.toHaveBeenCalled();
  });

  it("Pick foods myself backs out without confirming anything", async () => {
    const { host, props } = await mount({ recogniser: recogniserOf(BANANA_AND_JUNK) });
    act(() => host.querySelector<HTMLButtonElement>(".photo-review-manual")!.click());
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirmed).not.toHaveBeenCalled();
  });

  it("works end to end through the on-device recogniser with a mocked Apple Vision plugin", async () => {
    installPlugin();
    const { host, props } = await mount({});
    expect(phaseOf(host)).toBe("review");
    act(() => host.querySelector<HTMLButtonElement>(".photo-review-log")!.click());
    const items = (props.onConfirmed as ReturnType<typeof vi.fn>).mock.calls[0]![0] as VoiceLogResolvedItem[];
    expect(items[0]!.food).not.toBeNull();
    expect(mocks.record).toHaveBeenCalledWith("ai_food_scan");
  });

  it("waits for a tap when autoStart is off, and a cancelled picker returns to the choice screen", async () => {
    const recogniser = recogniserOf({ status: "cancelled" });
    const { host, props } = await mount({ recogniser, autoStart: false });
    expect(phaseOf(host)).toBe("choose");
    expect(host.textContent).toContain("isn’t saved or uploaded");
    expect(recogniser.recognise).not.toHaveBeenCalled();
    await act(async () => {
      host.querySelector<HTMLButtonElement>(".btn-primary")!.click();
    });
    expect(recogniser.recognise).toHaveBeenCalledWith("camera", "breakfast");
    expect(phaseOf(host)).toBe("choose");
    expect(props.onCancel).not.toHaveBeenCalled();
  });
});

describe("<MealPhotoScan /> states", () => {
  it.each([
    ["permission denied", { status: "permission_denied" } as RecogniseOutcome, "denied", "iOS Settings"],
    ["camera unavailable", { status: "camera_unavailable" } as RecogniseOutcome, "camera_unavailable", "no camera"],
    ["model unavailable", { status: "unsupported", reason: "model_unavailable" } as RecogniseOutcome, "model_unavailable", "isn’t available on this device"],
    ["nothing recognised", { status: "nothing" } as RecogniseOutcome, "nothing", "couldn’t spot a food"],
    ["error", { status: "error" } as RecogniseOutcome, "error", "couldn’t read that photo"],
  ])("%s", async (_name, outcome, problem, text) => {
    const { host, props } = await mount({ recogniser: recogniserOf(outcome) });
    expect(phaseOf(host)).toBe("problem");
    expect(problemOf(host)).toBe(problem);
    expect(host.textContent).toContain(text);
    act(() => host.querySelector<HTMLButtonElement>(".photo-review-manual")!.click());
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirmed).not.toHaveBeenCalled();
  });

  it("denied camera offers Open Settings", async () => {
    const plugin = installPlugin({ captureAndEstimate: vi.fn(async () => ({ status: "permission_denied" as const })) });
    const { host } = await mount({});
    const settings = [...host.querySelectorAll("button")].find((button) => button.textContent === "Open Settings")!;
    act(() => settings.click());
    expect(plugin.openAppSettings).toHaveBeenCalled();
  });

  it("web (no iPhone vision) says so and offers manual picking", async () => {
    const { host, props } = await mount({});
    expect(phaseOf(host)).toBe("problem");
    expect(problemOf(host)).toBe("web");
    expect(host.textContent).toContain("Mike iPhone app");
    act(() => host.querySelector<HTMLButtonElement>(".photo-review-manual")!.click());
    expect(props.onCancel).toHaveBeenCalled();
  });

  it("over the free allowance shows the limit and never opens the camera", async () => {
    mocks.gate.mockResolvedValue({ allowed: false, reason: "paywall_declined" });
    const recogniser = recogniserOf(BANANA_AND_JUNK);
    const { host } = await mount({ recogniser });
    expect(problemOf(host)).toBe("limit");
    expect(recogniser.recognise).not.toHaveBeenCalled();
    expect(mocks.gate).toHaveBeenCalledWith("ai_food_scan", expect.anything());
  });

  it("onboarding scans are never paywalled and do not use up the day's allowance", async () => {
    mocks.gate.mockResolvedValue({ allowed: false, reason: "paywall_declined" });
    const recogniser = recogniserOf(BANANA_AND_JUNK);
    const { host } = await mount({ recogniser, freeDuringOnboarding: true });
    expect(mocks.gate).not.toHaveBeenCalled();
    expect(phaseOf(host)).toBe("review");
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("offline: matches only foods on the phone, never searches online, and says so", async () => {
    vi.stubGlobal("navigator", { ...window.navigator, onLine: false });
    const { host } = await mount({ recogniser: recogniserOf(BANANA_AND_JUNK) });
    expect(phaseOf(host)).toBe("review");
    expect(mocks.online).not.toHaveBeenCalled();
    expect(host.textContent).toContain("You’re offline");
  });

  it("online: an unknown food may be looked up in the online database", async () => {
    await mount({ recogniser: recogniserOf(BANANA_AND_JUNK) });
    expect(mocks.online).toHaveBeenCalled();
  });
});
