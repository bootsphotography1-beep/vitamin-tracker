import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { Food } from "../data/foodTypes";
import { startBarcodeCapture, type CapturedBarcode } from "../lib/barcodeCapture";
import { lookupBarcode, rememberBarcodeFood } from "../lib/barcodeLookup";
import { analyzeNutritionLabelPhoto, cloudLabelOcrAvailable, type CustomFoodDraft } from "../lib/labelOcr";
import { AI_CONSENT_DECLINED, getAiConsent } from "../lib/aiConsent";
import { nativeBarcodePlugin, scanWithNativeCamera } from "../lib/nativeBarcode";
import type { CustomFood } from "../lib/storage";
import { sourceLineFor } from "../data/catalogAccess";
import { canonicalizeProductBarcode } from "../../backend/food-data/gtin";
import { Icon } from "./ui/Icon";
import { MikeSelect } from "./ui/MikeSelect";
import "../styles/barcode-scan.css";

const LABEL_AI_OFF =
  "Cloud AI is off, so Mike can’t read the label. Enter the numbers below, or turn on Cloud AI in More › Privacy.";

type ScanPage = "camera" | "manual" | "no-camera" | "checking" | "match" | "not-found" | "unavailable";

const TITLES: Record<ScanPage, string> = {
  camera: "Scan a barcode",
  manual: "Enter barcode",
  "no-camera": "Use the barcode number",
  checking: "Checking barcode…",
  match: "Confirm the food",
  "not-found": "We don’t have this barcode yet",
  unavailable: "Barcode lookup unavailable",
};

