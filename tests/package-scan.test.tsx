/**
 * Add a packaged food from photos (Fin, 2026-12-20): Barcode not recognized → Add food → a photo of the nutrition
 * label, then of the front of the package → Mike reads both (gateway /label-scan) → an editable food, saved under the barcode so the next scan of it opens the food at once. "Type it in" is
 * on every step.
 */
import { readFileSync } from "node:fs";
import { StrictMode, act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setGatewayTextEnabled } from "../src/lib/mikeFeatures";
import type { LabelScanReply } from "../services/llm-gateway/src/shared/labelScan";
import { GatewayError } from "../src/lib/llmGateway";
import type { CustomFoodDraft } from "../src/lib/labelOcr";
import type { CustomFood } from "../src/lib/storage";

const seams = vi.hoisted(() => ({
  gatewayAvailable: true,
  configured: true,
  labelScan: null as null | ((...args: any[]) => Promise<any>),
  cloudAvailable: false,
  cloudRead: null as null | ((...args: any[]) => Promise<any>),
  submit: null as null | ((...args: any[]) => Promise<boolean>),
  plugin: null as null | { capturePackage?: (options: any) => Promise<any> },
  prepare: null as null | ((source: unknown, edge: number) => Promise<string>),
}));
vi.mock("../src/lib/llmGateway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/llmGateway")>();
  return {
    ...actual,
    gatewayAvailable: () => seams.gatewayAvailable,
    gatewayUrl: () => seams.configured ? "https://gateway.test" : null,
    labelScan: (...args: any[]) => (seams.labelScan ? seams.labelScan(...args) : Promise.resolve(null)),
    resizeForUpload: (source: unknown, edge: number) => (seams.prepare ? seams.prepare(source, edge) : Promise.resolve(`data:image/jpeg;base64,${edge}`)),
  };
});
vi.mock("../src/lib/labelOcr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/labelOcr")>();
  return {
    ...actual,
    cloudLabelOcrAvailable: () => seams.cloudAvailable,
    analyzeNutritionLabelPhoto: (...args: any[]) => (seams.cloudRead ? seams.cloudRead(...args) : Promise.reject(new Error("not_configured"))),
    submitBarcodeLabel: (...args: any[]) => (seams.submit ? seams.submit(...args) : Promise.resolve(true)),
  };
});
vi.mock("../src/lib/nativeFoodVision", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/nativeFoodVision")>();
  return { ...actual, nativeFoodVisionPlugin: () => seams.plugin ?? undefined };
});

import {
  PACKAGE_STEPS,
  PackageScanError,
  TYPE_IT_IN,
  customUnitFor,
  draftFromLabelScan,
  packageScanAvailable,
  readPackage,
  type PackagePhotos,
} from "../src/lib/packageScan";
import { customFoodFromDraft, draftErrors } from "../src/lib/customFoodDraft";
import { customFromSync, customToSync } from "../src/lib/sync/adapter";
import { PackageScan } from "../src/components/PackageScan";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function reply(patch: Partial<LabelScanReply> = {}): LabelScanReply {
  return {
    name: "Honey oat clusters",
    brand: "Northfield",
    category: "Breakfast cereal",
    serving: { text: "1 cup (40 g)", amount: 1, unit: "cup", metricAmount: 40, metricUnit: "g", perHundred: false },
    servingsPerContainer: 9,
    perServing: { energy: 160, protein: 3, carbohydrates: 33, fiber: 3, sugar: 12, totalFat: 2, saturatedFat: 0, sodium: 140, iron: 3.6, vitaminD: 2 },
    convertedFromDv: [],
    confidence: 0.92,
    warnings: [],
    barcode: "016000275287",
    model: "gemini-3.5-flash-lite",
    escalated: false,
    latencyMs: 900,
    ...patch,
  };
}

