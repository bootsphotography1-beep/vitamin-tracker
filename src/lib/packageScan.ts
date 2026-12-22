import { isLabelRegion } from "./labelRegion";
/**
 * Add a packaged food from photos (Fin, 2026-12-20): a barcode no food database knows → "Add food" → a photo of the
 * nutrition label, then one of the front of the package → Mike reads both and fills in an editable food, saved under
 * the barcode so the next scan of that product finds it.
 *
 * Gateway builds use /label-scan exclusively. The Worker owns outage handling and spend limits.
 * Builds without a gateway use mike-chat label_ocr.
 * The final camera step discloses the upload before capture. Nothing here logs
 * photos, their nutrition or the barcode to analytics.
 */
import { AI_CONSENT_DECLINED } from "./aiConsent";
import { analyzeNutritionLabelPhoto, cloudLabelOcrAvailable, type CustomFoodDraft } from "./labelOcr";
import { GatewayError, gatewayAvailable, gatewayUrl, labelScan, resizeForUpload, type LabelScanReply } from "./llmGateway";
import { CUSTOM_FOOD_UNITS } from "./portionUnits";
import { LABEL_NUTRIENTS } from "../../services/llm-gateway/src/shared/labelScan";
import type { PackageCaptureStep } from "./nativeFoodVision";
import { msg, t } from "../i18n";

/** The camera's two steps. The titles are the instructions at the top of the camera, word for word. */
export const PACKAGE_STEPS: readonly PackageCaptureStep[] = [
  { get title() { return t("Take picture of nutrition label"); }, get hint() { return t("Fill the frame with the Nutrition Facts panel. Avoid glare."); }, shape: "label" },
  { get title() { return t("Now take a picture of the front of the package"); }, get hint() { return t("Capture the name and brand to send both photos to Google Gemini."); }, shape: "package" },
];

/** The way out of the camera into the typed form, offered on every step. */
export const TYPE_IT_IN = msg("Type it in");

/** Long edge of the label upload: small print stays legible. The front only needs the name and brand. */
export const LABEL_UPLOAD_EDGE = 1600;
export const FRONT_UPLOAD_EDGE = 960;

