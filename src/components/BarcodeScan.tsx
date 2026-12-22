import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { Food } from "../data/foodTypes";
import { setTorch, startBarcodeCapture, torchTrackOf, type CapturedBarcode } from "../lib/barcodeCapture";
import { createTorchToggle } from "../lib/torchToggle";
import { lookupBarcode, rememberBarcodeFood, warmBarcodeLookup } from "../lib/barcodeLookup";
import type { CustomFoodDraft } from "../lib/labelOcr";
import { nativeBarcodePlugin, scanWithNativeCamera } from "../lib/nativeBarcode";
import { scanMark } from "../lib/scanPerf";
import { haptic } from "../lib/haptics";
import type { CustomFood } from "../lib/storage";
import { scaleFood } from "../lib/nutrition";
import { databaseName } from "./FoodSourceLine";
import { FoodTile } from "./v7/FoodTile";
import { formatBarcodeDigits, missBarcode, type BarcodeMiss } from "../lib/barcodeMiss";
import { Icon } from "./ui/Icon";
import { MikeSelect } from "./ui/MikeSelect";
import "../styles/barcode-scan.css";
import { playExitGhost } from "./motion/exitGhost";
import { msg, t, useT } from "../i18n";


type ScanPage = "camera" | "manual" | "no-camera" | "checking" | "match" | "not-found" | "unavailable";

/** How long a native scan's lookup runs with no sheet on screen before "Checking barcode…" appears. */
export const QUIET_CHECK_MS = 350;

const TITLES: Record<ScanPage, string> = {
  camera: msg("Scan a barcode"),
  manual: msg("Type barcode"),
  "no-camera": msg("Use the barcode number"),
  checking: msg("Checking barcode…"),
  match: msg("Scan a barcode"),
  "not-found": msg("Barcode not found"),
  unavailable: msg("Barcode lookup unavailable"),
};


