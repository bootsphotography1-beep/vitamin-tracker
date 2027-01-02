import { trackFirst } from "../lib/analytics";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LABEL_CATEGORIES } from "../../services/llm-gateway/src/shared/labelScan";
import type { NutrientId } from "../data/nutrients";
import { formatBarcodeDigits } from "../lib/barcodeMiss";
import { customFoodFromDraft, draftErrors } from "../lib/customFoodDraft";
import { webRoutingAvailable } from "../lib/webRoutes";
import { NutritionInServing } from "./NutritionInServing";
import { parsePerServing, servingGramsOf, MACRO_ROWS, MINERAL_ROWS, OTHER_ROWS, VITAMIN_ROWS, errorSummary, type FormErrors, type FormRow } from "../lib/customFoodForm";
import { haptic } from "../lib/haptics";
import { submitBarcodeLabel, type CustomFoodDraft } from "../lib/labelOcr";
import { nativeFoodVisionPlugin, type NativePackageCaptureResult } from "../lib/nativeFoodVision";
import {
  FRONT_UPLOAD_EDGE,
  LABEL_UPLOAD_EDGE,
  PACKAGE_STEPS,
  PackageScanError,
  TYPE_IT_IN,
  preparePackagePhoto,
  readPackage,
  type PackagePhotos,
} from "../lib/packageScan";
import { CUSTOM_FOOD_UNITS } from "../lib/portionUnits";
import type { CustomFood } from "../lib/storage";
import { useAppState } from "../state/AppStateContext";
import { useReducedMotion } from "./motion/useReducedMotion";
import { useExitGhost } from "./motion/exitGhost";
import { MOTION_S_CURVE } from "./motion/motionTokens";
import { Icon } from "./ui/Icon";
import { MikeSelect } from "./ui/MikeSelect";
import { useLabelEntry } from "./LabelEntryControls";
import "./train/train.css";
import "./train/localLog.css";
import "./train/mealReview.css";
import "../styles/mike-chat.css";
import "../styles/package-scan.css";
import { msg, useT } from "../i18n";

/**
 * Both entry points capture the nutrition label, then the package front. A barcode miss has its own review.
 * An open Custom food form is already the review, so it receives the draft directly.
 *
 * On the iPhone the camera is native (MikeFoodVision.capturePackage); elsewhere it is the web camera, or a photo
 * picker when no camera is available.
 */
interface BarcodeScanProps {
  fromPhoneScan?: boolean;
  /** The scanned barcode (digits). */
  barcode: string;
  fromFirstMeal?: boolean;
  onClose: () => void;
  /** Open the typed Custom food form with this draft (the barcode is always in it). */
  onTypeIn: (draft: CustomFoodDraft) => void;
  /** The food is saved on this iPhone: open it. */
  onSaved: (food: CustomFood) => void;
}

export type PackageScanProps = BarcodeScanProps | {
  source: "camera" | "library";
  barcode?: string;
  onClose: () => void;
  onScanned: (draft: CustomFoodDraft) => void;
};

type Phase =
  | { kind: "native" }
  | { kind: "camera"; notice?: string }
  | { kind: "reading" }
  | { kind: "failed"; error: PackageScanError }
  | { kind: "review" };

const NO_CAMERA_ACCESS = msg("Camera access is off for Mike. Choose photos instead, or type it in.");

/** Full-screen pages go to <body>: inside the Add food sheet its transform would make position: fixed scroll with
 *  the sheet (the search results showed through after the first photo). */
function layer(node: ReactNode) {
  return typeof document === "undefined" ? node : createPortal(node, document.body);
}

export function PackageScan(props: PackageScanProps) {
  return layer(<PackageScanPages {...props} />);
}

