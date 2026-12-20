/**
 * Add a packaged food from photos (Fin, 2026-12-20): a barcode no food database knows → "Add food" → a photo of the
 * nutrition label, then one of the front of the package → Mike reads both and fills in an editable food, saved under
 * the barcode so the next scan of that product finds it.
 *
 * Reading goes to Mike's gateway (/label-scan) first. When the gateway is unreachable or failing, the older cloud label
 * reader (mike-chat label_ocr, label photo only) is tried. When neither is set up, "Add food" goes straight to the
 * typed form, so nobody photographs a package only to be told it can't be read.
 *
 * The photos never leave the iPhone without the person's AI consent (both readers ask first), and nothing here logs
 * them, their nutrition or the barcode to analytics.
 */
import { AI_CONSENT_DECLINED } from "./aiConsent";
import { analyzeNutritionLabelPhoto, cloudLabelOcrAvailable, type CustomFoodDraft } from "./labelOcr";
import { GatewayError, gatewayAvailable, labelScan, resizeForUpload, type LabelScanReply } from "./llmGateway";
import { CUSTOM_FOOD_UNITS } from "./portionUnits";
import { LABEL_NUTRIENTS } from "../../services/llm-gateway/src/shared/labelScan";
import type { PackageCaptureStep } from "./nativeFoodVision";

/** The camera's two steps. The titles are the instructions at the top of the camera, word for word. */
export const PACKAGE_STEPS: readonly PackageCaptureStep[] = [
  { title: "Take picture of nutrition label", hint: "Fit the whole panel inside the frame", shape: "label" },
  { title: "Now take a picture of the front of the package", hint: "Include the name and brand", shape: "package" },
];

/** The way out of the camera into the typed form, offered on every step. */
export const TYPE_IT_IN = "Type it in";

/** Long edge of the label upload: small print stays legible. The front only needs the name and brand. */
export const LABEL_UPLOAD_EDGE = 1280;
export const FRONT_UPLOAD_EDGE = 960;

export interface PackagePhotos {
  /** Upload copies (data URLs, metadata already stripped by the re-encode). */
  label: string;
  front?: string;
  /** Small copies for the screen. */
  labelPreview: string;
  frontPreview?: string;
}

export type PackageScanErrorCode = "unreadable" | "offline" | "busy" | "unavailable" | "error";

export class PackageScanError extends Error {
  constructor(message: string, readonly code: PackageScanErrorCode) {
    super(message);
    this.name = "PackageScanError";
  }
}

const UNREADABLE = "Couldn’t read that label. Try again in better light, or type it in.";
const UNAVAILABLE = "Reading labels needs Mike’s cloud AI. Type it in instead.";
const CONSENT_OFF = "Cloud AI is off, so Mike can’t read the label. Type it in instead.";
const GENERIC = "Couldn’t read the label. Try again, or type it in.";

/** True when a reader is set up for this person: otherwise "Add food" opens the typed form directly. */
export function packageScanAvailable(): boolean {
  return gatewayAvailable() || cloudLabelOcrAvailable();
}

/** Re-encode a camera or library image for upload: bounded size, and no EXIF or location left in it. */
export async function preparePackagePhoto(source: string | Blob, edge: number): Promise<string> {
  return resizeForUpload(source, edge);
}

/* ------------------------------ Reply → draft ----------------------------- */

const UNIT_ALIASES: Record<string, string> = {
  g: "g", gram: "g", grams: "g", gr: "g",
  ml: "ml", milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml",
  oz: "oz", ounce: "oz", ounces: "oz",
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  "fl oz": "fl_oz", "fl. oz": "fl_oz", "fl.oz": "fl_oz", floz: "fl_oz", "fluid ounce": "fl_oz", "fluid ounces": "fl_oz",
  tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  tbsp: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp", tbs: "tbsp",
  cup: "cup", cups: "cup",
};

/** A printed household unit Mike can weigh ("cups" → cup), or null ("bar", "pieces", "container"). */
export function customUnitFor(unit: string | null | undefined): string | null {
  if (!unit) return null;
  const clean = unit.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
  const id = UNIT_ALIASES[clean];
  return id && CUSTOM_FOOD_UNITS.some((u) => u.id === id) ? id : null;
}