export function BarcodeScan({
  onClose,
  onSelect,
  onCreate,
  onCreateWithDraft,
  customFoods,
  desktop = false,
  onNotFound,
}: {
  onClose: () => void;
  onSelect: (food: Food) => void;
  onCreate: () => void;
  onCreateWithDraft?: (draft: CustomFoodDraft) => void;
  customFoods?: CustomFood[];
  desktop?: boolean;
  /** When given, a barcode no database knows closes the scanner and is handed back here (Search foods shows
   *  it as a toast with Add food and close, Fin 2026-12-17) instead of the full "Barcode not found" page. */
  onNotFound?: (miss: BarcodeMiss) => void;
}) {
  const t = useT();
  const [page, setPage] = useState<ScanPage>("camera");
  const hasNativeCamera = !desktop && Boolean(nativeBarcodePlugin());
  /* A code the native scanner read is looked up with no sheet on screen for the first moments: a known product
   * opens its food page straight from the camera, and "Checking barcode…" only appears when the lookup is slow. */
  const [quietCheck, setQuietCheck] = useState(false);
  const hideForNativeCamera = hasNativeCamera && (page === "camera" || (page === "checking" && quietCheck));
  const [digits, setDigits] = useState("");
  const [shortFormat, setShortFormat] = useState<"ean8" | "upc_e" | "">("");
  const [error, setError] = useState("");
  const [cameraPermissionDenied, setCameraPermissionDenied] = useState(false);
  const [foods, setFoods] = useState<Food[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const barcodeImageInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lookup = useRef<AbortController | null>(null);
  const camera = useRef<AbortController | null>(null);
  /** Set once a food has been handed to onSelect: the scanner never selects twice. */
  const delivered = useRef(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onNotFoundRef = useRef(onNotFound);
  onNotFoundRef.current = onNotFound;
  const closeRef = useRef<(afterClose?: () => void) => void>(() => {});
  /** Key (digits + format) of the lookup now in flight, so a repeated scan callback is ignored. */
  const pending = useRef<string | null>(null);
  /** A newer entry or teardown invalidates every older image decode and lookup continuation. */
  const entryGeneration = useRef(0);
  const nextEntry = useCallback(() => {
    entryGeneration.current += 1;
    lookup.current?.abort();
    pending.current = null;
    return entryGeneration.current;
  }, []);
  const isShortCode = /^[0-9]{8}$/.test(digits.replace(/[\s-]/g, ""));
  const [barcodeImageError, setBarcodeImageError] = useState("");
  /** The web preview's torch track, when this camera has one; the native scanner has its own button. */
  const [torch, setTorchTrack] = useState<MediaStreamTrack | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  /** The web preview shows a picture: camera and cutout fade in together instead of the cutout waiting on black. */
  const [cameraReady, setCameraReady] = useState(false);

  const handleBarcodeImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const generation = nextEntry();
    const current = () => entryGeneration.current === generation;
    setBarcodeImageError("");
    const imageUrl = URL.createObjectURL(file);
    try {
      const { BarcodeFormat, BrowserMultiFormatReader } = await import("@zxing/browser");
      if (!current()) return;
      const result = await new BrowserMultiFormatReader().decodeFromImageUrl(imageUrl);
      if (!current()) return;
      const formats = new Map<number, CapturedBarcode["format"]>([
        [BarcodeFormat.EAN_8, "ean8"], [BarcodeFormat.EAN_13, "ean13"],
        [BarcodeFormat.UPC_A, "upc12"], [BarcodeFormat.UPC_E, "upc_e"],
      ]);
      search({ digits: result.getText(), format: formats.get(result.getBarcodeFormat()) });
    } catch {
      if (current()) setBarcodeImageError(t("We couldn’t read a barcode from that image. Try another image or enter the printed digits."));
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  };

  useEffect(() => {
    scanMark("ui:scanner-mounted");
    // The camera takes a moment to start; open the lookup connections meanwhile.
    warmBarcodeLookup();
    return () => {
      nextEntry();
    };
  }, [nextEntry]);

  // Only open the modal dialog when web UI is actually shown; on native iOS, the
  // native VisionKit scanner presents directly so the web viewfinder never flashes.
  useEffect(() => {
    if (!hideForNativeCamera && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
  }, [hideForNativeCamera]);

  const close = useCallback((afterClose = onClose) => {
    nextEntry();
    camera.current?.abort();
    // The dialog closes here, before React unmounts it, so its exit starts here (motion/exitGhost.ts).
    if (dialog.current?.open) {
      playExitGhost(dialog.current, "sheet");
      dialog.current.close();
    }
    afterClose();
  }, [nextEntry, onClose]);
  closeRef.current = close;

  useEffect(() => {
    scanMark(`ui:page-${page}`);
    if (hideForNativeCamera) return;
    if (page === "manual") input.current?.focus();
    else title.current?.focus({ preventScroll: true });
  }, [page, hideForNativeCamera]);

  /** Save the food on this device and hand it to onSelect exactly once. */
  const openFood = (food: Food): boolean => {
    if (delivered.current) return true;
    if (!desktop && food.dose) {
      // Count-only supplements cannot be safely converted into a 100 g food.
      if (!onCreateWithDraft) return false;
      const dose = food.dose;
      delivered.current = true;
      close(() => onCreateWithDraft({
        name: food.name, brand: food.brand, gtinUpc: food.gtinUpc ?? undefined,
        labelRegion: food.labelRegion, supplement: true, servingGrams: "", submitToDb: true,
        ocrWarnings: [`Open Food Facts ? ${dose.label}. Check the dose and enter its weight before saving.`],
        values: Object.fromEntries(Object.entries(dose.values).map(([k, v]) => [k, String(v)])),
      }));
      return true;
    }
    if (!rememberBarcodeFood(food)) {
      setError(t("This food could not be saved. Try again or enter it from the label."));
      return false;
    }
    delivered.current = true;
    scanMark("ui:open-food");
    close(() => onSelectRef.current(food));
    return true;
  };

  const search = useCallback((code: CapturedBarcode, options?: { fresh?: boolean }) => {
    if (delivered.current) return;
    scanMark("ui:search-called");
    const key = `${code.digits}|${code.format ?? ""}`;
    // The same code reported again while its lookup is running (duplicate
    // camera callback, double submit) must not start a second lookup.
    if (pending.current === key) return;
    const generation = nextEntry();
    const request = new AbortController();
    lookup.current = request;
    pending.current = key;
    const current = () => entryGeneration.current === generation && lookup.current === request && !request.signal.aborted;
    const settle = () => { if (pending.current === key) pending.current = null; };
    setDigits(code.digits);
    setShortFormat(code.format === "ean8" || code.format === "upc_e" ? code.format : "");
    setError("");
    setPage("checking");
    void lookupBarcode(code.digits, code.format, request.signal, { customFoods, fresh: options?.fresh }).then((result) => {
      if (!current()) return;
      scanMark("ui:lookup-resolved");
      settle();
      if (result.status === "match") {
        // One product: go straight to its nutrition facts and portion page.
        if (result.foods.length === 1 && openFood(result.foods[0])) return;
        setFoods(result.foods);
        setPage("match");
        return;
      }
      const handMiss = onNotFoundRef.current;
      if (result.status === "not-found" && handMiss) {
        haptic("warning");
        const miss: BarcodeMiss = { digits: code.digits, ...(code.format === "ean8" || code.format === "upc_e" ? { format: code.format } : {}) };
        closeRef.current(() => handMiss(miss));
        return;
      }
      setError(result.status === "invalid" ? barcodeEntryError(result.reason) : result.message);
      if (result.status === "not-found" || result.status === "invalid") haptic("warning");
      setPage(result.status === "invalid" ? "manual" : result.status);
    }).catch(() => {
      if (!current()) return;
      settle();
      setPage("unavailable");
    });
  }, [customFoods, nextEntry]); // eslint-disable-line react-hooks/exhaustive-deps -- onNotFound and close are read through refs

  const openManualWithBarcode = () => {
    const clean = missBarcode({ digits, ...(shortFormat ? { format: shortFormat } : {}) });
    if (onCreateWithDraft && clean) {
      close(() =>
        onCreateWithDraft({
          name: "",
          gtinUpc: clean,
          submitToDb: true,
          servingGrams: "",
          values: {},
        }),
      );
      return;
    }
    close(onCreate);
  };

  // The quiet window ends on its own: a lookup still running then shows "Checking barcode…".
  useEffect(() => {
    if (!quietCheck) return undefined;
    const timer = window.setTimeout(() => setQuietCheck(false), QUIET_CHECK_MS);
    return () => window.clearTimeout(timer);
  }, [quietCheck]);
  useEffect(() => {
    if (page !== "checking" && quietCheck) setQuietCheck(false);
  }, [page, quietCheck]);

  useEffect(() => {
    if (desktop || page !== "camera") return;
    const native = nativeBarcodePlugin();
    if (!native && !video.current) return;
    const capture = new AbortController();
    camera.current = capture;
    const started = native
      ? scanWithNativeCamera(native, capture.signal).then((result) => {
          if (capture.signal.aborted) return;
          if (result.status === "matched") {
            setQuietCheck(true);
            search(result);
          }
          else if (result.status === "cancelled") close();
          else if (result.status === "manual") setPage("manual");
          else {
            setCameraPermissionDenied(result.status === "unavailable" && result.reason === "permission_denied");
            setPage("no-camera");
          }
        })
      : startBarcodeCapture(video.current!, search, capture.signal);
    void started.catch(() => { if (!capture.signal.aborted) { setCameraPermissionDenied(false); setPage("no-camera"); } });
    return () => {
      capture.abort();
      if (camera.current === capture) camera.current = null;
    };
  }, [desktop, page, search, close]);

  // Web preview only: once the stream plays, offer the torch if this camera has one. Leaving the camera page
  // stops the stream (and with it the torch), so the button state resets with it.
  useEffect(() => {
    if (desktop || page !== "camera" || hasNativeCamera) return undefined;
    const el = video.current;
    if (!el) return undefined;
    // A WebView can fire "playing" again after a torch switch: keep the same track (and its state) when it does.
    const check = () => setTorchTrack((current) => {
      const next = torchTrackOf(el);
      return current && next === current ? current : next;
    });
    const ready = () => setCameraReady(true);
    el.addEventListener("playing", ready);
    el.addEventListener("playing", check);
    check();
    return () => {
      el.removeEventListener("playing", check);
      el.removeEventListener("playing", ready);
      setCameraReady(false);
      setTorchTrack(null);
    };
  }, [desktop, page, hasNativeCamera]);

  // One switch per track: taps never overlap a running switch, the newest tap wins, a refusal puts the button back.
  const torchSwitch = useMemo(
    () => (torch ? createTorchToggle((on) => setTorch(torch, on, video.current), setTorchOn) : null),
    [torch],
  );
  useEffect(() => () => torchSwitch?.reset(), [torchSwitch]);

  const toggleTorch = () => {
    if (!torchSwitch) return;
    haptic("selection");
    torchSwitch.toggle();
  };

  const show = (next: ScanPage) => {
    nextEntry();
    camera.current?.abort();
    setError("");
    setPage(next);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!digits.replace(/\D/g, "")) {
      nextEntry();
      haptic("warning");
      setError(barcodeEntryError("empty"));
      return;
    }
    search({ digits, format: isShortCode && shortFormat ? shortFormat : undefined });
  };

  const select = (food: Food) => { openFood(food); };

  if (hideForNativeCamera) return null;

  return (
    <dialog
      ref={dialog}
      data-camera={page === "camera" && !desktop ? "precision" : undefined}
      aria-labelledby="barcode-title"
      className={`barcode-dialog${page === "match" ? " barcode-dialog-matches" : ""}`}
      onCancel={(event) => { event.preventDefault(); close(); }}
    >
      <div className="barcode-flow">
        {/* The refreshed sheet header (Custom food, Log food): round close at the left, a small centred title. */}
        <div className="barcode-head">
          <button
            type="button"
            className="mike-close-btn"
            aria-label={t("Close")}
            onClick={() => close()}
          >
            <Icon name="close" size={20} />
          </button>
          <h1 id="barcode-title" className="barcode-title" ref={title} tabIndex={-1}>{t(TITLES[page])}</h1>
          <span className="barcode-head-spacer" aria-hidden="true" />
        </div>
        {page === "camera" ? (
          <>
            <p className="fm-body barcode-lede">{desktop ? t("Choose an image containing a barcode, or enter the printed digits.") : t("Fit the barcode inside the frame.")}</p>
            {desktop ? null : <div className="barcode-preview" data-ready={cameraReady ? "true" : undefined}>
              <video ref={video} muted playsInline aria-hidden="true" />
              <div className="barcode-cutout" data-testid="barcode-cutout" aria-hidden="true" />
            </div>}
            {desktop ? <>
              <input ref={barcodeImageInput} type="file" accept="image/*" className="sr-only" data-testid="barcode-image-input" onChange={handleBarcodeImage} />
              <button type="button" className="mike-button mike-button-full mike-button-quiet barcode-secondary" onClick={() => barcodeImageInput.current?.click()}>{t("Choose barcode image")}</button>
              {barcodeImageError ? <p role="alert" className="fm-error">{barcodeImageError}</p> : null}
            </> : null}
            <div className="barcode-camera-actions">
              {torch ? (
                <button
                  type="button"
                  className="barcode-tool"
                  data-testid="barcode-torch"
                  aria-pressed={torchOn}
                  aria-label={torchOn ? t("Turn flashlight off") : t("Turn flashlight on")}
                  onClick={toggleTorch}
                >
                  <Icon name="flashlight" size={20} />
                  <span>{torchOn ? t("Flashlight on") : t("Flashlight")}</span>
                </button>
              ) : null}
              <button type="button" className="barcode-tool" data-testid="barcode-type" onClick={() => { haptic("selection"); show("manual"); }}>
                <Icon name="keypad" size={20} />
                <span>{t("Type barcode")}</span>
              </button>
            </div>
          </>
        ) : page === "manual" ? (
          <form className="barcode-form" onSubmit={submit}>
            <p className="fm-body barcode-lede">{t("Type the numbers printed under the barcode.")}</p>
            <label className="barcode-field">
              {t("Barcode number")}
              <input
                ref={input}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={digits}
                maxLength={30}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "barcode-error" : undefined}
                onChange={(event) => { nextEntry(); setDigits(event.target.value); setError(""); }}
              />
            </label>
            {isShortCode ? (
              <div className="barcode-field">
                <label className="field-label" htmlFor="barcode-short-format">
                  {t("8-digit barcode type")}
                </label>
                <MikeSelect
                  id="barcode-short-format"
                  ariaLabel={t("8-digit barcode type")}
                  value={shortFormat}
                  options={[
                    { value: "", label: t("Choose the type") },
                    { value: "ean8", label: "EAN-8" },
                    { value: "upc_e", label: "UPC-E" },
                  ]}
                  onChange={(value) => {
                    nextEntry();
                    setShortFormat(value === "ean8" || value === "upc_e" ? value : "");
                    setError("");
                  }}
                />
              </div>
            ) : null}
            {error ? <p id="barcode-error" className="fm-error" role="alert">{error}</p> : null}
            <button type="submit" className="mike-button mike-button-full barcode-primary" onClick={() => haptic("selection")}>{t("Find food")}</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet barcode-secondary" onClick={() => show("camera")}>{t("Scan barcode")}</button>
          </form>
        ) : page === "checking" ? (
          <div className="barcode-status mike-lookup" role="status">
            <span className="barcode-status-tile" aria-hidden="true"><span className="mike-loading-indicator" /></span>
            <span className="barcode-status-copy">
              <span className="barcode-digits">{formatBarcodeDigits(digits)}</span>
              <span className="barcode-status-sub">{t("Looking up product…")}</span>
            </span>
          </div>
        ) : page === "match" ? (
          <section className="v7 barcode-matches" data-testid="barcode-matches" aria-label={t("{count} matches for {digits}", { count: foods.length, digits })}>
            <span className="barcode-matches-grab" aria-hidden="true" />
            <div className="barcode-matches-head">
              <h2>{t("{count} matches", { count: foods.length })}</h2>
              <span className="barcode-matches-code">{formatBarcodeDigits(digits)}</span>
            </div>
            <div className="v7-card barcode-matches-list">
              {foods.map((food) => {
                const grams = food.servings?.[0]?.grams ?? 100;
                const nutrients: Partial<Record<string, number | null>> = food.per100g ? scaleFood(food, grams) : {};
                const gramsText = (value: number | null | undefined) => (value == null ? "—" : `${Math.round(value * 10) / 10} g`);
                return (
                  <button type="button" className="barcode-match-row" key={food.id} data-testid="barcode-match-row" onClick={() => select(food)}>
                    <FoodTile name={food.name} id={food.id} size={40} radius={12} />
                    <span className="barcode-match-main">
                      <span className="barcode-match-name">{food.name}</span>
                      <span className="barcode-match-macros">
                        <span><i className="is-protein" aria-hidden="true" />{gramsText(nutrients.protein)}</span>
                        <span><i className="is-carbs" aria-hidden="true" />{gramsText(nutrients.carbohydrates)}</span>
                        <span><i className="is-fat" aria-hidden="true" />{gramsText(nutrients.totalFat)}</span>
                        <span className="barcode-match-grams">· {Math.round(grams * 10) / 10} g</span>
                      </span>
                    </span>
                    <span className="barcode-match-end">
                      <strong>{nutrients.energy == null ? "—" : Math.round(nutrients.energy)} kcal</strong>
                      <small>{databaseName(food).label}</small>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>
                );
              })}
            </div>
            {error ? <p className="fm-error" role="alert">{error}</p> : null}
            <button type="button" className="barcode-matches-none" data-testid="barcode-none-of-these" onClick={openManualWithBarcode}>{t("None of these · add custom food")}</button>
          </section>
        ) : page === "no-camera" ? (
          <div className="mike-barcode-not-found" data-state="no-camera">
            <div className="barcode-status">
              <span className="barcode-status-tile" aria-hidden="true"><Icon name="camera" size={24} /></span>
              <span className="barcode-status-copy">
                <span className="barcode-status-head">{cameraPermissionDenied ? t("Camera is off") : t("No camera here")}</span>
                <span className="barcode-status-sub">{t("The barcode number works just as well")}</span>
              </span>
            </div>
            <p className="fm-body barcode-lede">{cameraPermissionDenied ? t("Camera permission is off. Allow camera access in Settings to scan, or enter the digits under the barcode.") : t("Camera access is unavailable here. Enter the digits under the barcode to look up the food.")}</p>
            <button type="button" className="mike-button mike-button-full barcode-primary" onClick={() => show("manual")}>{t("Type barcode")}</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet barcode-secondary" onClick={() => close()}>{t("Search foods")}</button>
          </div>
        ) : page === "not-found" || page === "unavailable" ? (
          <div className="mike-barcode-not-found" data-testid="barcode-not-found" data-state={page}>
            <div className="barcode-status">
              <span className="barcode-status-tile" aria-hidden="true"><Icon name="barcode" size={24} /></span>
              <span className="barcode-status-copy">
                {digits ? <span className="barcode-code" data-testid="barcode-not-found-digits">{formatBarcodeDigits(digits)}</span> : null}
                <span className="barcode-status-sub">{t("Barcode number")}</span>
              </span>
            </div>
            <p className="fm-body barcode-lede">
              {page === "unavailable"
                ? t("We couldn’t reach the food databases. Try again, or add this food yourself.")
                : t("This product isn’t in the food databases yet. Add it once and it comes up every time you scan it.")}
            </p>
            {page === "unavailable" ? (
              <button
                type="button"
                className="mike-button mike-button-full barcode-primary"
                data-testid="barcode-retry"
                onClick={() => { haptic("selection"); search({ digits, format: isShortCode && shortFormat ? shortFormat : undefined }, { fresh: true }); }}
              >
                {t("Try again")}
              </button>
            ) : null}
            <button
              type="button"
              className={`mike-button mike-button-full${page === "unavailable" ? " mike-button-quiet barcode-secondary" : " barcode-primary"}`}
              data-testid="barcode-add-custom-food"
              onClick={() => { haptic("selection"); openManualWithBarcode(); }}
            >
              {t("Add custom food")}
            </button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet barcode-secondary" data-testid="barcode-scan-again" onClick={() => { haptic("selection"); show("camera"); }}>
              {t("Scan again")}
            </button>
            <button type="button" className="barcode-text-action" data-testid="barcode-search-by-name" onClick={() => close()}>
              {t("Search by name")}
            </button>
          </div>
        ) : (
          <>
            <p className="fm-body">{t("Try again later, search by name, or use the nutrition label to create a food.")}</p>
          </>
        )}
      </div>
    </dialog>
  );
}

/** What a person reads when a typed barcode can't be looked up: plain words, never the validator's own text. */
export function barcodeEntryError(reason: string): string {
  if (reason === "empty") return t("Type the barcode number first.");
  if (reason === "non_digit_characters") return t("Use numbers only.");
  if (reason === "check_digit_invalid" || reason === "upc_e_check_digit_invalid") {
    return t("That number doesn’t look right. Check the digits and try again.");
  }
  return t("Barcodes have 8, 12, 13 or 14 digits. Check the number and try again.");
}
