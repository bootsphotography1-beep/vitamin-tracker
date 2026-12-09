import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "./motion/useReducedMotion";
import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { Icon } from "./ui/Icon";
import { FoodParticleReveal } from "./FoodParticleReveal";
import { trackEvent } from "../lib/analytics";
import { matchingExclusionLabels } from "../lib/allergens";
import { matchesPreferences } from "../lib/recommendations";
import {
  estimateFoodGrams,
  estimateNutrientsForFood,
  matchAppleVisionLabelsToFoods,
  PREP_DENSITY_FACTORS,
  QUICK_ESTIMATE_FOOD_IDS,
  VISUAL_PORTION_ANCHORS,
  type AnchorId,
  type PrepId,
  type VisionEstimateContext,
  type VisionMatchCandidate,
} from "../lib/foodEstimator";
import {
  analyzePhotoWithGemini,
  cloudVisionAvailable,
  downscalePhoto,
  matchPhotoItems,
  type PhotoMealLine,
} from "../lib/geminiVision";
import { PhotoMealReview } from "./PhotoMealReview";
import {
  nativeFoodVisionPlugin,
  type NativeFoodVisionAnalyzedResult,
} from "../lib/nativeFoodVision";
import { filterFoods } from "../lib/search";
import { getCatalogFood } from "../data/catalogAccess";
import { rememberBarcodeFood } from "../lib/barcodeLookup";
import { mergeSearchFoods, searchOnlineFoods } from "../lib/onlineFoodSearch";
import { gatePremiumFeature, recordSuccessfulFeatureUse } from "../lib/premiumGate";
import { usePremiumOptional } from "../state/PremiumContext";

export interface FoodPhotoEstimatorProps {
  open: boolean;
  mealLabel: string;
  foods: readonly Food[];
  diet?: DietPattern;
  exclusions?: ExclusionTag[];
  onClose: () => void;
  /** Open the detailed Portion screen pre-filled with the estimated grams. */
  onApplyEstimate: (food: Food, estimatedGrams: number) => void;
  /** Optional 1-tap Cal AI–style direct log to the active meal/diary. */
  onDirectLog?: (food: Food, estimatedGrams: number) => void;
  /** Logs every confirmed line of a Gemini photo scan at once. */
  onLogMany?: (items: { food: Food; grams: number }[]) => void;
  /** Desktop presents a normal file chooser without claiming camera access. */
  desktop?: boolean;
}

const MACRO_TILES: { id: NutrientId; label: string; tone: "protein" | "carbs" | "fat" }[] = [
  { id: "protein", label: "Protein", tone: "protein" },
  { id: "carbohydrates", label: "Carbs", tone: "carbs" },
  { id: "totalFat", label: "Fat", tone: "fat" },
];

const MICROS: NutrientId[] = ["fiber", "iron", "vitaminC", "magnesium"];
const RESULT_LIMIT = 8;

function formatCompact(value: number | null | undefined, unit: string, decimals = 1): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return `${rounded} ${unit}`;
}

/**
 * Cal AI–style on-device Apple Vision photo-to-log sheet.
 *
 * Step 1: Snap a meal photo (requests iOS Camera permission on demand) or pick
 *         from Photos. Apple Vision classifies the food and segments its
 *         foreground portion area strictly on-device.
 * Step 2: Shows a clean, scannable macro & gram card with 1-tap "Log to <meal>"
 *         plus lightweight inline +/- portion steppers and optional refinement.
 */