const PHOTOS: PackagePhotos = {
  confirmedScan: true,
  label: "data:image/jpeg;base64,LABEL",
  labelPreview: "data:image/jpeg;base64,LABELP",
  front: "data:image/jpeg;base64,FRONT",
  frontPreview: "data:image/jpeg;base64,FRONTP",
};

beforeEach(() => {
  setGatewayTextEnabled(true); // Off in the app for now: the gateway serves photos only.
  seams.gatewayAvailable = true;
  seams.configured = true;
  seams.labelScan = null;
  seams.cloudAvailable = false;
  seams.cloudRead = null;
  seams.submit = null;
  seams.plugin = null;
  seams.prepare = null;
  window.localStorage.clear();
});

/* ------------------------------- Mapping -------------------------------- */

describe("label scan reply → editable food", () => {
  it("fills name, brand, category, serving, every printed nutrient (0 stays 0) and ties it to the barcode", () => {
    const draft = draftFromLabelScan(reply(), "0 16000-27528 7");
    expect(draft).toMatchObject({
      name: "Honey oat clusters",
      brand: "Northfield",
      category: "Breakfast cereal",
      gtinUpc: "016000275287",
      sourceLabelPhotoScanned: true,
      submitToDb: true,
      servingGrams: "40",
      servingUnitId: "g",
    });
    expect(draft.values).toEqual({
      energy: "160", protein: "3", carbohydrates: "33", fiber: "3", sugar: "12", totalFat: "2", saturatedFat: "0", sodium: "140", iron: "3.6", vitaminD: "2",
    });
    expect(draft.ocrWarnings).toBeUndefined();
  });

  it("keeps only nutrients the label contract knows", () => {
    const draft = draftFromLabelScan(reply({ perServing: { energy: 160, protein: 3, madeUp: 9 } as LabelScanReply["perServing"] }), "016000275287");
    expect(Object.keys(draft.values).sort()).toEqual(["energy", "protein"]);
  });

  it("a printed metric weight wins; else a household unit Mike can weigh; else the person fills it in", () => {
    expect(draftFromLabelScan(reply({ serving: { text: "1 bottle (500 mL)", amount: 1, unit: "bottle", metricAmount: 500, metricUnit: "ml", perHundred: false } }), "1"))
      .toMatchObject({ servingGrams: "500", servingUnitId: "ml" });
    expect(draftFromLabelScan(reply({ serving: { text: "2 tbsp", amount: 2, unit: "Tbsp", metricAmount: null, metricUnit: null, perHundred: false } }), "1"))
      .toMatchObject({ servingGrams: "2", servingUnitId: "tbsp" });
    const bar = draftFromLabelScan(reply({ serving: { text: "1 bar", amount: 1, unit: "bar", metricAmount: null, metricUnit: null, perHundred: false } }), "1");
    expect(bar).toMatchObject({ servingGrams: "", servingUnitId: "g" });
    expect(bar.ocrWarnings).toEqual(["Serving weight wasn’t printed. Check it before saving."]);
    // The gateway's own warning is not repeated.
    const twice = draftFromLabelScan(reply({
      serving: { text: null, amount: null, unit: null, metricAmount: null, metricUnit: null, perHundred: false },
      warnings: ["Serving weight wasn’t printed. Check it before saving.", "Calories don’t match the macros. Check them against the label."],
    }), "1");
    expect(twice.ocrWarnings).toEqual(["Serving weight wasn’t printed. Check it before saving.", "Calories don’t match the macros. Check them against the label."]);
  });

  it("knows the household units on labels", () => {
    expect(customUnitFor("fl oz")).toBe("fl_oz");
    expect(customUnitFor("Fl. Oz")).toBe("fl_oz");
    expect(customUnitFor("cups")).toBe("cup");
    expect(customUnitFor("tablespoons")).toBe("tbsp");
    expect(customUnitFor("OZ")).toBe("oz");
    expect(customUnitFor("pieces")).toBeNull();
    expect(customUnitFor("")).toBeNull();
    expect(customUnitFor(null)).toBeNull();
  });

  it("the read food saves like a typed one, keeping its barcode, shelf and label flag", () => {
    const draft = draftFromLabelScan(reply(), "016000275287");
    expect(draftErrors(draft)).toEqual({});
    const food = customFoodFromDraft(draft, 1_766_000_000_000);
    expect(food).toMatchObject({
      name: "Honey oat clusters", brand: "Northfield", gtinUpc: "016000275287", category: "Breakfast cereal", sourceLabelPhotoScanned: true,
      servingGrams: 40, servingLabel: "40 g", servingAmount: 40, servingUnitId: "g", createdAt: 1_766_000_000_000,
    });
    expect(food.perServing).toMatchObject({ energy: 160, protein: 3, saturatedFat: 0, netCarbs: 30 });
    expect(food.shareOptOut).toBeUndefined();
    // A food that cannot be right is blocked, as in the typed form.
    expect(draftErrors({ ...draft, servingGrams: "1" }).serving).toBeTruthy();
    expect(draftErrors({ ...draft, name: " " }).name).toBe("Give this food a name.");
  });

  it("the shelf syncs with the food and comes back", () => {
    const food = customFoodFromDraft(draftFromLabelScan(reply(), "016000275287"), 1_766_000_000_000);
    const wire = customToSync(food, { editVersion: 1, updatedAt: new Date(0).toISOString(), deletedAt: null });
    expect(wire.extra).toMatchObject({ category: "Breakfast cereal", gtinUpc: "016000275287", sourceLabelPhotoScanned: true });
    const back = customFromSync(wire);
    expect(back.category).toBe("Breakfast cereal");
    // "category" is metadata, never read back as a nutrient amount.
    expect((back.perServing as Record<string, unknown>).category).toBeUndefined();
  });
});