function positive(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Turn a /label-scan reply into the editable custom food draft, tied to the scanned barcode. */
export function draftFromLabelScan(reply: LabelScanReply, barcode: string): CustomFoodDraft {
  const { serving } = reply;
  // The draft holds one amount and one unit, and the food's weight is amount × unit: a printed metric weight is exact
  // and wins; otherwise a household amount Mike can weigh ("1 cup"); otherwise the person fills it in.
  let servingGrams = "";
  let servingUnitId = "g";
  if (positive(serving.metricAmount) && serving.metricUnit) {
    servingGrams = String(serving.metricAmount);
    servingUnitId = serving.metricUnit;
  } else {
    const unit = customUnitFor(serving.unit);
    if (positive(serving.amount) && unit) {
      servingGrams = String(serving.amount);
      servingUnitId = unit;
    }
  }

  const values: Record<string, string> = {};
  for (const [key, amount] of Object.entries(reply.perServing)) {
    // Only rows the label contract knows (the reply crossed the network; anything else is never shown or saved).
    if (!Object.hasOwn(LABEL_NUTRIENTS, key)) continue;
    if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0) values[key] = String(amount);
  }

  const warnings = [...new Set(reply.warnings.map((w) => w.trim()).filter(Boolean))];
  if (!servingGrams && !warnings.some((w) => w.startsWith("Serving weight"))) {
    warnings.unshift("Serving weight wasn’t printed. Check it before saving.");
  }
  const code = barcode.replace(/\D/g, "");
  return {
    name: reply.name.trim(),
    ...(reply.brand?.trim() ? { brand: reply.brand.trim() } : {}),
    ...(reply.category ? { category: reply.category } : {}),
    ...(code ? { gtinUpc: code } : {}),
    ...(warnings.length ? { ocrWarnings: warnings } : {}),
    sourceLabelPhotoScanned: true,
    // A barcode food is always shared with the food databases: no opt-out (lesson, 2026-12).
    submitToDb: true,
    servingGrams,
    servingUnitId,
    values,
  };
}

/* --------------------------------- Reading -------------------------------- */

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** Worth trying the other reader: the gateway was unreachable or failing, not refusing this label. */
function transient(err: GatewayError): boolean {
  return err.status === 0 || err.status >= 500;
}

/** A gateway from before /label-scan answers 404: the route is missing, not the label. The app can ship before the
 *  worker, so this falls back to the older reader like an outage, and is never shown as a reading error. */
function missingRoute(err: GatewayError): boolean {
  return err.status === 404;
}

function gatewayFailure(err: GatewayError): PackageScanError {
  if (err.status === 0) return new PackageScanError(err.message, "offline");
  if (err.status === 429) return new PackageScanError(err.message, "busy");
  if (err.code === "unreadable") return new PackageScanError(err.message || UNREADABLE, "unreadable");
  return new PackageScanError(err.message || GENERIC, "error");
}

async function readWithCloudOcr(photos: PackagePhotos, barcode: string, signal?: AbortSignal): Promise<CustomFoodDraft> {
  try {
    const draft = await analyzeNutritionLabelPhoto(photos.label, barcode, signal);
    if (!draft.name && !Object.keys(draft.values).length) throw new PackageScanError(UNREADABLE, "unreadable");
    // Barcode foods are always shared (no opt-out); the older reader has no category.
    return { ...draft, submitToDb: true };
  } catch (err) {
    if (isAbort(err) || err instanceof PackageScanError) throw err;
    if (err instanceof Error && err.message === AI_CONSENT_DECLINED) throw new PackageScanError(CONSENT_OFF, "unavailable");
    if (err instanceof Error && err.message === "not_configured") throw new PackageScanError(UNAVAILABLE, "unavailable");
    throw new PackageScanError(GENERIC, "error");
  }
}

/** Read the photos into a custom food draft. Throws PackageScanError (or an AbortError when cancelled). */
export async function readPackage(photos: PackagePhotos, barcode: string, signal?: AbortSignal): Promise<CustomFoodDraft> {
  let gatewayError: GatewayError | null = null;
  if (gatewayAvailable()) {
    try {
      const reply = await labelScan({ label: photos.label, front: photos.front, barcode, signal });
      if (reply) return draftFromLabelScan(reply, barcode);
      // Null: the person kept AI on the iPhone when asked.
      throw new PackageScanError(CONSENT_OFF, "unavailable");
    } catch (err) {
      if (isAbort(err) || err instanceof PackageScanError) throw err;
      if (!(err instanceof GatewayError)) throw new PackageScanError(GENERIC, "error");
      if (missingRoute(err) && !cloudLabelOcrAvailable()) throw new PackageScanError(UNAVAILABLE, "unavailable");
      if (!(transient(err) || missingRoute(err)) || !cloudLabelOcrAvailable()) throw gatewayFailure(err);
      // Unreachable or failing: the older reader may still be up.
      gatewayError = err;
    }
  }
  if (cloudLabelOcrAvailable()) {
    try {
      return await readWithCloudOcr(photos, barcode, signal);
    } catch (err) {
      // Both readers failed for no reason of the label's: say what the first one hit (offline, most often).
      if (gatewayError && !missingRoute(gatewayError) && err instanceof PackageScanError && err.code === "error") throw gatewayFailure(gatewayError);
      throw err;
    }
  }
  throw new PackageScanError(UNAVAILABLE, "unavailable");
}