function PackageScanPages(props: PackageScanProps) {
  const { barcode, onClose } = props;
  const t = useT();
  const exitRef = useExitGhost("fade", { easing: MOTION_S_CURVE });
  // The native camera has no library picker. Choosing saved photos must never ask for camera access.
  const library = "source" in props && props.source === "library";
  const fromPhoneScan = "fromPhoneScan" in props && props.fromPhoneScan;
  const capturePhase = (): Phase => !library && !fromPhoneScan && nativeFoodVisionPlugin()?.capturePackage ? { kind: "native" } : { kind: "camera" };
  const [phase, setPhase] = useState<Phase>(capturePhase);
  const [photos, setPhotos] = useState<PackagePhotos>();
  const [draft, setDraft] = useState<CustomFoodDraft>();
  const [attempt, setAttempt] = useState(0);
  const reading = useRef<AbortController | null>(null);
  // Set in the effect body, not only at creation: StrictMode (and React re-showing a hidden tree) runs the cleanup
  // and then the effect again, and a flag only ever cleared would drop every read result after that.
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      reading.current?.abort();
    };
  }, []);
  // One native camera session per attempt, even when the effect below runs twice for one mount (StrictMode).
  const session = useRef<{ attempt: number; result: Promise<NativePackageCaptureResult> } | null>(null);

  const typeIn = (from?: CustomFoodDraft) => {
    reading.current?.abort();
    haptic("selection");
    if ("onScanned" in props) return onClose();
    props.onTypeIn(from ?? { name: "", gtinUpc: props.barcode, submitToDb: true, servingGrams: "", servingUnitId: "g", values: {} });
  };

  const read = (next: PackagePhotos) => {
    reading.current?.abort();
    const request = new AbortController();
    reading.current = request;
    setPhotos(next);
    setPhase({ kind: "reading" });
    void readPackage(next, barcode, request.signal).then((result) => {
      if (!alive.current || request.signal.aborted) return;
      haptic("success");
      if ("onScanned" in props) return props.onScanned(result);
      setDraft(result);
      setPhase({ kind: "review" });
    }, (err: unknown) => {
      if (!alive.current || request.signal.aborted) return;
      haptic("warning");
      setPhase({
        kind: "failed",
        error: err instanceof PackageScanError ? err : new PackageScanError(msg("Couldn’t read the label. Try again, or type it in."), "error"),
      });
    });
  };

  // The native camera: one session for both steps. Retake opens it again (attempt).
  useEffect(() => {
    if (phase.kind !== "native") return;
    const plugin = nativeFoodVisionPlugin();
    if (!plugin?.capturePackage) {
      setPhase({ kind: "camera" });
      return;
    }
    if (session.current?.attempt !== attempt) {
      session.current = {
        attempt,
        result: plugin.capturePackage({ steps: [...PACKAGE_STEPS], uploadMaxDimension: LABEL_UPLOAD_EDGE, manualLabel: t(TYPE_IT_IN) })
          .catch((): NativePackageCaptureResult => ({ status: "error" })),
      };
    }
    let current = true;
    void session.current.result
      .then((result) => {
        if (!current || !alive.current) return;
        if (result.status === "captured" && result.photos[0]) {
          const [label, front] = result.photos;
          read({
            confirmedScan: !!front,
            label: label.uploadDataUrl,
            labelPreview: label.previewDataUrl,
            ...(front ? { front: front.uploadDataUrl, frontPreview: front.previewDataUrl } : {}),
          });
        } else if (result.status === "manual") typeIn();
        else if (result.status === "cancelled") onClose();
        else setPhase({ kind: "camera", ...(result.status === "permission_denied" ? { notice: NO_CAMERA_ACCESS } : {}) });
      });
    return () => { current = false; };
  }, [phase.kind, attempt]); // eslint-disable-line react-hooks/exhaustive-deps -- one native session per attempt

  const retake = () => {
    reading.current?.abort();
    haptic("selection");
    setAttempt((n) => n + 1);
    setPhase(capturePhase());
  };

  if (phase.kind === "native") {
    // The native camera covers the screen; this quiet page is all that shows while it opens and closes.
    return <div className="tr tr-full local-log package-scan" role="dialog" aria-modal="true" aria-label={t("Add food")} data-testid="package-scan-native" />;
  }
  if (phase.kind === "camera") {
    return <PackageCamera key={attempt} fromPhoneScan={fromPhoneScan} source={"source" in props ? props.source : undefined}
      notice={phase.notice} onClose={onClose} onTypeIn={() => typeIn()} onCaptured={read} />;
  }
  if ((phase.kind === "reading" || phase.kind === "failed") && photos) {
    const failed = phase.kind === "failed" ? phase.error : null;
    const unreadable = failed?.code === "unreadable";
    return (
      <div ref={exitRef} className="tr tr-full local-log package-scan" role="dialog" aria-modal="true" aria-label={failed ? t("Label not read") : t("Reading label")} data-testid="package-scan-reading">
        <header className="tr-between">
          <button className="tr-back" onClick={retake}><Icon name="chevronLeft" />{t("Retake")}</button>
          <button className="tr-accent package-type-in" onClick={() => typeIn()}><Icon name="keypad" size={20} />{t(TYPE_IT_IN)}</button>
        </header>
        <div className="tr-scroll package-reading">
          <h1 tabIndex={-1}>{failed ? t("Label not read") : t("Reading label")}</h1>
          {failed && <p role="alert">{t(failed.message)}</p>}
          <div className="plate-frame" data-checking={failed ? undefined : true}>
            <div className="plate-frame-still">
              <img src={photos.labelPreview} alt={t("Nutrition label")} draggable={false} />
              <div className="plate-frame-box" aria-hidden="true"><FrameCorners /></div>
              <span className="plate-frame-status" role="status">{failed ? null : <><Icon name="scan" size={16} />{t("Reading label…")}</>}</span>
            </div>
            {photos.frontPreview ? <img className="package-front" src={photos.frontPreview} alt={t("Front of the package")} draggable={false} /> : null}
          </div>
          {!failed && <p>{t("Mike reads the label and the front of the package. You check everything next.")}</p>}
        </div>
        {failed ? (
          <div className="package-actions">
            {unreadable ? <button className="tr-primary" onClick={retake}>{t("Retake label")}</button>
              : failed.code !== "unavailable" ? <button className="tr-primary" onClick={() => read(photos)}>{t("Try again")}</button> : null}
            <button className="tr-secondary" onClick={() => typeIn()}>{t(TYPE_IT_IN)}</button>
          </div>
        ) : null}
      </div>
    );
  }
  if (phase.kind === "review" && draft && photos && "onSaved" in props) {
    return (
      <PackageReview
        draft={draft}
        photos={photos}
        fromFirstMeal={props.fromFirstMeal ?? false}
        onChange={setDraft}
        onClose={onClose}
        onRetake={retake}
        onReadAgain={() => read(photos)}
        onEditAll={() => typeIn(draft)}
        onSaved={props.onSaved}
      />
    );
  }
  return null;
}