/* -------------------------------- Reading -------------------------------- */

describe("reading the photos", () => {
  it("reads both photos without a barcode on builds using mike-chat", async () => {
    seams.gatewayAvailable = false;
    seams.configured = false;
    seams.cloudAvailable = true;
    const cloudRead = vi.fn(async () => ({ name: "Oats", submitToDb: true, servingGrams: "40", values: { energy: "160", protein: "3" } }));
    seams.cloudRead = cloudRead;
    const draft = await readPackage(PHOTOS);
    expect(cloudRead).toHaveBeenCalledWith(PHOTOS.label, undefined, undefined, { front: PHOTOS.front });
    expect(draft.gtinUpc).toBeUndefined();
    expect(draft.submitToDb).toBeFalsy();
    expect(draft.values.protein).toBe("3");
  });

  it("sends both photos and the barcode to the gateway and returns the draft", async () => {
    const labelScan = vi.fn(async () => reply());
    seams.labelScan = labelScan;
    const draft = await readPackage(PHOTOS, "016000275287");
    expect(labelScan).toHaveBeenCalledWith(expect.objectContaining({ label: PHOTOS.label, front: PHOTOS.front, barcode: "016000275287" }));
    expect(draft.name).toBe("Honey oat clusters");
  });

  it("preserves the older label reader in builds without a gateway", async () => {
    seams.gatewayAvailable = false;
    seams.configured = false;
    seams.cloudAvailable = true;
    const cloudRead = vi.fn(async () => ({ name: "Oat clusters", gtinUpc: "016000275287", submitToDb: false, servingGrams: "40", servingUnitId: "g", values: { energy: "160", protein: "3" } }));
    seams.cloudRead = cloudRead;
    const draft = await readPackage(PHOTOS, "016000275287");
    expect(cloudRead).toHaveBeenCalledWith(PHOTOS.label, "016000275287", undefined, { front: PHOTOS.front });
    expect(draft).toMatchObject({ name: "Oat clusters", submitToDb: true });
  });

  it.each([404, 502, 503])("does not bypass gateway policy or limits on %i", async (status) => {
    seams.labelScan = async () => { throw new GatewayError("Service unavailable", status, "upstream"); };
    seams.cloudAvailable = true;
    seams.cloudRead = vi.fn();
    await expect(readPackage(PHOTOS, "016000275287")).rejects.toMatchObject({ code: status === 404 ? "unavailable" : "error" });
    seams.gatewayAvailable = false;
    expect(packageScanAvailable()).toBe(false);
    await expect(readPackage(PHOTOS, "016000275287")).rejects.toMatchObject({ code: "unavailable" });
    expect(seams.cloudRead).not.toHaveBeenCalled();
  });

  it("a label the gateway can't read is said plainly, without a second reader", async () => {
    seams.labelScan = async () => { throw new GatewayError("Couldn’t read that label. Try again in better light, or type it in.", 422, "unreadable"); };
    seams.cloudAvailable = true;
    const cloudRead = vi.fn();
    seams.cloudRead = cloudRead;
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "unreadable", message: expect.stringContaining("Nutrition Facts") });
    expect(cloudRead).not.toHaveBeenCalled();
  });

  it("busy, consent kept on the iPhone, offline and no reader at all each get their own answer", async () => {
    seams.labelScan = async () => { throw new GatewayError("Too many photos right now. Try again in a minute.", 429, "rate_limited"); };
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "busy" });

    seams.labelScan = async () => null;
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "unavailable" });

    seams.labelScan = async () => { throw new GatewayError("You’re offline. Check your connection and try again.", 0, "network"); };
    seams.cloudAvailable = true;
    seams.cloudRead = async () => { throw new Error("Failed to fetch"); };
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "offline", message: "You’re offline. Check your connection and try again." });

    seams.gatewayAvailable = false;
    seams.cloudAvailable = false;
    await expect(readPackage(PHOTOS, "1")).rejects.toBeInstanceOf(PackageScanError);
    expect(packageScanAvailable()).toBe(false);
  });

  it("rejects names, unknown rows and isolated claims on both routes, preserving real zeroes and single-dose panels", async () => {
    for (const perServing of [{}, { energy: 90 }, { protein: 2, invented: 10 }]) {
      seams.labelScan = async () => reply({ perServing });
      await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "unreadable" });
    }
    seams.labelScan = async () => reply({ perServing: { energy: 0, sodium: 0 } });
    expect((await readPackage(PHOTOS, "1")).values).toEqual({ energy: "0", sodium: "0" });
    seams.labelScan = async () => reply({ supplement: true, perServing: { vitaminD: 25 } });
    expect((await readPackage(PHOTOS, "1")).values).toEqual({ vitaminD: "25" });
    seams.gatewayAvailable = seams.configured = false;
    seams.cloudAvailable = true;
    seams.cloudRead = async () => ({ name: "Bottle", values: {} });
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "unreadable" });
    seams.cloudRead = async () => { throw new Error("HTTP 422"); };
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ code: "unreadable" });
  });

  it("cancelling stops quietly (no error state)", async () => {
    seams.labelScan = async () => { throw new DOMException("Aborted", "AbortError"); };
    await expect(readPackage(PHOTOS, "1")).rejects.toMatchObject({ name: "AbortError" });
  });
});

