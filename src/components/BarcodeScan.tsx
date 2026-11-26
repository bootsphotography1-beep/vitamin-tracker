import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Food } from "../data/foodTypes";
import { startBarcodeCapture, type CapturedBarcode } from "../lib/barcodeCapture";
import { lookupBarcode, rememberBarcodeFood } from "../lib/barcodeLookup";
import { nativeBarcodePlugin, scanWithNativeCamera } from "../lib/nativeBarcode";
import { sourceLineFor } from "../data/catalogAccess";
import { FieldIcon } from "./ui/FieldIcon";
import { MikeSelect } from "./ui/MikeSelect";
import "../styles/mike-barcode.css";

type ScanPage = "camera" | "manual" | "no-camera" | "checking" | "match" | "not-found" | "unavailable";

const TITLES: Record<ScanPage, string> = {
  camera: "Scan a barcode",
  manual: "Enter barcode",
  "no-camera": "Use the barcode number",
  checking: "Checking barcode…",
  match: "Confirm the food",
  "not-found": "No exact match",
  unavailable: "Barcode lookup unavailable",
};

export function BarcodeScan({ onClose, onSelect, onCreate }: {
  onClose: () => void;
  onSelect: (food: Food) => void;
  onCreate: () => void;
}) {
  const [page, setPage] = useState<ScanPage>("camera");
  const [digits, setDigits] = useState("");
  const [shortFormat, setShortFormat] = useState<"ean8" | "upc_e" | "">("");
  const [error, setError] = useState("");
  const [foods, setFoods] = useState<Food[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lookup = useRef<AbortController | null>(null);
  const camera = useRef<AbortController | null>(null);
  const isShortCode = /^[0-9]{8}$/.test(digits.replace(/[\s-]/g, ""));

  useEffect(() => {
    dialog.current?.showModal();
    return () => lookup.current?.abort();
  }, []);

  const close = useCallback((afterClose = onClose) => {
    camera.current?.abort();
    lookup.current?.abort();
    dialog.current?.close();
    afterClose();
  }, [onClose]);

  useEffect(() => {
    if (page === "manual") input.current?.focus();
    else title.current?.focus({ preventScroll: true });
  }, [page]);

  const search = useCallback((code: CapturedBarcode) => {
    lookup.current?.abort();
    const request = new AbortController();
    lookup.current = request;
    setDigits(code.digits);
    setShortFormat(code.format === "ean8" || code.format === "upc_e" ? code.format : "");
    setError("");
    setPage("checking");
    void lookupBarcode(code.digits, code.format, request.signal).then((result) => {
      if (request.signal.aborted) return;
      if (result.status === "match") {
        setFoods(result.foods);
        setPage("match");
        return;
      }
      setError(result.message);
      setPage(result.status === "invalid" ? "manual" : result.status);
    }).catch(() => {
      if (!request.signal.aborted) setPage("unavailable");
    });
  }, []);

  useEffect(() => {
    if (page !== "camera" || !video.current) return;
    const capture = new AbortController();
    camera.current = capture;
    const native = nativeBarcodePlugin();
    const started = native
      ? scanWithNativeCamera(native, capture.signal).then((result) => {
          if (capture.signal.aborted) return;
          if (result.status === "matched") search(result);
          else if (result.status === "cancelled") close();
          else setPage("no-camera");
        })
      : startBarcodeCapture(video.current, search, capture.signal);
    void started.catch(() => { if (!capture.signal.aborted) setPage("no-camera"); });
    return () => {
      capture.abort();
      if (camera.current === capture) camera.current = null;
    };
  }, [page, search, close]);

  const show = (next: ScanPage) => {
    camera.current?.abort();
    lookup.current?.abort();
    setError("");
    setPage(next);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    search({ digits, format: isShortCode && shortFormat ? shortFormat : undefined });
  };

  const select = (food: Food) => {
    if (!rememberBarcodeFood(food)) {
      setError("This food could not be saved on this device. Try again or enter it from the label.");
      return;
    }
    close(() => onSelect(food));
  };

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
            <FieldIcon name="close" size={18} />
          </button>
        </div>
        {page === "camera" ? (
          <>
            <p className="fm-body">Center the lines inside the frame.</p>
            <div className="barcode-preview">
              <video ref={video} muted playsInline aria-hidden="true" />
              <svg className="barcode-guide" viewBox="0 0 232 112" aria-hidden="true">
                <path d="M3 27V14A11 11 0 0 1 14 3h21m162 0h21a11 11 0 0 1 11 11v13m0 58v13a11 11 0 0 1-11 11h-21m-162 0H14A11 11 0 0 1 3 98V85" />
              </svg>
            </div>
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
            <p className="fm-body">Camera access is unavailable here. Enter the digits under the barcode to look up the food.</p>
            <button type="button" className="mike-button mike-button-full" onClick={() => show("manual")}>Enter barcode manually</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => close()}>Search foods</button>
          </>
        ) : (
          <>
            <p className="fm-body">
              {page === "not-found"
                ? "Try the code again, search by name, or use the nutrition label to create a food."
                : "Try again later, search by name, or use the nutrition label to create a food."}
            </p>
            <button type="button" className="mike-button mike-button-full" onClick={() => close()}>Search foods</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => show("manual")}>Enter barcode again</button>
            <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => close(onCreate)}>Create a private food</button>
          </>
        )}
      </div>
    </dialog>
  );
}