export function BarcodeScan({
  onClose,
  onSelect,
  onCreate,
  onCreateWithDraft,
  customFoods,
  ocrAnalyzer = analyzeNutritionLabelPhoto,
  desktop = false,
}: {
  onClose: () => void;
  onSelect: (food: Food) => void;
  onCreate: () => void;
  onCreateWithDraft?: (draft: CustomFoodDraft) => void;
  customFoods?: CustomFood[];
  ocrAnalyzer?: (source: string | Blob, gtinUpc?: string, signal?: AbortSignal) => Promise<CustomFoodDraft>;
  desktop?: boolean;
}) {
  const [page, setPage] = useState<ScanPage>("camera");
  const [digits, setDigits] = useState("");
  const [shortFormat, setShortFormat] = useState<"ean8" | "upc_e" | "">("");
  const [error, setError] = useState("");
  const [cameraPermissionDenied, setCameraPermissionDenied] = useState(false);
  const [foods, setFoods] = useState<Food[]>([]);
  const [ocrReading, setOcrReading] = useState(false);
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const barcodeImageInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lookup = useRef<AbortController | null>(null);
  const camera = useRef<AbortController | null>(null);
  const ocrAbort = useRef<AbortController | null>(null);
  /** Set once a food has been handed to onSelect: the scanner never selects twice. */
  const delivered = useRef(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  /** Key (digits + format) of the lookup now in flight, so a repeated scan callback is ignored. */
  const pending = useRef<string | null>(null);
  const isShortCode = /^[0-9]{8}$/.test(digits.replace(/[\s-]/g, ""));
  const [barcodeImageError, setBarcodeImageError] = useState("");

  const handleBarcodeImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBarcodeImageError("");
    const imageUrl = URL.createObjectURL(file);
    try {
      const { BarcodeFormat, BrowserMultiFormatReader } = await import("@zxing/browser");
      const result = await new BrowserMultiFormatReader().decodeFromImageUrl(imageUrl);
      const formats = new Map<number, CapturedBarcode["format"]>([
        [BarcodeFormat.EAN_8, "ean8"], [BarcodeFormat.EAN_13, "ean13"],
        [BarcodeFormat.UPC_A, "upc12"], [BarcodeFormat.UPC_E, "upc_e"],
      ]);
      search({ digits: result.getText(), format: formats.get(result.getBarcodeFormat()) });
    } catch {
      setBarcodeImageError("We couldn’t read a barcode from that image. Try another image or enter the printed digits.");
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  };

  useEffect(() => {
    dialog.current?.showModal();
    return () => {
      lookup.current?.abort();
      ocrAbort.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (ocrPreviewUrl && ocrPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(ocrPreviewUrl);
      }
    };
  }, [ocrPreviewUrl]);

  const close = useCallback((afterClose = onClose) => {
    pending.current = null;
    camera.current?.abort();
    lookup.current?.abort();
    ocrAbort.current?.abort();
    dialog.current?.close();
    afterClose();
  }, [onClose]);

  useEffect(() => {
    if (page === "manual") input.current?.focus();
    else title.current?.focus({ preventScroll: true });
  }, [page]);

  /** Save the food on this device and hand it to onSelect exactly once. */
  const openFood = (food: Food): boolean => {
    if (delivered.current) return true;
    if (!rememberBarcodeFood(food)) {
      setError("This food could not be saved on this device. Try again or enter it from the label.");
      return false;
    }
    delivered.current = true;
    close(() => onSelectRef.current(food));
    return true;
  };

  const search = useCallback((code: CapturedBarcode) => {
    if (delivered.current) return;
    const key = `${code.digits}|${code.format ?? ""}`;
    // The same code reported again while its lookup is running (duplicate
    // camera callback, double submit) must not start a second lookup.
    if (pending.current === key) return;
    lookup.current?.abort();
    const request = new AbortController();
    lookup.current = request;
    pending.current = key;
    const current = () => lookup.current === request && !request.signal.aborted;
    const settle = () => { if (pending.current === key) pending.current = null; };
    setDigits(code.digits);
    setShortFormat(code.format === "ean8" || code.format === "upc_e" ? code.format : "");
    setError("");
    setOcrError("");
    setOcrReading(false);
    setPage("checking");
    void lookupBarcode(code.digits, code.format, request.signal, { customFoods }).then((result) => {
      if (!current()) return;
      settle();
      if (result.status === "match") {
        // One product: go straight to its nutrition facts and portion page.
        if (result.foods.length === 1 && openFood(result.foods[0])) return;
        setFoods(result.foods);
        setPage("match");
        return;
      }
      setError(result.message);
      setPage(result.status === "invalid" ? "manual" : result.status);
    }).catch(() => {
      if (!current()) return;
      settle();
      setPage("unavailable");
    });
  }, [customFoods]);

  const handleLabelPhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!cloudLabelOcrAvailable() && ocrAnalyzer === analyzeNutritionLabelPhoto) {
      setOcrError(getAiConsent() === "declined"
        ? LABEL_AI_OFF
        : "Nutrition label reading needs a cloud connection. Enter the label manually below.");
      return;
    }
    ocrAbort.current?.abort();
    const controller = new AbortController();
    ocrAbort.current = controller;
    setOcrError("");
    setOcrReading(true);
    try {
      const preview = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
      if (preview) setOcrPreviewUrl(preview);
    } catch {
      setOcrPreviewUrl(null);
    }
    try {
      const barcode = canonicalizeProductBarcode(digits, shortFormat ? { format: shortFormat } : {});
      const canonical = "searchTerm" in barcode ? barcode.searchTerm : digits;
      const draft = await ocrAnalyzer(file, canonical, controller.signal);
      if (controller.signal.aborted) return;
      setOcrReading(false);
      if (onCreateWithDraft) {
        close(() => onCreateWithDraft(draft));
      } else {
        close(onCreate);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setOcrReading(false);
      setOcrError(error instanceof Error && error.message === AI_CONSENT_DECLINED
        ? LABEL_AI_OFF
        : "Couldn’t read that label photo. Retake in bright light or enter the numbers manually.");
    }
  };

  const openManualWithBarcode = () => {
    const barcode = canonicalizeProductBarcode(digits, shortFormat ? { format: shortFormat } : {});
    const clean = "searchTerm" in barcode ? barcode.searchTerm : digits.replace(/\D/g, "");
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

  useEffect(() => {
    if (desktop || page !== "camera" || !video.current) return;
    const capture = new AbortController();
    camera.current = capture;
    const native = nativeBarcodePlugin();
    const started = native
      ? scanWithNativeCamera(native, capture.signal).then((result) => {
          if (capture.signal.aborted) return;
          if (result.status === "matched") search(result);
          else if (result.status === "cancelled") close();
          else {
            setCameraPermissionDenied(result.status === "unavailable" && result.reason === "permission_denied");
            setPage("no-camera");
          }
        })
      : startBarcodeCapture(video.current, search, capture.signal);
    void started.catch(() => { if (!capture.signal.aborted) { setCameraPermissionDenied(false); setPage("no-camera"); } });
    return () => {
      capture.abort();
      if (camera.current === capture) camera.current = null;
    };
  }, [page, search, close]);

  const show = (next: ScanPage) => {
    camera.current?.abort();
    lookup.current?.abort();
    pending.current = null;
    setError("");
    setPage(next);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    search({ digits, format: isShortCode && shortFormat ? shortFormat : undefined });
  };

  const select = (food: Food) => { openFood(food); };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="barcode-title"
      className="barcode-dialog"
      onCancel={(event) => { event.preventDefault(); close(); }}
    >
      <div className="barcode-flow">
        <div className="barcode-head">
          <h1 id="barcode-title" className="fm-title" ref={title} tabIndex={-1}>{TITLES[page]}</h1>
          <button
            type="button"
            className="mike-close-btn"
            aria-label="Close"
            onClick={() => close()}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {page === "camera" ? (
          <>
            <p className="fm-body">{desktop ? "Choose an image containing a barcode, or enter the printed digits." : "Line up the barcode in the clear square."}</p>
            {desktop ? null : <div className="barcode-preview">
              <video ref={video} muted playsInline aria-hidden="true" />
              <div className="barcode-cutout" data-testid="barcode-cutout" aria-hidden="true" />
            </div>}
            {desktop ? <>
              <input ref={barcodeImageInput} type="file" accept="image/*" className="sr-only" data-testid="barcode-image-input" onChange={handleBarcodeImage} />
              <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => barcodeImageInput.current?.click()}>Choose barcode image</button>
              {barcodeImageError ? <p role="alert" className="fm-error">{barcodeImageError}</p> : null}
            </> : null}
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => show("manual")}>Enter barcode manually</button>
          </>
        ) : page === "manual" ? (
          <form className="barcode-form" onSubmit={submit}>
            <p className="fm-body">Type the digits printed under the barcode.</p>
            <label className="barcode-field">
              Barcode number
              <input
                ref={input}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={digits}
                maxLength={30}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "barcode-error" : undefined}
                onChange={(event) => { setDigits(event.target.value); setError(""); }}
              />
            </label>
            {isShortCode ? (
              <div className="barcode-field">
                <label className="field-label" htmlFor="barcode-short-format">
                  8-digit barcode type
                </label>
                <MikeSelect
                  id="barcode-short-format"
                  ariaLabel="8-digit barcode type"
                  value={shortFormat}
                  options={[
                    { value: "", label: "Choose the type" },
                    { value: "ean8", label: "EAN-8" },
                    { value: "upc_e", label: "UPC-E" },
                  ]}
                  onChange={(value) => {
                    setShortFormat(value === "ean8" || value === "upc_e" ? value : "");
                    setError("");
                  }}
                />
              </div>
            ) : null}
            {error ? <p id="barcode-error" className="fm-error" role="alert">{error}</p> : null}
            <button type="submit" className="mike-button mike-button-full">Find food</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => show("camera")}>Scan barcode</button>
          </form>
        ) : page === "checking" ? (
          <>
            <p className="barcode-digits">{digits}</p>
            <div className="barcode-card mike-lookup" role="status">
              <span className="mike-loading-indicator" aria-hidden="true" />
              Looking up product…
            </div>
          </>
        ) : page === "match" ? (
          <>
            <p className="barcode-digits">{digits}</p>
            <p className="fm-body">Check the name and package before choosing a portion.</p>
            {foods.map((food) => {
              const sourceLine = sourceLineFor(food);
              const showBrandSeparately = Boolean(
                food.brand && !sourceLine.toLowerCase().includes(food.brand.toLowerCase()),
              );
              return (
                <div className="barcode-card" key={food.id}>
                  <h2>{food.name}</h2>
                  {showBrandSeparately ? <p>{food.brand}</p> : null}
                  <p>{sourceLine}</p>
                  <button type="button" className="mike-button mike-button-full" onClick={() => select(food)}>
                    Choose portion{foods.length > 1 ? ` · ${food.brand || food.name}` : ""}
                  </button>
                </div>
              );
            })}
            {error ? <p className="fm-error" role="alert">{error}</p> : null}
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => { setDigits(""); show("camera"); }}>Scan another barcode</button>
          </>
        ) : page === "no-camera" ? (
          <>
            <p className="fm-body">{cameraPermissionDenied ? "Camera permission is off. Allow camera access in Settings to scan, or enter the digits under the barcode." : "Camera access is unavailable here. Enter the digits under the barcode to look up the food."}</p>
            <button type="button" className="mike-button mike-button-full" onClick={() => show("manual")}>Enter barcode manually</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => close()}>Search foods</button>
          </>
        ) : page === "not-found" || page === "unavailable" ? (
          <div className="mike-barcode-not-found" data-testid="barcode-not-found">
            {digits ? <p className="barcode-digits mike-barcode-pill">{digits}</p> : null}
            {ocrReading ? (
              <div className="mike-label-reading" role="status" data-testid="barcode-ocr-reading">
                <div className="mike-scan-line-wrap">
                  {ocrPreviewUrl ? (
                    <img src={ocrPreviewUrl} alt="Nutrition label preview" className="mike-label-preview-img" />
                  ) : (
                    <div className="mike-label-preview-placeholder" aria-hidden="true" />
                  )}
                  <span className="mike-scan-line" aria-hidden="true" />
                </div>
                <p className="fm-body">Reading the label…</p>
              </div>
            ) : (
              <>
                <p className="fm-body">{page === "unavailable" ? "We couldn’t reach barcode lookup. You can still add this food from its nutrition label." : "Take a photo of the Nutrition Facts label and Mike will fill it in for you."}</p>
                {ocrError ? <p className="fm-error" role="alert">{ocrError}</p> : null}
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  {...(desktop ? {} : { capture: "environment" })}
                  className="sr-only"
                  data-testid="barcode-label-photo-input"
                  onChange={handleLabelPhotoChange}
                />
                <button
                  type="button"
                  className="mike-button mike-button-full"
                  data-testid="barcode-take-label-photo"
                  onClick={() => fileInput.current?.click()}
                >
                  <Icon name="camera" size={20} />
                  <span>{desktop ? "Choose a nutrition label photo" : "Take photo of nutrition label"}</span>
                </button>
                <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => { lookup.current?.abort(); setPage("checking"); search({ digits, format: isShortCode && shortFormat ? shortFormat : undefined }); }}>Retry lookup</button>
                <button
                  type="button"
                  className="mike-button mike-button-full mike-button-quiet"
                  data-testid="barcode-enter-manual-label"
                  onClick={openManualWithBarcode}
                >
                  Enter label manually
                </button>
                <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => close()}>
                  Search foods
                </button>
                <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => show("camera")}>
                  Scan again
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <p className="fm-body">Try again later, search by name, or use the nutrition label to create a food.</p>
          </>
        )}
      </div>
    </dialog>
  );
}