/** Quick Log's four frame corners (PlateFramer), for inside a .plate-frame-box. */
function FrameCorners() {
  const arm = 30;
  const bracket = `M0 ${arm} V15 A15 15 0 0 1 15 0 H${arm}`;
  return (
    <>
      {["tl", "tr", "br", "bl"].map((corner) => (
        <svg key={corner} data-corner={corner} width={arm} height={arm} aria-hidden="true">
          <path className="plate-frame-keyline" d={bracket} />
          <path d={bracket} />
          <path className="plate-frame-glow" d={bracket} />
        </svg>
      ))}
    </>
  );
}

/** The same errors without one key (an edited field clears its own error at once). */
function without(errors: FormErrors, key: keyof FormErrors): FormErrors {
  if (!errors[key]) return errors;
  const next = { ...errors };
  delete next[key];
  return next;
}

/* --------------------------------- Camera --------------------------------- */

interface Shot { upload: string; preview: string }

/** The visible part of a cover-fitted video inside `frame`, as a canvas (plus a 6% margin, like the native crop). */
function cropFrame(video: HTMLVideoElement, stage: DOMRect, frame: DOMRect): HTMLCanvasElement {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const scale = Math.max(stage.width / vw, stage.height / vh);
  const offsetX = (stage.width - vw * scale) / 2;
  const offsetY = (stage.height - vh * scale) / 2;
  const margin = 0.06;
  const fx = frame.left - stage.left - frame.width * margin;
  const fy = frame.top - stage.top - frame.height * margin;
  const fw = frame.width * (1 + 2 * margin);
  const fh = frame.height * (1 + 2 * margin);
  const sx = Math.max(0, (fx - offsetX) / scale);
  const sy = Math.max(0, (fy - offsetY) / scale);
  const sw = Math.min(vw - sx, fw / scale);
  const sh = Math.min(vh - sy, fh / scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw));
  canvas.height = Math.max(1, Math.round(sh));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function PackageCamera({ fromPhoneScan, source, notice, onClose, onTypeIn: onTypeInProp, onCaptured }: {
  fromPhoneScan?: boolean;
  source?: "camera" | "library";
  notice?: string;
  onClose: () => void;
  onTypeIn: () => void;
  onCaptured: (photos: PackagePhotos) => void;
}) {
  const t = useT();
  const reduced = useReducedMotion();
  const exitRef = useExitGhost("fade", { easing: MOTION_S_CURVE });
  const [step, setStep] = useState(0);
  const [shownStep, setShownStep] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [shots, setShots] = useState<Shot[]>([]);
  const [live, setLive] = useState<"starting" | "live" | "off">(source === "library" ? "off" : "starting");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice ?? "");
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const current = PACKAGE_STEPS[shownStep];
  // A photo still being prepared when the person leaves the step (Back, Type it in, close, unmount) is stale:
  // its accept must never reach onCaptured (and the upload) or repaint the camera after it moved on.
  const generation = useRef(0);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; generation.current += 1; };
  }, []);
  const invalidate = () => { generation.current += 1; setBusy(false); };
  const onTypeIn = () => { invalidate(); onTypeInProp(); };

  useEffect(() => {
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (source === "library" || !media?.getUserMedia) {
      setLive("off");
      return undefined;
    }
    let stream: MediaStream | null = null;
    let cancelled = false;
    media.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        const el = video.current;
        if (el) {
          el.srcObject = s;
          // A refused play (autoplay policy, interrupted load) must not leave a frozen frame behind a live
          // shutter: stop the camera and fall back to the photo picker, which stays usable. A synchronous
          // throw from play() is a refusal too — it must not fall through to setLive("live").
          const refuse = () => {
            if (cancelled) return;
            s.getTracks().forEach((t) => t.stop());
            stream = null;
            if (el.srcObject === s) el.srcObject = null;
            setLive("off");
          };
          let played: Promise<void> | undefined;
          try { played = el.play(); } catch { refuse(); return; }
          if (played && typeof played.then === "function") {
            void played.then(
              () => { if (!cancelled) setLive("live"); },
              refuse,
            );
            return;
          }
        }
        setLive("live");
      }, () => { if (!cancelled) setLive("off"); });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [source]);

  // The instruction leaves (up and out) before the next one arrives (up and in), like the native camera.
  // A reversal (Back during the 150ms exit) or a switch to reduced motion mid-exit clears `leaving` again,
  // so the latest step's heading is never left hidden.
  useLayoutEffect(() => {
    if (step === shownStep) { setLeaving(false); return undefined; }
    if (reduced) { setShownStep(step); setLeaving(false); return undefined; }
    setLeaving(true);
    const timer = window.setTimeout(() => { setShownStep(step); setLeaving(false); }, 150);
    return () => window.clearTimeout(timer);
  }, [step, shownStep, reduced]);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [shownStep]);

  const accept = async (source: string | Blob | HTMLCanvasElement) => {
    const edge = shots.length === 0 ? LABEL_UPLOAD_EDGE : FRONT_UPLOAD_EDGE;
    const gen = generation.current;
    try {
      const upload = await preparePackagePhoto(source, edge);
      if (!alive.current || gen !== generation.current) return;
      const next = [...shots, { upload, preview: upload }];
      if (next.length >= PACKAGE_STEPS.length) {
        const [label, front] = next;
        onCaptured({ confirmedScan: true, label: label.upload, labelPreview: label.preview, front: front.upload, frontPreview: front.preview });
        return;
      }
      setShots(next);
      setStep(next.length);
      setError("");
    } catch {
      if (!alive.current || gen !== generation.current) return;
      setError(msg("Couldn’t use that photo. Try another one."));
    } finally {
      if (alive.current && gen === generation.current) setBusy(false);
    }
  };

  const shoot = () => {
    const el = video.current;
    const box = frame.current;
    const area = stage.current;
    if (busy || !el || !box || !area || !el.videoWidth) return;
    setBusy(true);
    haptic("light");
    let still: HTMLCanvasElement;
    try {
      still = cropFrame(el, area.getBoundingClientRect(), box.getBoundingClientRect());
    } catch {
      setBusy(false);
      setError(msg("Couldn’t take that picture. Try again."));
      return;
    }
    void accept(still);
  };

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    setBusy(true);
    void accept(file);
  };

  const back = () => {
    // Leaving the step invalidates any photo still being prepared, so a late accept cannot upload or advance.
    invalidate();
    if (step > 0) {
      haptic("selection");
      setShots([]);
      setStep(0);
      setError("");
      return;
    }
    onClose();
  };

  return (
    <div ref={exitRef} className="tr tr-full local-log package-scan" data-scan-label={fromPhoneScan || undefined} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="package-camera">
      <header className="tr-between">
        <button className="tr-back" onClick={back}><Icon name="chevronLeft" />{source || step > 0 ? t("Back") : t("Search")}</button>
        <button className="tr-accent package-type-in" onClick={onTypeIn}><Icon name="keypad" size={20} />{t(TYPE_IT_IN)}</button>
      </header>
      <div className="tr-scroll package-camera">
        <div className="package-heading" data-leaving={leaving || undefined} key={shownStep}>
          <p className="package-step">{t("{step} of {total}", { step: shownStep + 1, total: PACKAGE_STEPS.length })}</p>
          <h1 id={titleId} ref={heading} tabIndex={-1} data-testid="package-camera-title">{fromPhoneScan ? (shownStep ? "Package front" : "Scan nutrition label") : t(current.title)}</h1>
          {current.hint ? <p>{t(current.hint)}</p> : null}
        </div>
        <div ref={stage} className="package-stage" data-shape={PACKAGE_STEPS[step].shape} data-live={live}>
          <video ref={video} muted playsInline autoPlay aria-hidden="true" />
          {live === "off" ? (
            <div className="package-stage-off"><Icon name="camera" size={24} /><span>{step === 0 ? t("Choose a photo of the nutrition label") : t("Choose a photo of the front of the package")}</span></div>
          ) : null}
          <div ref={frame} className="plate-frame-box" aria-hidden="true">
            <FrameCorners />
          </div>
        </div>
        {error ? <p role="alert">{t(error)}</p> : null}
      </div>
      <div className="package-controls">
        {shots[0] ? <img className="package-thumb" src={shots[0].preview} alt={t("Nutrition label photo")} /> : <span />}
        {live !== "off" ? (
          <button className="package-shutter" disabled={busy || shownStep !== step || live !== "live"} onClick={shoot} data-testid="package-shutter"
            aria-label={step === 0 ? t("Take picture of nutrition label") : t("Take picture of the front of the package")}>
            <span />
          </button>
        ) : (
          <button className="tr-primary package-choose" disabled={busy || shownStep !== step} onClick={() => picker.current?.click()}>{t("Choose photo")}</button>
        )}
        {live !== "off" ? (
          <button className="package-library" aria-label={t("Choose photo")} disabled={busy || shownStep !== step} onClick={() => picker.current?.click()}><Icon name="photo" /></button>
        ) : <span />}
      </div>
      <input ref={picker} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="package-photo-input" onChange={choose} />
    </div>
  );
}