/* --------------------------------- Screen -------------------------------- */

let mounted: { root: Root; host: HTMLElement } | undefined;
afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };

interface Spies {
  onClose: ReturnType<typeof vi.fn>;
  onTypeIn: ReturnType<typeof vi.fn>;
  onSaved: ReturnType<typeof vi.fn>;
}

let savedFoods: CustomFood[] = [];
function Probe() {
  const { state } = useAppState();
  useEffect(() => { savedFoods = state.customFoods; }, [state.customFoods]);
  return null;
}

async function mountScan(spies: Spies, options: {
  strict?: boolean;
  source?: "camera" | "library";
  onScanned?: (draft: CustomFoodDraft) => void;
} = {}): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  const node: ReactNode = createElement(AuthProvider, null, createElement(AppStateProvider, null,
    createElement(Probe),
    createElement(PackageScan, options.onScanned
      ? { source: options.source ?? "camera", onClose: spies.onClose, onScanned: options.onScanned }
      : { barcode: "016000275287", onClose: spies.onClose, onTypeIn: spies.onTypeIn, onSaved: spies.onSaved })));
  await act(async () => { root.render(options.strict ? createElement(StrictMode, null, node) : node); });
  await flush();
  // The screen is portalled to <body> (it must not live inside the Add food sheet).
  return document.body;
}
const spies = (): Spies => ({ onClose: vi.fn(), onTypeIn: vi.fn(), onSaved: vi.fn() });
const button = (host: HTMLElement, label: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await flush();
};
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const nativeCapture = (result: unknown) => {
  const capturePackage = vi.fn(async () => result);
  seams.plugin = { capturePackage };
  return capturePackage;
};
const captured = { status: "captured", photos: [
  { previewDataUrl: "data:image/jpeg;base64,LP", uploadDataUrl: "data:image/jpeg;base64,LU" },
  { previewDataUrl: "data:image/jpeg;base64,FP", uploadDataUrl: "data:image/jpeg;base64,FU" },
] };

