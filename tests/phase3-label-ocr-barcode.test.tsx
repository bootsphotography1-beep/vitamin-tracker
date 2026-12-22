import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { BarcodeScan } from "../src/components/BarcodeScan";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { lookupBarcode } from "../src/lib/barcodeLookup";
import { parseLabelOcrToCustomDraft } from "../src/lib/labelOcr";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";
import {
  normalizeBarcodeSubmitPayload,
  parseLabelOcrResult,
} from "../supabase/functions/mike-chat/labelOcr";
import { handleRequest } from "../supabase/functions/mike-chat/index";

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

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 3 WS 8: Label OCR schema & Edge Function validation", () => {
  it("keeps unlisted nutrients null, preserves explicit 0, and rejects negative numbers", () => {
    const raw = JSON.stringify({
      name: "Oat Drink",
      brand: "Mornings",
      servingAmount: 1,
      servingUnit: "cup",
      servingGrams: 240,
      perServing: {
        energy: 120,
        protein: 3,
        carbohydrates: 16,
        totalFat: 5,
        fiber: 2,
        calcium: 350,
        iron: 0,
        magnesium: null,
        potassium: 390,
        sodium: 100,
        vitaminA: 150,
        vitaminC: 0,
        vitaminD: -5,
        vitaminB12: 1.2,
        folateDfe: null,
      },
      convertedFromDv: ["calcium"],
      confidence: 0.91,
      warnings: [],
    });

    const parsed = parseLabelOcrResult(raw);
    expect(parsed.name).toBe("Oat Drink");
    expect(parsed.brand).toBe("Mornings");
    expect(parsed.servingGrams).toBe(240);
    expect(parsed.perServing.iron).toBe(0);
    expect(parsed.perServing.vitaminC).toBe(0);
    expect(parsed.perServing.magnesium).toBeNull();
    expect(parsed.perServing.folateDfe).toBeNull();
    expect(parsed.perServing.vitaminD).toBeNull();
    expect(parsed.convertedFromDv).toEqual(["calcium"]);

    const draft = parseLabelOcrToCustomDraft(parsed, "012345678905");
    expect(draft.gtinUpc).toBe("012345678905");
    expect(draft.values.iron).toBe("0");
    expect(draft.values.magnesium).toBeUndefined();
    expect(draft.ocrWarnings?.some((w) => w.includes("% Daily Value"))).toBe(true);
  });

  it("warns when serving weight in grams was not printed on the label", () => {
    const draft = parseLabelOcrToCustomDraft(
      {
        name: "Crunch Bar",
        servingAmount: 1,
        servingUnit: "bar",
        servingGrams: null,
        perServing: { energy: 190, protein: 12 },
        warnings: [],
      },
      "041220123456",
    );
    expect(draft.servingGrams).toBe("");
    expect(draft.ocrWarnings?.some((w) => w.includes("Serving weight wasn’t printed"))).toBe(true);
  });

  it("validates barcode submissions strictly", () => {
    expect("error" in normalizeBarcodeSubmitPayload({ gtinUpc: "123", name: "x", servingGrams: 50 })).toBe(true);
    expect("error" in normalizeBarcodeSubmitPayload({ gtinUpc: "012345678905", name: "", servingGrams: 50 })).toBe(true);
    const valid = normalizeBarcodeSubmitPayload({
      gtinUpc: "012345678905",
      name: "Oat Drink",
      brand: "Mornings",
      servingGrams: 240,
      servingLabel: "1 cup",
      perServing: { energy: 120, vitaminC: 0, fiber: -1, magnesium: null },
    });
    expect("error" in valid).toBe(false);
    if (!("error" in valid)) {
      expect(valid.perServing).toEqual({ energy: 120, vitaminC: 0 });
    }
  });

  it("handles kind=label_ocr and kind=barcode_submit in mike-chat Edge Function", async () => {
    let readable = true;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("generativelanguage.googleapis.com")) {
        const parts = JSON.parse(String(init?.body)).contents[0].parts;
        expect(parts.slice(1).map((part: { inline_data: { data: string } }) => part.inline_data.data)).toEqual(["AAAA", "BBBB"]);
        expect(parts[0].text).not.toContain("012345678905");
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        readable,
                        name: "Greek Honey Yogurt",
                        brand: "Meadow",
                        servingAmount: 170,
                        servingUnit: "g",
                        servingGrams: 170,
                        perServing: {
                          energy: 130,
                          protein: 15,
                          carbohydrates: 12,
                          totalFat: 2.5,
                          fiber: 0,
                          calcium: 180,
                          iron: null,
                          magnesium: null,
                          potassium: 220,
                          sodium: 55,
                          vitaminA: null,
                          vitaminC: 0,
                          vitaminD: null,
                          vitaminB12: null,
                          folateDfe: null,
                        },
                        convertedFromDv: [],
                        confidence: 0.94,
                        warnings: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/rest/v1/barcode_label_submissions")) {
        return new Response(JSON.stringify([{ id: "sub-1" }]), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const env = {
      MIKE_AI_PROVIDER: "gemini",
      MIKE_AI_API_KEY: "test-gemini-key",
      MIKE_AI_ALLOW_GUEST: "true",
      SUPABASE_URL: "https://demo.supabase.co",
      SUPABASE_ANON_KEY: "anon-test",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
    };

    const readLabel = () => handleRequest(
      new Request("https://demo.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json", apikey: "anon-test" },
        body: JSON.stringify({
          kind: "label_ocr",
          gtinUpc: "012345678905",
          image: { mimeType: "image/jpeg", data: "AAAA" },
          front: { mimeType: "image/jpeg", data: "BBBB" },
        }),
      }),
      { env, fetch: fetchMock },
    );
    const ocrRes = await readLabel();
    expect(ocrRes.status).toBe(200);
    const ocrJson = await ocrRes.json();
    expect(ocrJson.label.name).toBe("Greek Honey Yogurt");
    expect(ocrJson.label.perServing.iron).toBeNull();
    expect(ocrJson.label.perServing.fiber).toBe(0);

    readable = false;
    const retake = await readLabel();
    expect(retake.status).toBe(422);
    expect(await retake.json()).toMatchObject({ error: "unreadable" });

    const submitRes = await handleRequest(
      new Request("https://demo.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json", apikey: "anon-test" },
        body: JSON.stringify({
          kind: "barcode_submit",
          gtinUpc: "012345678905",
          name: "Greek Honey Yogurt",
          brand: "Meadow",
          servingGrams: 170,
          servingLabel: "170 g",
          perServing: { energy: 130, protein: 15 },
        }),
      }),
      { env, fetch: fetchMock },
    );
    expect(submitRes.status).toBe(201);
  });
});

