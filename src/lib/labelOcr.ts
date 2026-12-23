import { msg } from "../i18n";
import { preferredLabelRegion, isLabelRegion } from "./labelRegion";
import { webRoutingAvailable } from "./webRoutes";
import { CUSTOM_FOOD_UNITS } from "./portionUnits";
import { downscalePhoto } from "./geminiVision";
import { LABEL_NUTRIENTS } from "../../services/llm-gateway/src/shared/labelScan";
import { aiRoute, cloudRoute, consentedAiRoute, fetchJson } from "./mikeRecipeAssistant";
import { AI_CONSENT_DECLINED } from "./aiConsent";
import type { CustomFood } from "./storage";
import { labelServingOf } from "./cookedWeight";
import type { AppState } from "../state/AppStateContext";

export interface LabelOcrResponsePayload {
  region?: string | null;
  supplement?: boolean;
  name?: string | null;
  brand?: string | null;
  servingAmount?: number | null;
  servingUnit?: string | null;
  servingGrams?: number | null;
  perServing?: Record<string, number | null | undefined> | null;
  convertedFromDv?: string[] | null;
  confidence?: number | null;
  warnings?: string[] | null;
}

export type CustomFoodDraft = NonNullable<AppState["customDraft"]>;

const CUSTOM_UNIT_BY_ID = new Map(CUSTOM_FOOD_UNITS.map((u) => [u.id, u]));

function mapServingUnitId(unit: string | null | undefined): string {
  if (!unit) return "g";
  const lower = unit.toLowerCase();
  if (CUSTOM_UNIT_BY_ID.has(lower)) return lower;
  return "g";
}

/** Turn a Gemini label_ocr response into an editable CustomFoodScreen draft.
 *  Preserves explicit 0 while leaving unknown/null fields completely blank. */
export function parseLabelOcrToCustomDraft(
  payload: LabelOcrResponsePayload,
  gtinUpc?: string,
  submitDefault = true,
): CustomFoodDraft {
  const warnings: string[] = [];
  if (Array.isArray(payload.warnings)) {
    for (const w of payload.warnings) {
      if (typeof w === "string" && w.trim()) warnings.push(w.trim());
    }
  }
  if (Array.isArray(payload.convertedFromDv) && payload.convertedFromDv.length > 0) {
    warnings.push(msg("Some % Daily Value rows were converted to amounts — check before saving."));
  }

  const rawUnit = typeof payload.servingUnit === "string" ? payload.servingUnit.trim().toLowerCase() : "";
  const unitId = mapServingUnitId(rawUnit);
  // The draft holds ONE number and ONE unit, and the food's serving weight is number x unit. They must be
  // chosen together: an amount in cups with the unit reset to grams turned "1 cup (240 mL)" into a 1 g serving
  // (and 165 kcal per serving into 16,500 kcal per 100 g). An explicit printed gram/ml weight wins, because it
  // is exact; otherwise the printed amount keeps its own unit.
  let servingGramsText = "";
  let servingUnitId = "g";
  const printedWeight = typeof payload.servingGrams === "number" && Number.isFinite(payload.servingGrams) && payload.servingGrams > 0
    ? payload.servingGrams
    : null;
  const printedAmount = typeof payload.servingAmount === "number" && Number.isFinite(payload.servingAmount) && payload.servingAmount > 0
    ? payload.servingAmount
    : null;
  if (printedWeight !== null) {
    servingGramsText = String(printedWeight);
    servingUnitId = unitId === "ml" ? "ml" : "g";
  } else if (printedAmount !== null && (rawUnit === "g" || rawUnit === "ml")) {
    servingGramsText = String(printedAmount);
    servingUnitId = unitId;
  } else {
    warnings.unshift(msg("Serving weight wasn’t printed. Check it before saving."));
  }

  const values: Record<string, string> = {};
  const rawPer = payload.perServing ?? {};
  for (const [key, val] of Object.entries(rawPer)) {
    if (Object.hasOwn(LABEL_NUTRIENTS, key) && typeof val === "number" && Number.isFinite(val) && val >= 0) {
      values[key] = String(val);
    }
  }

  const cleanCode = gtinUpc ? gtinUpc.replace(/\D/g, "") : "";
  return {
    name: typeof payload.name === "string" ? payload.name.trim() : "",
    ...(typeof payload.brand === "string" && payload.brand.trim() ? { brand: payload.brand.trim() } : {}),
    ...(cleanCode ? { gtinUpc: cleanCode } : {}),
    ...(warnings.length ? { ocrWarnings: [...new Set(warnings)] } : {}),
    ...(isLabelRegion(payload.region) ? { labelRegion: payload.region } : {}),
    ...(payload.supplement ? { supplement: true } : {}),
    sourceLabelPhotoScanned: true,
    submitToDb: submitDefault,
    servingGrams: servingGramsText,
    servingUnitId,
    values,
  };
}

export function cloudLabelOcrAvailable(): boolean {
  return aiRoute() != null;
}

// Package captures have already been cropped, bounded and stripped of metadata.
// Reusing the encoded bytes avoids a second JPEG pass at meal-photo resolution.
function packageImage(url: string) {
  const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match) throw new Error("Invalid package image");
  return { mimeType: match[1], data: match[2] };
}

export async function analyzeNutritionLabelPhoto(
  source: string | Blob,
  gtinUpc?: string,
  signal?: AbortSignal,
  confirmedScan?: { front?: string },
): Promise<CustomFoodDraft> {
  if (!aiRoute()) throw new Error("not_configured");
  const route = await consentedAiRoute(confirmedScan ? "confirmedScan" : "foodLog");
  if (!route) throw new Error(AI_CONSENT_DECLINED);
  const image = confirmedScan && typeof source === "string" ? packageImage(source) : await downscalePhoto(source);
  const front = confirmedScan?.front ? packageImage(confirmedScan.front) : undefined;
  const res = await fetchJson<{ label?: LabelOcrResponsePayload }>(route.url, {
    method: "POST",
    body: { kind: "label_ocr", image, ...(front ? { front } : {}), ...(!webRoutingAvailable() ? { region: preferredLabelRegion() } : {}), ...(gtinUpc ? { gtinUpc } : {}) },
    ...(route.headers ? { headers: route.headers } : {}),
    signal,
    timeoutMs: 25_000,
  });
  return parseLabelOcrToCustomDraft(res.label ?? {}, gtinUpc);
}

/** Non-blocking best-effort submission to Mike's barcode curation queue.
 *  Never blocks or fails the local custom food save. */
export async function submitBarcodeLabel(
  food: CustomFood,
  options: { warnings?: string[] } = {},
): Promise<boolean> {
  if (!food.gtinUpc) return false;
  const route = cloudRoute();
  if (!route) return false;
  try {
    await fetchJson<{ ok?: boolean }>(route.url, {
      method: "POST",
      body: {
        kind: "barcode_submit",
        gtinUpc: food.gtinUpc,
        name: food.name,
        brand: food.brand ?? null,
        // Public data states the label's serving, never a cooked weight.
        ...labelServingOf(food),
        perServing: food.perServing,
        ocrMetadata: {
          sourceLabelPhotoScanned: Boolean(food.sourceLabelPhotoScanned),
          ...(options.warnings?.length ? { warnings: options.warnings } : {}),
        },
      },
      ...(route.headers ? { headers: route.headers } : {}),
      timeoutMs: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}