export interface PackagePhotos {
  /** Set only when the camera's disclosed final step was completed. */
  confirmedScan?: boolean;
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

const UNREADABLE = msg("Turn the package to the Nutrition Facts panel. Retake the whole panel in good light.");
const UNAVAILABLE = msg("Reading labels needs Mike’s cloud AI. Type it in instead.");
const CONSENT_OFF = msg("Cloud AI is off, so Mike can’t read the label. Type it in instead.");
const GENERIC = msg("Couldn’t read the label. Try again, or type it in.");

/** True when a reader is set up for this person: otherwise "Add food" opens the typed form directly. */
export function packageScanAvailable(): boolean {
  return gatewayAvailable() || (!gatewayUrl() && cloudLabelOcrAvailable());
}

/** Re-encode a camera or library image for upload: bounded size, and no EXIF or location left in it. */
export async function preparePackagePhoto(source: string | Blob | HTMLCanvasElement, edge: number): Promise<string> {
  // Allow room for both base64 images in the older reader's 1.6 MB JSON body.
  return resizeForUpload(source, edge, edge === FRONT_UPLOAD_EDGE ? 270_000 : 900_000);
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
  const serving = reply.serving ?? {};
  // The draft holds one amount and one unit, and the food's weight is amount × unit: a printed metric weight is exact
  // and wins; otherwise a household amount Mike can weigh ("1 cup"); otherwise the person fills it in.
  let servingGrams = "";
  let servingUnitId = "g";
  if (positive(serving.metricAmount) && (serving.metricUnit === "ml" || serving.metricUnit === "g")) {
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

  const warnings = [...new Set((Array.isArray(reply.warnings) ? reply.warnings : []).map((w) => typeof w === "string" ? w.trim() : "").filter(Boolean))];
  if (!servingGrams && !warnings.some((w) => w.startsWith("Serving weight"))) {
    warnings.unshift(t("Serving weight wasn’t printed. Check it before saving."));
  }
  const code = barcode.replace(/\D/g, "");
  return {
    name: typeof reply.name === "string" ? reply.name.trim() : "",
    ...(typeof reply.brand === "string" && reply.brand.trim() ? { brand: reply.brand.trim() } : {}),
    ...(reply.category ? { category: reply.category } : {}),
    ...(code ? { gtinUpc: code } : {}),
    ...(warnings.length ? { ocrWarnings: warnings } : {}),
    ...(isLabelRegion(reply.region) ? { labelRegion: reply.region } : {}),
    ...(reply.supplement ? { supplement: true } : {}),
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

function gatewayFailure(err: GatewayError): PackageScanError {
  if (err.status === 0) return new PackageScanError(err.message, "offline");
  if (err.status === 429) return new PackageScanError(err.message, "busy");
  if (err.code === "unreadable" || err.status === 422) return new PackageScanError(t(UNREADABLE), "unreadable");
  return new PackageScanError(err.message || t(GENERIC), "error");
}

// A front-of-pack claim (even a calorie number) is not a panel. A supplement
// can legitimately list a single dose. Printed zeroes count as real rows.
function checkedDraft(draft: CustomFoodDraft): CustomFoodDraft {
  const rows = Object.entries(draft.values).filter(([key, value]) =>
    Object.hasOwn(LABEL_NUTRIENTS, key) && value.trim() && Number.isFinite(Number(value)) && Number(value) >= 0);
  if (rows.length < (draft.supplement ? 1 : 2)) throw new PackageScanError(t(UNREADABLE), "unreadable");
  return draft;
}

async function readWithCloudOcr(photos: PackagePhotos, barcode: string, signal?: AbortSignal): Promise<CustomFoodDraft> {
  try {
    const draft = checkedDraft(await analyzeNutritionLabelPhoto(photos.label, barcode, signal, photos.confirmedScan ? { front: photos.front } : undefined));
    // Barcode foods are always shared (no opt-out); the older reader has no category.
    return { ...draft, submitToDb: true };
  } catch (err) {
    if (isAbort(err) || err instanceof PackageScanError) throw err;
    if (err instanceof Error && err.message === "HTTP 422") throw new PackageScanError(t(UNREADABLE), "unreadable");
    if (err instanceof Error && err.message === AI_CONSENT_DECLINED) throw new PackageScanError(t(CONSENT_OFF), "unavailable");
    if (err instanceof Error && err.message === "not_configured") throw new PackageScanError(t(UNAVAILABLE), "unavailable");
    throw new PackageScanError(t(GENERIC), "error");
  }
}

/** Read the photos into a custom food draft. Throws PackageScanError (or an AbortError when cancelled). */
export async function readPackage(photos: PackagePhotos, barcode: string, signal?: AbortSignal): Promise<CustomFoodDraft> {
  if (gatewayAvailable()) {
    try {
      const reply = await labelScan({ confirmedScan: photos.confirmedScan, label: photos.label, front: photos.front, barcode, signal });
      if (reply) {
        if (!reply.perServing) throw new PackageScanError(t(UNREADABLE), "unreadable");
        return checkedDraft(draftFromLabelScan(reply, barcode));
      }
      // The session or permission may have changed during capture.
      throw new PackageScanError(t(CONSENT_OFF), "unavailable");
    } catch (err) {
      if (isAbort(err) || err instanceof PackageScanError) throw err;
      if (!(err instanceof GatewayError)) throw new PackageScanError(t(GENERIC), "error");
      if (err.status === 404) throw new PackageScanError(t(UNAVAILABLE), "unavailable");
      throw gatewayFailure(err);
    }
  }
  if (!gatewayUrl() && cloudLabelOcrAvailable()) return readWithCloudOcr(photos, barcode, signal);
  throw new PackageScanError(t(UNAVAILABLE), "unavailable");
}