describe("Phase 3 WS 8: Barcode lookup priority & BarcodeScan -> CustomFoodScreen flow", () => {
  it("resolves user customFoods with gtinUpc #1 even offline, and checks verified_barcode_foods online", async () => {
    const prevOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    try {
      const offlineHit = await lookupBarcode("099887766550", undefined, undefined, {
        customFoods: [
          {
            id: "custom-bc-1",
            name: "Private Berry Drink",
            brand: "LocalCo",
            gtinUpc: "099887766550",
            servingGrams: 250,
            servingLabel: "1 bottle",
            perServing: { energy: 90, protein: 2 },
            createdAt: 100,
          },
        ],
      });
      expect(offlineHit.status).toBe("match");
      if (offlineHit.status === "match") {
        expect(offlineHit.foods[0].name).toBe("Private Berry Drink");
        expect(offlineHit.foods[0].brand).toBe("LocalCo");
      }
    } finally {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: prevOnline });
    }

    vi.stubGlobal("process", {
      ...process,
      env: {
        ...process.env,
        VITE_BARCODE_VERIFIED_URL: "https://demo.supabase.co/rest/v1/verified_barcode_foods",
      },
    });
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify([
          {
            id: "v-1",
            gtin_upc: "077034085228",
            name: "Verified Granola",
            brand: "Sun",
            per_100g: { energy: 420, protein: 10 },
            servings: [{ label: "100 g", grams: 100 }],
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const verifiedHit = await lookupBarcode("077034085228");
    expect(verifiedHit.status).toBe("match");
    if (verifiedHit.status === "match") {
      expect(verifiedHit.foods[0].name).toBe("Verified Granola");
    }
  });

  it("offers manual label entry on not-found (no label-photo control), prefills CustomFoodScreen with the barcode, and saves locally", async () => {
    vi.stubGlobal("process", {
      ...process,
      env: { ...process.env, VITE_BARCODE_LOOKUP_URL: "https://lookup.test/barcode" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ status: "not-found" }), { status: 200 })),
    );

    const onCreateWithDraft = vi.fn();
    const host = mount(
      createElement(BarcodeScan, {
        onClose: vi.fn(),
        onSelect: vi.fn(),
        onCreate: vi.fn(),
        onCreateWithDraft,
      }),
    );

    // Switch to manual entry and look up unknown barcode
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Type barcode")) ?? null);
    const numInput = host.querySelector<HTMLInputElement>("input[inputmode='numeric']")!;
    changeInput(numInput, "012345678905");
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(host.querySelector('[data-testid="barcode-not-found"]')).not.toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Barcode not found");
    expect(host.textContent).not.toContain("We don’t have this barcode yet");
    // Photo recognition is removed: no label-photo button and no file input.
    expect(host.querySelector('[data-testid="barcode-take-label-photo"]')).toBeNull();
    expect(host.querySelector('[data-testid="barcode-label-photo-input"]')).toBeNull();
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(host.textContent).not.toMatch(/photo/i);

    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Add custom food")) ?? null);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(onCreateWithDraft).toHaveBeenCalledTimes(1);
    const draft = onCreateWithDraft.mock.calls[0][0];
    expect(draft.gtinUpc).toBe("012345678905");

    // Now render CustomFoodScreen with that OCR draft and verify warnings + opt-in + save
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
    function DraftHarness() {
      const { state, dispatch } = useAppState();
      if (!state.customOpen) {
        return createElement(
          "button",
          {
            type: "button",
            "data-testid": "open-draft",
            onClick: () => dispatch({ type: "openCustom", draft }),
          },
          "Open",
        );
      }
      return createElement(CustomFoodScreen);
    }

    const customHost = mount(createElement(Providers, null, createElement(DraftHarness)));
    click(customHost.querySelector('[data-testid="open-draft"]'));
    expect(customHost.querySelector('[data-testid="custom-food-ocr-warnings"]')).toBeNull();
    expect(customHost.querySelector('[data-testid="custom-food-gtin"]')?.textContent).toBe("012345678905");
    // Final design (Fin, Dec 11 4:58 PM): the barcode create screen has no toggle and no note.
    expect(customHost.querySelector('[data-testid="custom-food-submit-db"]')).toBeNull();
    expect(customHost.querySelector('[data-testid="custom-food-share-opt-out"]')).toBeNull();
    expect(customHost.querySelector('[data-testid="custom-food-verify-note"]')).toBeNull();

    changeInput(customHost.querySelector<HTMLInputElement>('#custom-name')!, "Typed Almond Bar");
    changeInput(customHost.querySelector<HTMLInputElement>('#custom-serving')!, "45");
    changeInput(customHost.querySelector<HTMLInputElement>('#custom-energy')!, "210");
    click([...customHost.querySelectorAll("button")].find((b) => b.textContent?.includes("Save custom food")) ?? null);
    const savedFood = loadState().state.customFoods.find((f) => f.name === "Typed Almond Bar");
    expect(savedFood).toBeTruthy();
    expect(savedFood?.gtinUpc).toBe("012345678905");
    expect(savedFood?.sourceLabelPhotoScanned).toBeFalsy();
  });
});
