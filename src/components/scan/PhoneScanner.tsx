import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { getCatalogFood } from "../../data/catalogAccess";
import type { Food } from "../../data/foodTypes";
import { useAppState } from "../../state/AppStateContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import { type CapturedBarcode } from "../../lib/barcodeCapture";
import { lookupBarcode, rememberBarcodeFood } from "../../lib/barcodeLookup";
import { customDraftForMiss, formatBarcodeDigits, type BarcodeMiss } from "../../lib/barcodeMiss";
import type { CustomFoodDraft } from "../../lib/labelOcr";
import { packageScanAvailable } from "../../lib/packageScan";
import { getPhotoConsent, requestAiConsent } from "../../lib/aiConsent";
import { mealEntries } from "../../lib/localMeal";
import { useFoodResolver } from "../../lib/foods";
import { computeTotals } from "../../lib/nutrition";
import { todayKey } from "../../lib/dates";
import { dayName, type LogWhen } from "../../lib/logWhen";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { Icon } from "../ui/Icon";
import { databaseName } from "../FoodSourceLine";
import { MOTION_MS, MOTION_S_CURVE } from "../motion/motionTokens";
import { photoGatewayAvailable } from "../../lib/llmGateway";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Camera, samplePhoto, type Mode } from "./Camera";
import { Review } from "./Review";
import { barcodeItem, readFrame, sampleItems, takeFrame, type ScanItem } from "./scanModel";
import { prepareScanLanding } from "./scanLanding";

interface Props {
  /** The button that opened the scanner. The camera grows out of it. */
  entry: RefObject<HTMLButtonElement>;
  startMode: Mode;
  food: boolean;
  preview: boolean;
  when: LogWhen;
  onClose: () => void;
  onCreate: (draft: CustomFoodDraft) => void;
  onLabel: (miss: BarcodeMiss) => void;
  onSelect: (food: Food) => void;
}

type Phase = "camera" | "manual" | "looking" | "miss" | "choose" | "reading" | "tags" | "review";