export function FoodPhotoEstimator({
  open,
  mealLabel,
  foods,
  diet = "none",
  exclusions = [],
  onClose,
  onApplyEstimate,
  onDirectLog,
  onLogMany,
  desktop = false,
}: FoodPhotoEstimatorProps) {
  const [photoLines, setPhotoLines] = useState<PhotoMealLine[] | null>(null);
  const [selectedFood, setSelectedFood] = useState<Food | null>(null);
  const [query, setQuery] = useState("");
  const [anchorId, setAnchorId] = useState<AnchorId>("cupped-hand");
  const [prepId, setPrepId] = useState<PrepId>("fresh");
  const [fineTunePercent, setFineTunePercent] = useState(0);
  const [manualGrams, setManualGrams] = useState<number | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [visionResult, setVisionResult] = useState<NativeFoodVisionAnalyzedResult | null>(null);
  const [visionMatches, setVisionMatches] = useState<VisionMatchCandidate[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [onlineFoods, setOnlineFoods] = useState<Food[]>([]);

  // Null outside a PremiumProvider (standalone tests): the free fallback below
  // keeps the gate working without one. Only the AI photo scan is gated —
  // manual picking and barcode scanning stay free and unlimited.
  const premium = usePremiumOptional();
  const checkScanAccess = () =>
    premium ? premium.checkFeatureAccess("ai_food_scan") : gatePremiumFeature("ai_food_scan", { isPremium: false });
  const recordScanSuccess = () => {
    if (premium) premium.recordFeatureUse("ai_food_scan");
    else recordSuccessfulFeatureUse("ai_food_scan");
  };
  /** A single scan unlocked through the paywall at button-click time; consumed
   *  by the next chooseWebPhoto so one purchase never charges twice. */
  const scanUnlockedForNextFileRef = useRef(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !pickerOpen || trimmed.length < 2) {
      setOnlineFoods([]);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      searchOnlineFoods(trimmed, { signal: controller.signal }).then(
        (outcome) => { if (active) setOnlineFoods(outcome.foods); },
        () => {},
      );
    }, 320);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, pickerOpen, query]);

  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const libraryFileInput = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!refineOpen) return;
    const frame = requestAnimationFrame(() => {
      const scroller = scrollArea.current;
      scroller?.scrollTo({ top: scroller.scrollHeight, behavior: reducedMotion ? "instant" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [refineOpen, reducedMotion]);

  useLayoutEffect(() => {
    if (document.activeElement?.id === "estimator-food-search") {
      document.dispatchEvent(new Event("mike:reveal-focused"));
    }
  }, [query]);

  const nativePlugin = nativeFoodVisionPlugin();

  useEffect(() => {
    if (!open) return;
    // Start fresh on the camera/capture stage each time the sheet opens.
    setSelectedFood(null);
    setQuery("");
    setAnchorId("cupped-hand");
    setPrepId("fresh");
    setFineTunePercent(0);
    setManualGrams(null);
    setPhotoUrl(null);
    setAnalyzing(false);
    setPermissionDenied(false);
    setStatusNotice(null);
    setVisionResult(null);
    setVisionMatches([]);
    setPickerOpen(false);
    setRefineOpen(false);
    const node = dialog.current;
    if (node && typeof node.showModal === "function" && !node.open) node.showModal();
    title.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (node && typeof node.close === "function" && node.open) node.close();
    };
  }, [open]);

  useEffect(() => () => {
    if (photoUrl?.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(photoUrl);
    }
  }, [photoUrl]);

  const quickFoods = useMemo(
    () => QUICK_ESTIMATE_FOOD_IDS
      .map((id) => foods.find((food) => food.id === id))
      .filter((food): food is Food => food !== undefined && matchesPreferences(food, diet, exclusions)),
    [foods, diet, exclusions],
  );

  const mergedFoods = useMemo(() => mergeSearchFoods(foods, onlineFoods), [foods, onlineFoods]);

  const results = useMemo(
    () => filterFoods(mergedFoods, query, "all").slice(0, RESULT_LIMIT),
    [mergedFoods, query],
  );

  const activeVisionMatch = useMemo(
    () => visionMatches.find((m) => m.food.id === selectedFood?.id) ?? null,
    [visionMatches, selectedFood],
  );

  const visionContext: VisionEstimateContext | undefined = useMemo(() => {
    if (!visionResult) return undefined;
    return {
      model: visionResult.model,
      subjectAreaRatio: visionResult.subjectAreaRatio,
      segmentationMethod: visionResult.segmentationMethod,
      matchedLabel: activeVisionMatch?.label,
      confidence: activeVisionMatch?.confidence,
    };
  }, [visionResult, activeVisionMatch]);

  const estimate = useMemo(
    () => (selectedFood
      ? estimateFoodGrams({ food: selectedFood, anchorId, prepId, fineTunePercent, visionContext })
      : null),
    [selectedFood, anchorId, prepId, fineTunePercent, visionContext],
  );

  const effectiveGrams = manualGrams ?? estimate?.grams ?? 0;

  const nutrients = useMemo(
    () => (selectedFood && estimate ? estimateNutrientsForFood(selectedFood, effectiveGrams) : null),
    [selectedFood, estimate, effectiveGrams],
  );

  if (!open) return null;

  useLayoutEffect(() => {
    if (!open || !pickerOpen) return;
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
    requestAnimationFrame(() => {
      if (scrollArea.current) scrollArea.current.scrollTop = 0;
    });
  }, [open, pickerOpen]);

  const chooseFood = (food: Food) => {
    if (!food.custom && !getCatalogFood(food.id)) {
      rememberBarcodeFood(food);
    }
    setSelectedFood(food);
    setManualGrams(null);
    setStatusNotice(null);
    setPickerOpen(false);
    setQuery("");
    requestAnimationFrame(() => {
      if (scrollArea.current) scrollArea.current.scrollTop = 0;
    });
  };

  const nudgeGrams = (delta: number) => {
    setManualGrams((current) => {
      const base = current ?? estimate?.grams ?? 0;
      return Math.max(5, Math.min(2500, base + delta));
    });
  };

  /** Gemini reads the whole plate when Mike's cloud is set up. Returns false
   *  (so the on-device scan runs instead) when it can't help. */
  const tryGeminiScan = async (source: string | Blob): Promise<boolean> => {
    if (!onLogMany || !cloudVisionAvailable()) return false;
    try {
      const image = await downscalePhoto(source);
      const items = await analyzePhotoWithGemini(image, mealLabel.toLowerCase());
      const lines = matchPhotoItems(items, [...foods]);
      if (!lines.some((line) => line.food)) return false;
      trackEvent("food_photo_captured", { source: "gemini", matched_count: lines.filter((line) => line.food).length });
      setPhotoLines(lines);
      return true;
    } catch {
      return false;
    }
  };

  const applyVisionOutcome = (analyzed: NativeFoodVisionAnalyzedResult) => {
    setVisionResult(analyzed);
    setPermissionDenied(false);
    setStatusNotice(null);
    if (analyzed.previewDataUrl) {
      setPhotoUrl(analyzed.previewDataUrl);
    }
    setAnchorId(analyzed.suggestedAnchorId);
    setFineTunePercent(analyzed.suggestedFineTunePercent);

    const matched = matchAppleVisionLabelsToFoods(analyzed.labels, foods, 4, analyzed.visualCues);
    setVisionMatches(matched);
    trackEvent("food_photo_captured", {
      source: analyzed.source,
      segmentation_method: analyzed.segmentationMethod,
      has_cutout: Boolean(analyzed.subjectCutoutDataUrl),
      matched_count: matched.length,
    });
    if (matched.length > 0) {
      setSelectedFood(matched[0].food);
      setPickerOpen(false);
    } else {
      setSelectedFood(null);
      setPickerOpen(true);
      setStatusNotice(
        "Couldn’t recognize a food in this photo — pick the food below to estimate its grams and macros.",
      );
    }
  };

  /** Web / desktop entry: gate the AI scan before any file picker opens. */
  const openWebPhotoPicker = async (source: "camera" | "library") => {
    const gate = await checkScanAccess();
    if (!gate.allowed) {
      if (gate.webMessage) setStatusNotice(gate.webMessage);
      return;
    }
    if (gate.reason === "unlocked") scanUnlockedForNextFileRef.current = true;
    if (source === "camera") {
      fileInput.current?.click();
    } else {
      libraryFileInput.current?.click();
    }
  };

  const captureWithNativeVision = async (source: "camera" | "library") => {
    if (!nativePlugin) {
      await openWebPhotoPicker(source);
      return;
    }

    setAnalyzing(true);
    setPermissionDenied(false);
    setStatusNotice(null);
    try {
      const gate = await checkScanAccess();
      if (!gate.allowed) {
        if (gate.webMessage) setStatusNotice(gate.webMessage);
        return;
      }
      if (gate.reason === "unlocked") scanUnlockedForNextFileRef.current = true;
      const outcome = await nativePlugin.captureAndEstimate({ source });
      if (outcome.status === "analyzed") {
        if (outcome.previewDataUrl && await tryGeminiScan(outcome.previewDataUrl)) {
          setPhotoUrl(outcome.previewDataUrl);
          recordScanSuccess();
          return;
        }
        applyVisionOutcome(outcome);
        recordScanSuccess();
      } else if (outcome.status === "permission_denied") {
        setPermissionDenied(true);
        setStatusNotice(
          outcome.message
          ?? "Camera access is off for Mike. Enable Camera in iOS Settings or choose a photo from Photos.",
        );
      } else if (outcome.status === "camera_unavailable") {
        setStatusNotice(
          outcome.message
          ?? "Live camera isn’t available on this simulator. Tap Choose from Photos to test Apple Vision here, or use your iPhone in TestFlight.",
        );
      } else if (outcome.status === "error") {
        setStatusNotice(outcome.message ?? "Could not read that photo. Try another photo or pick a food below.");
      }
    } catch {
      setStatusNotice("Could not open the camera right now. Try Choose from Photos or pick a food below.");
    } finally {
      setAnalyzing(false);
    }
  };

  const chooseWebPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    // A test (or a bypassed button) can fire `change` directly on the file
    // input: gate here too. A scan just unlocked at button-click time is
    // consumed once so the user is never asked to pay twice for one scan.
    if (!scanUnlockedForNextFileRef.current) {
      const gate = await checkScanAccess();
      if (!gate.allowed) {
        setStatusNotice(gate.webMessage ?? null);
        event.target.value = "";
        return;
      }
    } else {
      scanUnlockedForNextFileRef.current = false;
    }
    setStatusNotice(null);
    setPermissionDenied(false);
    const preview = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
    if (preview) setPhotoUrl(preview);

    if (onLogMany && cloudVisionAvailable()) {
      setAnalyzing(true);
      void tryGeminiScan(file).then((scanned) => {
        setAnalyzing(false);
        if (scanned) recordScanSuccess();
        else runOnDeviceScan(file);
      });
      return;
    }
    runOnDeviceScan(file);
  };

  const runOnDeviceScan = (file: File) => {
    if (nativePlugin && typeof FileReader !== "undefined") {
      setAnalyzing(true);
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          if (dataUrl) {
            const outcome = await nativePlugin.analyzeImage({ base64: dataUrl });
            if (outcome.status === "analyzed") {
              applyVisionOutcome(outcome);
              recordScanSuccess();
            }
          }
        } finally {
          setAnalyzing(false);
        }
      };
      reader.onerror = () => setAnalyzing(false);
      reader.readAsDataURL(file);
    } else if (!selectedFood) {
      setPickerOpen(true);
    }
  };

  const openSettings = () => {
    void nativePlugin?.openAppSettings().catch(() => undefined);
  };

  const logDirectly = () => {
    if (!selectedFood || !estimate) return;
    if (onDirectLog) {
      onDirectLog(selectedFood, effectiveGrams);
    } else {
      onApplyEstimate(selectedFood, effectiveGrams);
    }
  };

  const adjustInPortion = () => {
    if (!selectedFood || !estimate) return;
    onApplyEstimate(selectedFood, effectiveGrams);
  };

  const showResultView = Boolean(selectedFood && estimate && nutrients);
  const searchingManual = pickerOpen && query.trim().length > 0;
  const kcalDisplay = nutrients?.energy != null ? `${Math.round(nutrients.energy)}` : "—";

  return createPortal(
    <dialog
      ref={dialog}
      className="estimator-sheet calai-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="estimator-title"
      data-testid="food-photo-estimator"
      data-searching={searchingManual ? "true" : undefined}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <div className="estimator-content">
        <header className="estimator-header">
          <div className="estimator-header-copy">
            <h2 id="estimator-title" className="estimator-title" ref={title} tabIndex={-1}>
              {showResultView ? "Meal estimate" : "Snap your meal"}
            </h2>
            <p className="estimator-meal">Logging to {mealLabel}</p>
          </div>
          <button
            type="button"
            className="mike-close-btn estimator-close"
            aria-label="Close"
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </header>
        <div ref={scrollArea} className="estimator-scroll">

        <input
          ref={fileInput}
          className="estimator-file-input"
          type="file"
          accept="image/*"
          {...(desktop ? {} : { capture: "environment" })}
          data-testid="estimator-photo-input"
          onChange={chooseWebPhoto}
          style={{ display: "none" }}
        />
        <input
          ref={libraryFileInput}
          className="estimator-file-input"
          type="file"
          accept="image/*"
          data-testid="estimator-library-input"
          onChange={chooseWebPhoto}
          style={{ display: "none" }}
        />

        {photoLines ? (
          <PhotoMealReview
            lines={photoLines}
            mealLabel={mealLabel}
            photoUrl={photoUrl}
            onChange={setPhotoLines}
            onLog={(lines) => {
              onLogMany?.(lines.flatMap((line) => (line.food ? [{ food: line.food, grams: line.grams }] : [])));
            }}
            onPickManually={() => {
              setPhotoLines(null);
              setPickerOpen(true);
            }}
          />
        ) : null}

        {/* STAGE 1: Clean Cal AI camera-first capture stage (collapses while manual picker is open so results have generous room at AXL) */}
        {!photoUrl && !showResultView && !pickerOpen ? (
          <section className="calai-stage" aria-label={desktop ? "Choose a food photo" : "Meal camera"}>
            <div className="calai-viewfinder" aria-hidden="true">
              <span className="calai-corner calai-corner-tl" />
              <span className="calai-corner calai-corner-tr" />
              <span className="calai-corner calai-corner-bl" />
              <span className="calai-corner calai-corner-br" />
              <div className="calai-viewfinder-icon">
                <Icon name="camera" size={24} />
              </div>
              <p className="calai-viewfinder-title">
                {analyzing ? "Reading your plate…" : desktop ? "Choose a clear food photo" : "Point at your plate or snack"}
              </p>
              <p className="calai-viewfinder-sub">
                {desktop ? "Choose a photo from your files. Review the food match and portion before adding it." : "Identifies your food and estimates grams, calories and macros on your iPhone."}
              </p>
            </div>

            <div className="calai-capture-actions">
              <button
                type="button"
                className="btn btn-primary btn-full calai-camera-btn"
                style={{ minHeight: 48 }}
                data-testid="estimator-photo-trigger"
                disabled={analyzing}
                onClick={() => desktop ? void openWebPhotoPicker("camera") : void captureWithNativeVision("camera")}
              >
                <Icon name="camera" size={20} />
                {analyzing ? "Analyzing…" : desktop ? "Choose food photo" : "Take photo"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-full calai-library-btn"
                style={{ minHeight: 44 }}
                data-testid="estimator-library-trigger"
                disabled={analyzing}
                onClick={() => void captureWithNativeVision("library")}
              >
                Choose from Photos
              </button>
            </div>
          </section>
        ) : null}

        {/* PHOTO PREVIEW HERO WITH ON-DEVICE PARTICLE DISPERSION REVEAL */}
        {photoUrl ? (
          <FoodParticleReveal
            photoUrl={photoUrl}
            cutoutUrl={visionResult?.subjectCutoutDataUrl ?? null}
            backdropColor={visionResult?.backdropColor ?? null}
            subjectBounds={visionResult?.subjectBounds ?? null}
            analyzing={analyzing}
            matchedName={selectedFood?.name ?? null}
            onRetake={() => void captureWithNativeVision("camera")}
          />
        ) : null}

        {/* PERMISSION OR STATUS NOTICE */}
        {permissionDenied ? (
          <div className="estimator-notice estimator-notice-warn" data-testid="estimator-permission-notice" role="alert">
            <p>{statusNotice}</p>
            {nativePlugin ? (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 44 }}
                data-testid="estimator-open-settings"
                onClick={openSettings}
              >
                Open iOS Settings
              </button>
            ) : null}
          </div>
        ) : statusNotice ? (
          <p className="estimator-notice" data-testid="estimator-status-notice" role="status">
            {statusNotice}
          </p>
        ) : null}

        {/* STAGE 2: Instant Cal AI Result Card */}
        {showResultView && estimate && nutrients && selectedFood ? (
          <section className="calai-result-card mike-enter" data-testid="estimator-summary" aria-live="polite">
            <div className="calai-food-head">
              <div className="calai-food-title-group">
                <h3 className="calai-food-name">{selectedFood.name}</h3>
                {activeVisionMatch ? (
                  <span className="calai-confidence-pill">
                    Possible match
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="text-link calai-change-link"
                style={{ minHeight: 44 }}
                onClick={() => setPickerOpen((prev) => !prev)}
              >
                {pickerOpen ? "Done" : "Change"}
              </button>
            </div>

            {visionMatches.length > 1 ? (
              <div className="calai-alt-matches" aria-label="Other Apple Vision matches">
                {visionMatches.map((match) => (
                  <button
                    type="button"
                    key={match.food.id}
                    className={`chip calai-alt-chip${selectedFood.id === match.food.id ? " chip-selected" : ""}`}
                    style={{ minHeight: 44 }}
                    data-testid={`estimator-vision-match-${match.food.id}`}
                    aria-current={selectedFood.id === match.food.id ? "true" : undefined}
                    onClick={() => chooseFood(match.food)}
                  >
                    {match.food.name}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Cal AI Hero: Big Kcal + Inline Gram Stepper */}
            <div className="calai-hero-stats">
              <div className="calai-kcal-block">
                <strong className="calai-kcal-value">{kcalDisplay}</strong>
                <span className="calai-kcal-unit">kcal</span>
              </div>
              <div className="calai-gram-controls">
                <button
                  type="button"
                  className="calai-step-btn"
                  aria-label="Decrease portion by 5 grams"
                  onClick={() => nudgeGrams(-5)}
                >
                  −
                </button>
                <div className="calai-gram-readout">
                  <strong data-testid="estimator-grams">~{effectiveGrams} g</strong>
                  <span data-testid="estimator-range">
                    {manualGrams != null
                      ? `${Math.max(5, Math.round(Number((effectiveGrams * 0.85).toFixed(4))))}–${Math.round(Number((effectiveGrams * 1.15).toFixed(4)))} g`
                      : `${estimate.minGrams}–${estimate.maxGrams} g`}
                  </span>
                </div>
                <button
                  type="button"
                  className="calai-step-btn"
                  aria-label="Increase portion by 5 grams"
                  onClick={() => nudgeGrams(5)}
                >
                  +
                </button>
              </div>
            </div>

            {/* Cal AI 3-Column Macro Cards */}
            <div className="calai-macro-grid">
              {MACRO_TILES.map(({ id, label, tone }) => (
                <div className={`calai-macro-tile is-${tone}`} key={id}>
                  <span className="calai-macro-label">
                    <span className={`calai-dot is-${tone}`} aria-hidden="true" />
                    {label}
                  </span>
                  <strong className="calai-macro-value">
                    {formatCompact(nutrients[id], NUTRIENT_MAP[id].unit, 1)}
                  </strong>
                </div>
              ))}
            </div>

            {/* Compact Micronutrient Strip */}
            <div className="calai-micro-grid">
              {MICROS.map((id) => (
                <div className="calai-micro-cell" key={id}>
                  <span className="estimator-metric-label">{NUTRIENT_MAP[id].label}</span>
                  <strong className="estimator-metric-value">
                    {formatCompact(nutrients[id], NUTRIENT_MAP[id].unit, 1)}
                  </strong>
                </div>
              ))}
            </div>

            {/* Optional collapsible size refinement (keeps default UI ultra-clean!) */}
            <button
              type="button"
              className="calai-refine-toggle"
              style={{ minHeight: 44 }}
              aria-expanded={refineOpen}
              onClick={() => setRefineOpen((prev) => !prev)}
            >
              <span>{refineOpen ? "Hide portion details" : "Refine size or preparation"}</span>
              <Icon name={refineOpen ? "chevronUp" : "chevronDown"} size={16} />
            </button>

            {refineOpen ? (
              <div className="calai-refine-panel">
                <div className="estimator-anchors" role="radiogroup" aria-label="Visual portion size">
                  {VISUAL_PORTION_ANCHORS.map((anchor) => (
                    <button
                      type="button"
                      key={anchor.id}
                      role="radio"
                      aria-checked={anchorId === anchor.id}
                      className={`chip estimator-anchor${anchorId === anchor.id ? " chip-selected" : ""}`}
                      style={{ minHeight: 44 }}
                      data-testid={`estimator-anchor-${anchor.id}`}
                      onClick={() => { setAnchorId(anchor.id); setManualGrams(null); }}
                    >
                      {anchor.label}
                    </button>
                  ))}
                </div>
                <div className="estimator-prep" role="radiogroup" aria-label="Preparation and density">
                  {PREP_DENSITY_FACTORS.map((prep) => (
                    <button
                      type="button"
                      key={prep.id}
                      role="radio"
                      aria-checked={prepId === prep.id}
                      className={`chip estimator-prep${prepId === prep.id ? " chip-selected" : ""}`}
                      style={{ minHeight: 44 }}
                      data-testid={`estimator-prep-${prep.id}`}
                      onClick={() => { setPrepId(prep.id); setManualGrams(null); }}
                    >
                      {prep.label}
                    </button>
                  ))}
                </div>
                <div className="estimator-finetune">
                  <label htmlFor="estimator-finetune">Fine-tune portion ({fineTunePercent > 0 ? "+" : ""}{fineTunePercent}%)</label>
                  <input
                    id="estimator-finetune"
                    type="range"
                    min={-40}
                    max={60}
                    step={1}
                    value={fineTunePercent}
                    data-testid="estimator-finetune"
                    onChange={(event) => { setFineTunePercent(Number(event.target.value)); setManualGrams(null); }}
                  />
                </div>
                <p className="estimator-basis">{estimate.basisSummary}</p>
              </div>
            ) : null}

            <p className="estimator-photo-note">
              On-device estimate (±15% range) — adjust grams anytime before or after logging.
            </p>
          </section>
        ) : null}

        {/* MANUAL PICKER (only shown when user asks to change food, picks without photo, or photo wasn't recognized) */}
        {pickerOpen ? (
          <section className="estimator-matcher" aria-label="Select food">
            <div className="estimator-matcher-head">
              <label className="estimator-search-label" htmlFor="estimator-food-search">
                Identify food
              </label>
              {!photoUrl && !showResultView ? (
                <button
                  type="button"
                  className="text-link estimator-camera-back"
                  onClick={() => setPickerOpen(false)}
                >
                  Use camera
                </button>
              ) : null}
            </div>
            <input
              id="estimator-food-search"
              className="field-input estimator-search"
              type="search"
              value={query}
              placeholder="Search foods"
              data-testid="estimator-food-search"
              onChange={(event) => setQuery(event.target.value)}
            />
            {query.trim().length > 0 ? (
              <div className="estimator-results" role="listbox" aria-label="Search results">
                {results.map((food, index) => (
                  <button
                    type="button"
                    key={food.id}
                    role="option"
                    aria-selected={selectedFood?.id === food.id}
                    className={`chip estimator-result${selectedFood?.id === food.id ? " chip-selected" : ""}`}
                    style={{ minHeight: 44 }}
                    data-testid={`estimator-result-${food.id}`}
                    {...(index === 0 ? { "data-mike-focus-result": "" } : {})}
                    onClick={() => chooseFood(food)}
                  >
                    <span className="estimator-result-name">{food.name}</span>
                    {(() => {
                      const labels = matchingExclusionLabels(food, exclusions);
                      if (labels.length === 0) return null;
                      return <span className="food-allergen-pill">Contains {labels.join(", ")}</span>;
                    })()}
                  </button>
                ))}
                {results.length === 0 ? (
                  <p className="estimator-no-results">No match. Try a shorter food name.</p>
                ) : null}
              </div>
            ) : (
              <div className="estimator-quick-chips" aria-label="Common foods">
                {quickFoods.map((food) => (
                  <button
                    type="button"
                    key={food.id}
                    className={`chip estimator-quick-chip${selectedFood?.id === food.id ? " chip-selected" : ""}`}
                    style={{ minHeight: 44 }}
                    data-testid={`estimator-quick-${food.id}`}
                    aria-current={selectedFood?.id === food.id ? "true" : undefined}
                    onClick={() => chooseFood(food)}
                  >
                    {food.name}
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : !showResultView ? (
          <button
            type="button"
            className="text-link calai-manual-link"
            style={{ minHeight: 44 }}
            data-testid="estimator-manual-toggle"
            onClick={() => setPickerOpen(true)}
          >
            Pick a food without a photo
          </button>
        ) : null}
        </div>

        {/* PRIMARY ONE-TAP LOG FOOTER (fixed non-overlapping bottom bar inside flex sheet) */}
        {showResultView && estimate ? (
          <footer className="estimator-actions calai-actions">
            <button
              type="button"
              className="btn btn-primary btn-full estimator-apply"
              style={{ minHeight: 48 }}
              data-testid="estimator-direct-log"
              onClick={logDirectly}
            >
              Log to {mealLabel} (~{effectiveGrams} g)
            </button>
            <button
              type="button"
              className="text-link calai-adjust-link"
              style={{ minHeight: 44 }}
              data-testid="estimator-apply"
              onClick={adjustInPortion}
            >
              Adjust exact portion
            </button>
          </footer>
        ) : null}
      </div>
    </dialog>,
    document.body
  );
}