describe("package scan screen", () => {
  it("opens the photo picker without starting either camera, even when native capture is available", async () => {
    const capture = nativeCapture(captured);
    const getUserMedia = vi.fn();
    const media = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    try {
      const host = await mountScan(spies(), { source: "library", onScanned: vi.fn() });
      expect(capture).not.toHaveBeenCalled();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(host.querySelector(".package-stage")?.getAttribute("data-live")).toBe("off");
      expect(button(host, "Choose photo")).toBeTruthy();
    } finally {
      if (media) Object.defineProperty(navigator, "mediaDevices", media);
      else Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  it("returns the native two-photo scan to the open form once, ignoring any barcode in the reply", async () => {
    const capture = nativeCapture(captured);
    const onScanned = vi.fn();
    seams.labelScan = vi.fn(async () => reply({ region: "CA" }));
    const host = await mountScan(spies(), { strict: true, onScanned });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(seams.labelScan).toHaveBeenCalledWith(expect.objectContaining({
      confirmedScan: true, label: captured.photos[0].uploadDataUrl, front: captured.photos[1].uploadDataUrl, barcode: undefined,
    }));
    expect(onScanned).toHaveBeenCalledTimes(1);
    const draft = onScanned.mock.calls[0][0] as CustomFoodDraft;
    expect(draft).toMatchObject({ name: "Honey oat clusters", labelRegion: "CA", values: { iron: "3.6", saturatedFat: "0" } });
    expect(draft.gtinUpc).toBeUndefined();
    expect(draft.submitToDb).toBeFalsy();
    expect(host.querySelector('[data-testid="package-review"]')).toBeNull();
    expect(savedFoods).toHaveLength(0);
  });

  it("lets iOS review a printed EU column and carries edits into the full form per serving", async () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, getPlatform: () => "ios" });
    try {
      nativeCapture(captured);
      seams.labelScan = async () => reply({ region: "EU" });
      const s = spies();
      const host = await mountScan(s);
      expect(host.querySelector("#food-label-region")?.getAttribute("data-value")).toBe("EU");
      expect(host.querySelector<HTMLInputElement>('input[aria-label="Energy per 100 g (kJ)"]')?.value).toBe("1673.6");
      const salt = host.querySelector<HTMLInputElement>("#package-sodium")!;
      expect(salt.value).toBe("0.875");
      await type(salt, "1.25");
      await click(host.querySelector("#food-label-basis"));
      await click(host.querySelector('#food-label-basis-listbox [data-value="serving"]'));
      expect(salt.value).toBe("0.5");
      await click(button(host, "Edit all fields"));
      const draft = s.onTypeIn.mock.calls[0][0] as CustomFoodDraft;
      expect(draft).toMatchObject({ labelRegion: "EU", labelBasis: "serving", values: { sodium: "200", energy: "160" } });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("native camera: both steps in one session, word for word, with Type it in offered", async () => {
    const capture = nativeCapture(new Promise(() => undefined));
    const host = await mountScan(spies());
    expect(capture).toHaveBeenCalledTimes(1);
    const options = (capture.mock.calls[0] as unknown[])[0] as { steps: Array<{ title: string; shape: string }>; manualLabel: string; uploadMaxDimension: number };
    expect(options.steps.map((s) => s.title)).toEqual(["Take picture of nutrition label", "Now take a picture of the front of the package"]);
    expect(options.steps.map((s) => s.shape)).toEqual(["label", "package"]);
    expect(options.manualLabel).toBe("Type it in");
    expect(options.uploadMaxDimension).toBe(1600);
    expect(host.querySelector('[data-testid="package-scan-native"]')).not.toBeNull();
  });

  it("captured → reading → an editable review that saves under the barcode and opens the food", async () => {
    nativeCapture(captured);
    let release: (value: LabelScanReply) => void = () => undefined;
    const labelScan = vi.fn(() => new Promise<LabelScanReply>((resolve) => { release = resolve; }));
    seams.labelScan = labelScan;
    const submit = vi.fn(async () => true);
    seams.submit = submit;
    const s = spies();
    const host = await mountScan(s);
    expect(host.querySelector('[data-testid="package-scan-reading"]')).not.toBeNull();
    expect(host.textContent).toContain("Reading label…");
    expect(button(host, "Type it in")).toBeTruthy();
    expect(labelScan).toHaveBeenCalledWith(expect.objectContaining({ label: "data:image/jpeg;base64,LU", front: "data:image/jpeg;base64,FU", barcode: "016000275287" }));

    await act(async () => { release(reply()); });
    await flush();
    const review = host.querySelector('[data-testid="package-review"]')!;
    expect(review).not.toBeNull();
    expect(review.querySelector("h2")?.textContent).toContain("Honey oat clusters");
    expect(review.textContent).toContain("Northfield · Breakfast cereal");
    expect(review.querySelector('[data-testid="package-barcode"]')?.textContent).toBe("0 16000 27528 7");
    const calories = review.querySelector<HTMLInputElement>('input[aria-label="Calories per serving"]')!;
    expect(calories.value).toBe("160");
    expect(review.querySelector<HTMLInputElement>("#package-iron")?.value).toBe("3.6");
    expect(review.querySelector<HTMLInputElement>("#package-serving")?.value).toBe("40");
    // Vitamins and minerals the label didn't print are not listed (they are in Edit all fields).
    expect(review.querySelector("#package-vitaminC")).toBeNull();

    await type(calories, "170");
    await click(host.querySelector('[data-testid="package-save"]'));
    expect(s.onSaved).toHaveBeenCalledTimes(1);
    const food = s.onSaved.mock.calls[0][0] as CustomFood;
    expect(food).toMatchObject({ name: "Honey oat clusters", gtinUpc: "016000275287", category: "Breakfast cereal", sourceLabelPhotoScanned: true });
    expect(food.perServing.energy).toBe(170);
    expect(savedFoods.some((c) => c.id === food.id && c.gtinUpc === "016000275287")).toBe(true);
    // Shared with the food databases (barcode foods always are).
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ id: food.id }), expect.anything());
  });

  it("works under StrictMode, as the app runs: one native session, and the read still lands (review, then a failed read)", async () => {
    const capture = nativeCapture(captured);
    seams.labelScan = async () => reply();
    const host = await mountScan(spies(), { strict: true });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="package-review"]')).not.toBeNull();

    seams.labelScan = async () => { throw new GatewayError("Couldn’t read that label. Try again in better light, or type it in.", 422, "unreadable"); };
    await click(button(host, "Read again"));
    expect(host.querySelector('[data-testid="package-scan-reading"]')?.textContent).toContain("Label not read");
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("renders over the whole app, not inside the sheet that opened it (position: fixed under a transform scrolls)", async () => {
    nativeCapture(captured);
    seams.labelScan = async () => reply();
    await mountScan(spies());
    expect(mounted!.host.querySelector(".package-scan")).toBeNull();
    const page = document.body.querySelector(".package-scan");
    expect(page?.parentElement).toBe(document.body);
  });

  it("an unnamed food asks for a name instead of saving", async () => {
    nativeCapture(captured);
    seams.labelScan = async () => reply({ name: "" });
    const s = spies();
    const host = await mountScan(s);
    const name = host.querySelector<HTMLInputElement>('input[aria-label="Food name"]')!;
    expect(name.placeholder).toBe("Name this food");
    await click(host.querySelector('[data-testid="package-save"]'));
    expect(s.onSaved).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Give this food a name.");
    // The field that needs attention takes focus.
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(undefined))); });
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    await type(name, "Oat clusters");
    expect(host.textContent).not.toContain("Give this food a name.");
  });

  it("Edit all fields hands the whole read food to the typed form", async () => {
    nativeCapture(captured);
    seams.labelScan = async () => reply();
    const s = spies();
    const host = await mountScan(s);
    await click(button(host, "Edit all fields"));
    const draft = s.onTypeIn.mock.calls[0][0] as CustomFoodDraft;
    expect(draft).toMatchObject({ name: "Honey oat clusters", gtinUpc: "016000275287", category: "Breakfast cereal", servingGrams: "40" });
    expect(draft.values.energy).toBe("160");
  });

  it("Type it in from the native camera opens the typed form with the barcode filled in", async () => {
    nativeCapture({ status: "manual", photos: [] });
    const s = spies();
    await mountScan(s);
    expect(s.onTypeIn).toHaveBeenCalledWith({ name: "", gtinUpc: "016000275287", submitToDb: true, servingGrams: "", servingUnitId: "g", values: {} });
  });

  it("closing the native camera closes the flow", async () => {
    nativeCapture({ status: "cancelled" });
    const s = spies();
    await mountScan(s);
    expect(s.onClose).toHaveBeenCalledTimes(1);
    expect(s.onTypeIn).not.toHaveBeenCalled();
  });

  it("retakes unreadable photos but retries server errors without recapture", async () => {
    const capture = nativeCapture(captured);
    let fail: PackageScanError | GatewayError = new GatewayError("Couldn’t read that label. Try again in better light, or type it in.", 422, "unreadable");
    const labelScan = vi.fn(async () => { throw fail; });
    seams.labelScan = labelScan;
    const s = spies();
    const host = await mountScan(s);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Nutrition Facts");
    expect(host.querySelector("h1")?.textContent).toBe("Label not read");
    fail = new GatewayError("Something went wrong. Try again.", 400, "bad_request");
    await click(button(host, "Retake label"));
    expect(capture).toHaveBeenCalledTimes(2);
    expect(labelScan).toHaveBeenCalledTimes(2);
    await click(button(host, "Try again"));
    expect(capture).toHaveBeenCalledTimes(2);
    expect(labelScan).toHaveBeenCalledTimes(3);
    await click(Array.from(host.querySelectorAll(".package-actions button")).find((b) => b.textContent === TYPE_IT_IN));
    expect(s.onTypeIn).toHaveBeenCalledTimes(1);

    act(() => mounted!.root.unmount());
    mounted = undefined;
    seams.labelScan = async () => null;
    const host2 = await mountScan(spies());
    expect(button(host2, "Try again")).toBeUndefined();
    expect(host2.querySelector(".package-actions")?.textContent).toBe(TYPE_IT_IN);
  });

  it("no camera access: the web page asks for photos instead, step by step, and Type it in stays offered", async () => {
    nativeCapture({ status: "permission_denied" });
    const prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    seams.prepare = prepare;
    let release: (value: LabelScanReply) => void = () => undefined;
    seams.labelScan = vi.fn(() => new Promise<LabelScanReply>((resolve) => { release = resolve; }));
    const s = spies();
    const host = await mountScan(s);
    const camera = host.querySelector('[data-testid="package-camera"]')!;
    expect(camera).not.toBeNull();
    expect(host.querySelector('[data-testid="package-camera-title"]')?.textContent).toBe("Take picture of nutrition label");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Camera access is off for Mike. Choose photos instead, or type it in.");
    expect(button(host, "Type it in")).toBeTruthy();
    expect(button(host, "Choose photo")).toBeTruthy();

    const input = host.querySelector<HTMLInputElement>('[data-testid="package-photo-input"]')!;
    const pick = async (name: string) => {
      const file = new File(["x"], name, { type: "image/jpeg" });
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await flush();
    };
    await pick("label.jpg");
    expect(prepare).toHaveBeenLastCalledWith(expect.any(File), 1600);
    // The instruction steps over (out, then in) to the front of the package.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(host.querySelector('[data-testid="package-camera-title"]')?.textContent).toBe("Now take a picture of the front of the package");
    expect(host.querySelector(".package-thumb")).not.toBeNull();
    expect(button(host, "Type it in")).toBeTruthy();

    await pick("front.jpg");
    expect(prepare).toHaveBeenLastCalledWith(expect.any(File), 960);
    expect(host.querySelector('[data-testid="package-scan-reading"]')).not.toBeNull();
    await act(async () => { release(reply()); });
    await flush();
    expect(host.querySelector('[data-testid="package-review"]')).not.toBeNull();
  });
});