export function PhoneScanner({ entry, startMode, food, preview: sample, when, onClose, onCreate, onLabel, onSelect }: Props) {
  const preview = import.meta.env.DEV && sample;
  const { state, dispatch } = useAppState();
  const premium = usePremiumOptional()?.isPremium;
  const { profile, targets } = useNutritionProfile();
  const resolve = useFoodResolver(state.customFoods);
  const reduced = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>();
  const [mode, setMode] = useState<Mode>(startMode);
  const [phase, setPhase] = useState<Phase>("camera");
  const [rows, setRows] = useState<ScanItem[]>([]);
  const [photo, setPhoto] = useState<string>();
  const [digits, setDigits] = useState("");
  const [format, setFormat] = useState<BarcodeMiss["format"]>();
  const [matches, setMatches] = useState<Food[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const isFood = mode === "Food";
  const live = phase === "camera";
  const review = phase === "review";
  const reading = phase === "tags" || phase === "reading";
  const miss = { digits, format };
  const opening = useRef<Animation>();
  const exit = useRef(false);

  function transition(open: boolean) {
    const el = dialog.current!;
    const box = entry.current!.getBoundingClientRect();
    const closed = "inset(" + [box.top, innerWidth - box.right, innerHeight - box.bottom, box.left].join("px ") + "px round 22px)";
    const start = reduced ? { opacity: 0 } : { clipPath: closed };
    const end = reduced ? { opacity: 1 } : { clipPath: "inset(0px 0px 0px 0px round 0px)" };
    const current = reduced ? { opacity: getComputedStyle(el).opacity } : { clipPath: getComputedStyle(el).clipPath };
    return el.animate(open ? [start, end] : [current, start], {
      duration: reduced ? MOTION_MS.sheetFade : open ? MOTION_MS.sheetOpen : MOTION_MS.sheetClose,
      easing: MOTION_S_CURVE, fill: "both",
    });
  }

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    opening.current = transition(true);
    return () => { controller.current?.abort(); opening.current?.cancel(); el.close(); };
  }, []);
  // A Pro account's first visit to photo logging is the only time the photo question appears.
  useEffect(() => {
    if (isFood && !preview && food && premium && photoGatewayAvailable()) void requestAiConsent("mealPhoto");
  }, [isFood, preview, food, premium]);
  function close() {
    if (exit.current) return;
    exit.current = true;
    controller.current?.abort();
    const closing = transition(false);
    opening.current?.cancel();
    opening.current = closing;
    closing.onfinish = onClose;
  }
  function begin() {
    controller.current?.abort();
    controller.current = new AbortController();
    setError("");
    return controller.current.signal;
  }
  function back(next: Mode = mode) {
    begin();
    setMode(next);
    setPhoto(undefined);
    setRows([]);
    setPhase("camera");
  }
  function rescan() {
    if (!review) { back(); return; }
    const card = dialog.current!.querySelector(".sc-card")!;
    card.animate([{ opacity: 1 }, { opacity: 0, transform: reduced ? "none" : "translateY(36px)" }],
      { duration: 200, easing: MOTION_S_CURVE, fill: "forwards" }).onfinish = () => back();
  }
  useEffect(() => {
    if (phase !== "tags") return;
    const timer = window.setTimeout(() => setPhase("review"), reduced ? 600 : 1450);
    return () => window.clearTimeout(timer);
  }, [phase, reduced]);
  useEffect(() => {
    if (saving && state.storageError) { setSaving(false); setError("Couldn’t save this food. Try again."); }
  }, [saving, state.storageError]);

  function choose(item: Food) {
    if (item.dose) {
      onClose();
      onCreate({ name: item.name, brand: item.brand, gtinUpc: item.gtinUpc ?? digits, supplement: true, servingGrams: "",
        submitToDb: true, values: Object.fromEntries(Object.entries(item.dose.values).map(([k, v]) => [k, String(v)])),
        ocrWarnings: ["Check the dose and enter its weight before saving."] });
    } else if (item.custom && item.ingredients?.length) {
      onClose();
      onSelect(item);
    } else {
      setRows([barcodeItem(item)]);
      setPhase("review");
    }
  }
  async function lookup(code: CapturedBarcode) {
    const signal = begin();
    setDigits(code.digits);
    setFormat(code.format === "ean8" || code.format === "upc_e" ? code.format : undefined);
    setPhase("looking");
    try {
      const result = await lookupBarcode(code.digits, code.format, signal, { customFoods: state.customFoods });
      if (signal.aborted) return;
      if (result.status === "match") {
        if (result.foods.length === 1) choose(result.foods[0]);
        else { setMatches(result.foods); setPhase("choose"); }
      } else if (result.status === "not-found") setPhase("miss");
      else { setError(result.message); setPhase("manual"); }
    } catch {
      if (!signal.aborted) { setError("Couldn’t look up this barcode. Try again."); setPhase("manual"); }
    }
  }
  async function capture() {
    const signal = begin();
    if (!preview && (!food || !premium)) { setError("Photo logging requires Mike Pro."); return; }
    try {
      const image = preview ? samplePhoto : takeFrame(video.current!, frame.current!.getBoundingClientRect());
      setPhoto(image);
      setPhase("reading");
      const items = preview ? await sampleItems() : await readFrame(image, when.meal, signal);
      if (signal.aborted) return;
      if (!items.length) throw new Error();
      setRows(items);
      setPhase("tags");
    } catch {
      if (signal.aborted) return;
      back();
      setError(getPhotoConsent() === "declined" ? "Cloud AI for photos is off. Turn it on in Profile › Privacy to log photos."
        : "Couldn’t check this photo. Try again or search for the food.");
    }
  }
  function add() {
    if (saving || exit.current) return;
    const entries = mealEntries(rows, when);
    if (!entries.length || rows.some(r => r.selected && !getCatalogFood(r.food.id) && !rememberBarcodeFood(r.food))) {
      setError("Couldn’t save this food. Check the amounts and try again.");
      return;
    }
    // Keep the short display names in the sample diary. Nutrition and portions
    // still resolve against the same USDA records as every other search result.
    if (preview && photo) {
      const selected = rows.filter(r => r.selected);
      entries.forEach((entry, i) => { entry.name = selected[i].title; });
    }
    setSaving(true);
    prepareScanLanding(entries[0].id, when.date, eaten, photo);
    dispatch({ type: "saveEntries", entries, land: true });
  }
  const today = when.date === todayKey();
  const eaten = useMemo(() => computeTotals(state.diary.filter(e => e.date === when.date), resolve).kcal ?? 0,
    [state.diary, when.date, resolve]);
  const remaining = profile.goal === "track-only" ? null : selectDiaryTargets(profile, targets).energy - eaten;
  const source = isFood && preview ? "sample" : live && !isFood ? "decode" :
    live || reading || review ? "live" : "off";
  const manual = phase === "manual";
  return <dialog ref={dialog} className="sc-dialog" data-mode={mode} data-phase={phase} data-saving={saving || undefined}
    aria-label="Scan" onCancel={e => { e.preventDefault(); if (live) close(); else rescan(); }}>
    <Camera source={source} video={video} onCode={lookup} controls={live} />
    <div className="sc-shade" />
    <button className="sc-round sc-close" aria-label="Close scan" onClick={close}><Icon name="close" size={24} /></button>
    <div className="sc-frame" ref={frame}>
      {reading && photo && !preview && <img className="sc-still" src={photo} alt="" />}
      {(live || reading) && <>
        <i /><i /><i /><i />
        {reading && <span className="sc-line" />}
        {phase === "tags" && rows.slice(0, 3).map((row, i) => <span className="sc-tag" key={i} data-pos={i}>{row.title}</span>)}
        <p role="status">{error || (reading ? "Checking food…" : isFood ? "Keep the whole plate in frame" : "Center the barcode in the frame")}</p>
      </>}
    </div>
    {live && <div className="sc-controls">
      {food && <div className="sc-modes" role="group" aria-label="Scan mode">
        {(["Food", "Barcode"] as const).map(name =>
          <button key={name} aria-pressed={mode === name} onClick={() => back(name)}>{name}</button>)}
      </div>}
      {isFood ? <button className="sc-shutter" aria-label="Take food photo" onClick={capture} /> :
        <button className="sc-type" onClick={() => { setError(""); setPhase("manual"); }}><Icon name="keypad" size={20} />Type barcode</button>}
    </div>}
    {review && <Review rows={rows} setRows={setRows} photo={photo} remaining={remaining}
      day={today ? "today" : dayName(when.date)} rescan={rescan} add={add} error={error} />}
    {!live && !reading && !review && <section className="sc-panel" key={phase}>
      {phase === "looking" && <h2 role="status">Checking barcode…</h2>}
      {manual && <form onSubmit={e => { e.preventDefault(); void lookup({ digits, format }); }}>
        <h2>Type barcode</h2>
        <input autoFocus inputMode="numeric" placeholder="Barcode number" aria-label="Barcode number" value={digits}
          onChange={e => { setDigits(e.target.value); setFormat(undefined); setError(""); }} />
        {digits.replace(/[\s-]/g, "").length === 8 && <select aria-label="Barcode format" value={format ?? ""}
          onChange={e => setFormat(e.target.value === "ean8" ? "ean8" : e.target.value === "upc_e" ? "upc_e" : undefined)}>
          <option value="">Choose format</option><option value="ean8">EAN-8</option><option value="upc_e">UPC-E</option>
        </select>}
        {error && <p role="alert">{error}</p>}
        <button className="sc-cta" disabled={!digits.trim()}>Look up barcode</button>
      </form>}
      {phase === "miss" && <>
        <h2>Barcode not recognized</h2><p>{formatBarcodeDigits(digits)}</p>
        {(packageScanAvailable() || preview) && <button className="sc-cta" onClick={() => { onClose(); onLabel(miss); }}>Scan nutrition label</button>}
        <button onClick={() => { onClose(); onCreate(customDraftForMiss(miss)); }}>Type it in</button>
      </>}
      {phase === "choose" && <><h2>Choose a match</h2>
        {matches.map(item => <button key={item.id} onClick={() => choose(item)}>{item.name} · {item.custom ? "Custom food" : databaseName(item).label}</button>)}
      </>}
      <button onClick={() => back()}>Back to camera</button>
    </section>}
  </dialog>;
}