/* --------------------------------- Review --------------------------------- */

const MACRO_CELLS: Array<{ id: NutrientId; label: string; unit: string }> = [
  { id: "energy", label: msg("Calories"), unit: "" },
  { id: "protein", label: msg("Protein"), unit: "g" },
  { id: "carbohydrates", label: msg("Carbs"), unit: "g" },
  { id: "totalFat", label: msg("Fat"), unit: "g" },
];
const IN_CELLS = new Set<string>(MACRO_CELLS.map((cell) => cell.id));

/** The label's other rows, grouped as the Custom food form groups them. Only rows the label printed are shown. */
const DETAIL_GROUPS: Array<{ title: string; rows: FormRow[] }> = [
  { title: msg("Fats, carbs and sodium"), rows: MACRO_ROWS.filter((r) => !r.derived && !IN_CELLS.has(r.id)) },
  { title: msg("Vitamins"), rows: VITAMIN_ROWS },
  { title: msg("Minerals"), rows: MINERAL_ROWS },
  { title: msg("Other"), rows: OTHER_ROWS },
];

function CategoryPicker({ value, onChange }: { value?: string; onChange: (category: string) => void }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const open = () => {
    const el = dialog.current;
    if (!el || el.open) return;
    el.showModal();
    el.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const dismiss = () => setClosing(true);
  // Also finish if the OS disables animation or it is interrupted.
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => {
      dialog.current?.close();
      setClosing(false);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [closing]);
  return (
    <>
      <button id="package-category" className="package-category" aria-haspopup="dialog"
        aria-labelledby="package-category-label package-category-value" onClick={open}>
        <span id="package-category-value">{value || t("Choose")}</span>
        <Icon name="chevronDown" size={20} />
      </button>
      <dialog className="package-picker" ref={dialog} aria-labelledby="package-picker-title"
        data-closing={closing || undefined}
        onCancel={(event) => { event.preventDefault(); dismiss(); }}
        onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
        onAnimationEnd={(event) => {
          if (closing && event.target === event.currentTarget && event.animationName === "package-picker-out") {
            dialog.current?.close();
            setClosing(false);
          }
        }}>
        <header>
          <h3 id="package-picker-title">{t("Category")}</h3>
          <button aria-label={t("Close")} onClick={dismiss}><Icon name="close" size={20} /></button>
        </header>
        <div className="package-options">
          {LABEL_CATEGORIES.map((category) => (
            <button key={category} aria-pressed={category === value} onClick={() => {
              haptic("selection");
              onChange(category);
              dismiss();
            }}>
              {category}
              {category === value && <Icon name="check" size={20} />}
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}

const UNIT_OPTIONS = CUSTOM_FOOD_UNITS.map((u) => ({ value: u.id, label: u.shortLabel }));

function PackageReview({ draft, photos, fromFirstMeal, onChange, onClose, onRetake, onReadAgain, onEditAll, onSaved }: {
  draft: CustomFoodDraft;
  photos: PackagePhotos;
  fromFirstMeal: boolean;
  onChange: (draft: CustomFoodDraft) => void;
  onClose: () => void;
  onRetake: () => void;
  onReadAgain: () => void;
  onEditAll: () => void;
  onSaved: (food: CustomFood) => void;
}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const [editingName, setEditingName] = useState(!draft.name.trim());
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState<CustomFood | null>(null);
  const [saveError, setSaveError] = useState("");
  const sheet = useRef<HTMLElement>(null);
  // Rows the label printed stay listed while they are edited, even when cleared.
  const [shown] = useState(() => new Set(Object.keys(draft.values)));
  const update = (patch: Partial<CustomFoodDraft>) => onChange({ ...draft, ...patch });
  const mobile = !webRoutingAvailable();
  const label = useLabelEntry(draft, mobile, update);
  const setValue = (id: string, raw: string) => {
    label.setValue(id, raw.trim() ? raw.replace(",", ".") : "");
    if (id === "saturatedFat" || id === "totalFat") setErrors((prev) => without(prev, "saturatedFat"));
  };

  const save = () => {
    if (saving) return;
    const errs = draftErrors(draft);
    setErrors(errs);
    setSaveError("");
    if (Object.keys(errs).length > 0) {
      haptic("warning");
      if (errs.name) setEditingName(true);
      // The first field that needs attention takes focus, so the error is never off screen.
      requestAnimationFrame(() => sheet.current?.querySelector<HTMLElement>("[aria-invalid=\"true\"]")?.focus());
      return;
    }
    const food = customFoodFromDraft({ ...draft, labelRegion: label.region });
    setSaving(food);
    trackFirst("first_custom_food_created");
    dispatch({ type: "saveCustomFood", food, fromFirstMeal });
  };

  // Saved once the new food is in state; a failed write leaves the review open to try again.
  useEffect(() => {
    if (!saving) return;
    const saved = state.customFoods.find((c) => c.id === saving.id);
    if (saved) {
      haptic("success");
      // Barcode foods are always shared with the food databases (never blocks the save).
      if (saved.gtinUpc && draft.submitToDb !== false) void submitBarcodeLabel(saved, { warnings: draft.ocrWarnings });
      onSaved(saved);
      return;
    }
    if (state.storageError) {
      setSaving(null);
      setSaveError(msg("Couldn’t save this food. Check device storage and try again."));
    }
  }, [saving, state.customFoods, state.storageError]); // eslint-disable-line react-hooks/exhaustive-deps

  const name = draft.name.trim();
  const meta = [draft.brand?.trim(), draft.category].filter(Boolean).join(" · ");
  const summary = errorSummary(Object.keys(errors).length);
  const weight = servingGramsOf(draft);
  const carbLabel = label.available ? msg("Net carbs")
    : draft.labelRegion === "EU" || draft.labelRegion === "AU" ? msg("Total carbs") : msg("Carbs");
  const panel = parsePerServing(draft.values);
  const per100g = weight > 0 ? Object.fromEntries(Object.entries(panel).map(([k, v]) => [k, Number(v) * 100 / weight])) : {};
  const detailRow = (source: FormRow) => {
    const row = label.row(source);
    const inputId = `package-${row.id}`;
    const err = row.id === "saturatedFat" ? errors.saturatedFat : undefined;
    return (
      <div key={row.id}>
        <div className="package-row">
          <label htmlFor={inputId}>{t(row.label)}</label>
          <span className="package-row-field">
            <input id={inputId} inputMode="decimal" {...label.input(row.id)} placeholder="—" autoComplete="off"
              aria-invalid={err ? true : undefined} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(row.id, e.target.value)} />
            <span aria-hidden="true">{row.unit}</span>
          </span>
        </div>
        {err ? <p className="package-row-error" role="alert">{err}</p> : null}
      </div>
    );
  };

  return (
    <div className="tr tr-full local-log photo-result package-scan" role="dialog" aria-modal="true" aria-label={t("Review food")} data-testid="package-review">
      <section ref={sheet} className="meal-review review-photo package-review">
        <div className="mc-detail-scroll">
          <header className="mc-detail-hero">
            <img className="mc-recipe-photo local-preview" alt={photos.frontPreview ? t("Front of the package") : t("Nutrition label")}
              src={photos.frontPreview ?? photos.labelPreview} />
            <button className="mc-icon-btn mc-back" aria-label={t("Close")} disabled={!!saving} onClick={onClose}><Icon name="chevronLeft" size={24} /></button>
          </header>
          <div className="mc-detail-copy package-copy">
            <div className="review-title">
              {editingName ? (
                <input aria-label={t("Food name")} autoFocus={!!name} maxLength={80} value={draft.name} placeholder={t("Name this food")}
                  aria-invalid={errors.name ? true : undefined}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => { update({ name: e.target.value }); setErrors((prev) => without(prev, "name")); }}
                  onBlur={() => { if (draft.name.trim()) setEditingName(false); }}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
              ) : (
                <h2><button aria-label={t("Edit name, {name}", { name })} onClick={() => setEditingName(true)}>{name} <Icon name="edit" size={16} /></button></h2>
              )}
            </div>
            {errors.name ? <p className="package-row-error package-name-error" role="alert">{errors.name}</p> : null}
            {meta ? <p className="mc-detail-meta">{meta}</p> : null}

            {draft.ocrWarnings?.length ? (
              <div className="package-warnings" role="status" data-testid="package-warnings">
                {draft.ocrWarnings.map((w) => <p key={w}><Icon name="info" size={16} />{t(w)}</p>)}
              </div>
            ) : null}

            {label.controls}
            {mobile && (draft.labelRegion || draft.supplement) ? (
              <details className="package-section">
                <summary>{draft.supplement ? t("Supplement label") : t("Nutrition label")}</summary>
                <NutritionInServing scaled={panel} per100g={per100g} region={label.region} supplement={draft.supplement} />
              </details>
            ) : null}

            <div className="package-macros" role="group" aria-label={label.per100 ? t("Per {amount}", { amount: label.hundred }) : t("Per serving")}>
              {MACRO_CELLS.map(label.row).map((cell) => (
                <label key={cell.id}>
                  <input inputMode="decimal" {...label.input(cell.id)} placeholder="—" autoComplete="off"
                    aria-label={label.fieldLabel(t(cell.label), cell.unit || undefined)}
                    onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(cell.id, e.target.value)} />
                  <span>{cell.id === "carbohydrates" ? t(carbLabel) : t(cell.label)}{cell.unit ? <small> {cell.unit}</small> : null}</span>
                </label>
              ))}
            </div>

            <section className="package-section" aria-label={t("Food details")}>
              <h3>{t("Details")}</h3>
              <div className="package-row">
                <label htmlFor="package-serving">{t("Serving")}</label>
                <span className="package-row-field">
                  <input id="package-serving" inputMode="decimal" value={draft.servingGrams} placeholder="—" autoComplete="off"
                    aria-invalid={errors.serving ? true : undefined} aria-describedby={errors.serving ? "package-serving-error" : undefined}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => { label.setServing({ servingGrams: e.target.value.replace(",", ".") }); setErrors((prev) => without(prev, "serving")); }} />
                  <MikeSelect id="package-serving-unit" ariaLabel={t("Serving unit")} compact value={draft.servingUnitId ?? "g"}
                    options={UNIT_OPTIONS} onChange={(next) => label.setServing({ servingUnitId: next })} />
                </span>
              </div>
              {errors.serving ? <p className="package-row-error" id="package-serving-error" role="alert">{errors.serving}</p> : null}
              <div className="package-row package-identity">
                <label htmlFor="package-brand">{t("Brand")}</label>
                <div className="package-brand-field" data-value={draft.brand ?? ""}>
                  <textarea id="package-brand" rows={1} value={draft.brand ?? ""} placeholder={t("Optional")} autoComplete="off"
                    maxLength={80} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
                    onChange={(e) => update({ brand: e.target.value.replace(/[\r\n]+/g, " ") })} />
                </div>
              </div>
              <div className="package-row package-identity">
                <span id="package-category-label">{t("Category")}</span>
                <CategoryPicker value={draft.category} onChange={(category) => update({ category })} />
              </div>
              {draft.gtinUpc ? (
                <div className="package-row">
                  <span>{t("Barcode")}</span>
                  <span className="package-barcode" data-testid="package-barcode">{formatBarcodeDigits(draft.gtinUpc)}</span>
                </div>
              ) : null}
            </section>

            {DETAIL_GROUPS.map((group) => {
              const rows = group.rows.filter((r) => shown.has(r.id));
              const title = mobile && label.region === "EU" && group.title === DETAIL_GROUPS[0].title ? t("Fats, carbs and salt") : t(group.title);
              return rows.length ? (
                <section key={group.title} className="package-section" aria-label={title}>
                  <h3>{title}</h3>
                  {rows.map(detailRow)}
                </section>
              ) : null;
            })}

            <button className="package-all-fields" onClick={onEditAll}><Icon name="edit" size={16} />{t("Edit all fields")}</button>
            <div className="review-photo-actions">
              <button disabled={!!saving} onClick={onRetake}><Icon name="camera" size={16} />{t("Retake")}</button>
              <button disabled={!!saving} onClick={onReadAgain}><Icon name="syncing" size={16} />{t("Read again")}</button>
            </div>
          </div>
        </div>
        <footer className="review-footer">
          {summary ? <p role="alert">{summary}</p> : null}
          {saveError ? <p role="alert">{t(saveError)}</p> : null}
          <button className="mc-log-recipe" disabled={!!saving} aria-busy={saving ? true : undefined} onClick={save} data-testid="package-save">
            {saving ? t("Saving…") : t("Save food")}
          </button>
        </footer>
      </section>
    </div>
  );
}