/* ------------------------------- Contracts ------------------------------- */

describe("package scan contracts", () => {
  const component = readFileSync("src/components/PackageScan.tsx", "utf8");
  const lib = readFileSync("src/lib/packageScan.ts", "utf8");

  it("the two instructions are Fin's words", () => {
    expect(PACKAGE_STEPS.map((s) => s.title)).toEqual(["Take picture of nutrition label", "Now take a picture of the front of the package"]);
  });

  it("Type it in is on every step: camera, reading, a failed read, and Edit all fields on the review", () => {
    const camera = component.slice(component.indexOf("function PackageCamera("));
    expect(camera).toMatch(/className="tr-accent package-type-in" onClick=\{onTypeIn\}/);
    const reading = component.slice(component.indexOf('data-testid="package-scan-reading"'), component.indexOf("function FrameCorners"));
    expect(reading).toMatch(/className="tr-accent package-type-in" onClick=\{\(\) => typeIn\(\)\}/);
    expect(reading).toMatch(/<button className="tr-secondary" onClick=\{\(\) => typeIn\(\)\}>\{t\(TYPE_IT_IN\)\}<\/button>/);
    expect(component).toMatch(/onEditAll=\{\(\) => typeIn\(draft\)\}/);
  });

  it("looks like Quick Log: its page, frame corners, photo review and primary button", () => {
    expect(component).toContain('className="tr tr-full local-log package-scan"');
    expect(component).toContain('className="tr tr-full local-log photo-result package-scan"');
    expect(component).toContain('className="meal-review review-photo package-review"');
    expect(component).toContain('className="mc-log-recipe"');
    expect(component).toContain('className="plate-frame-box"');
    expect(component).toMatch(/import "\.\/train\/localLog\.css";/);
  });

  it("never sends photos, nutrition or the barcode to analytics", () => {
    for (const src of [component, lib]) {
      // No analytics module is imported and no event is sent from the package flow.
      expect(src).not.toMatch(/from "[^"]*(analytics|posthog|superwall)[^"]*"/i);
      expect(src).not.toMatch(/\b(posthog|superwall|analytics)\.[a-z]|\btrack(Event)?\(/i);
    }
  });

  it("copy is sentence case and never says “on this device”", () => {
    for (const src of [component, lib]) expect(src).not.toMatch(/on this device/i);
    expect(component).not.toMatch(/>[A-Z][a-z]+ [A-Z][a-z]+ [A-Z]/);
  });
});
