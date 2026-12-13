import { useCallback, useEffect, useRef, useState } from "react";
import type { Food } from "../data/foodTypes";
import { trackEvent } from "../lib/analytics";
import type { PhotoMealLine } from "../lib/geminiVision";
import {
  confirmedItem,
  mealPhotoScanReady,
  onDeviceRecogniser,
  resolvePlateGuesses,
  type MealPhotoRecogniser,
  type MealPhotoSource,
  type ResolvedPlate,
} from "../lib/mealPhotoScan";
import { nativeFoodVisionPlugin } from "../lib/nativeFoodVision";
import type { MealSlot } from "../lib/nutrition";
import { gatePremiumFeature, recordSuccessfulFeatureUse } from "../lib/premiumGate";
import type { CustomFood } from "../lib/storage";
import type { VoiceLogResolvedItem } from "../lib/voiceFoodLog";
import { usePremiumOptional } from "../state/PremiumContext";
import { PhotoMealReview } from "./PhotoMealReview";

export interface MealPhotoScanProps {
  mealSlot: MealSlot;
  /** True while onboarding runs this scan: it is never paywalled and does not
   *  use up the day's free allowance. */
  freeDuringOnboarding: boolean;
  /** Called once, with only the items the person confirmed (grams as they
   *  edited them). Nothing is written to the diary here: the caller logs. */
  onConfirmed: (items: VoiceLogResolvedItem[]) => void;
  /** The person backed out or chose to pick foods themselves. */
  onCancel: () => void;
  /** Open the camera as soon as this mounts (default true). */
  autoStart?: boolean;
  initialSource?: MealPhotoSource;
  /** Tests and previews: replaces the Apple Vision recogniser. */
  recogniser?: MealPhotoRecogniser;
  customFoods?: CustomFood[];
  /** Foods the resolver searches (default: the loaded catalog). */
  catalogFoods?: readonly Food[];
}

type Problem =
  | "denied"
  | "camera_unavailable"
  | "web"
  | "model_unavailable"
  | "nothing"
  | "limit"
  | "error";

type Phase =
  | { kind: "choose" }
  | { kind: "working" }
  | { kind: "review" }
  | { kind: "problem"; problem: Problem; message: string };

const SLOT_LABEL: Record<MealSlot, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snacks: "Snacks",
};

const PRIVACY_LINE =
  "Your photo is read on this iPhone. It isn’t saved or uploaded. Mike guesses the foods and amounts, and nothing is logged until you check it.";

const MESSAGES: Record<Problem, string> = {
  denied: "Camera access is off for Mike. Turn it on in iOS Settings, or choose a photo from your library.",
  camera_unavailable: "This device has no camera Mike can use. Choose a photo from your library instead.",
  web: "Photo scan works in the Mike iPhone app. Pick your foods by hand here.",
  model_unavailable: "Photo scan isn’t available on this device. Pick your foods by hand instead.",
  nothing: "I couldn’t spot a food in that photo. Try a closer, brighter shot, or pick your foods by hand.",
  limit: "You’ve used today’s free photo scans. Pick your foods by hand, or go Premium for unlimited scans.",
  error: "I couldn’t read that photo. Try again, or pick your foods by hand.",
};

/** "Snap your plate": camera or photo library → Apple Vision on the iPhone →
 *  the app's food resolver → a review where the person checks and edits every
 *  food and portion. Returns only what they confirmed; never writes the diary. */
export function MealPhotoScan({
  mealSlot,
  freeDuringOnboarding,
  onConfirmed,
  onCancel,
  autoStart = true,
  initialSource = "camera",
  recogniser,
  customFoods,
  catalogFoods,
}: MealPhotoScanProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const [lines, setLines] = useState<PhotoMealLine[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const resolvedRef = useRef<ResolvedPlate[]>([]);
  const mounted = useRef(true);
  const run = useRef(0);
  const started = useRef(false);
  const delivered = useRef(false);

  const premium = usePremiumOptional();
  const checkScanAccess = () =>
    premium ? premium.checkFeatureAccess("ai_food_scan") : gatePremiumFeature("ai_food_scan", { isPremium: false });
  const recordScanSuccess = () => {
    if (premium) premium.recordFeatureUse("ai_food_scan");
    else recordSuccessfulFeatureUse("ai_food_scan");
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current += 1;
      // A remount (React StrictMode in development) starts the scan again.
      started.current = false;
    };
  }, []);

  const start = useCallback(
    async (source: MealPhotoSource) => {
      const myRun = ++run.current;
      const stale = () => !mounted.current || run.current !== myRun;
      const fail = (problem: Problem, message?: string) => {
        if (!stale()) setPhase({ kind: "problem", problem, message: message ?? MESSAGES[problem] });
      };

      // No scan without the iPhone app's on-device vision (unless a test brings its own).
      if (!recogniser && !mealPhotoScanReady()) {
        fail("web");
        return;
      }

      if (!freeDuringOnboarding) {
        try {
          const gate = await checkScanAccess();
          if (stale()) return;
          if (!gate.allowed) {
            fail("limit", gate.webMessage ?? MESSAGES.limit);
            return;
          }
        } catch {
          fail("error");
          return;
        }
      }

      setPhase({ kind: "working" });
      const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
      const engine = recogniser ?? onDeviceRecogniser(catalogFoods ? { foods: catalogFoods } : {});
      const outcome = await engine.recognise(source, mealSlot);
      if (stale()) return;

      switch (outcome.status) {
        case "cancelled":
          setPhase({ kind: "choose" });
          return;
        case "permission_denied":
          fail("denied", outcome.message);
          return;
        case "camera_unavailable":
          fail("camera_unavailable", outcome.message);
          return;
        case "unsupported":
          fail(outcome.reason === "no_plugin" ? "web" : "model_unavailable");
          return;
        case "error":
          fail("error", outcome.message);
          return;
        case "nothing":
          fail("nothing");
          return;
        case "guesses":
          break;
      }

      let resolved: ResolvedPlate[];
      try {
        resolved = await resolvePlateGuesses(outcome.guesses, {
          offlineOnly: offlineNow,
          ...(customFoods ? { customFoods } : {}),
          ...(catalogFoods ? { catalogFoods } : {}),
        });
      } catch {
        fail("error");
        return;
      }
      if (stale()) return;

      resolvedRef.current = resolved;
      setLines(
        resolved.map((plate) => ({
          seen: plate.item.spoken,
          food: plate.item.food,
          grams: plate.item.grams,
          confidence: plate.confidence,
          include: plate.include,
        })),
      );
      setPhotoUrl(outcome.previewDataUrl ?? null);
      setOffline(offlineNow);
      if (!freeDuringOnboarding) recordScanSuccess();
      trackEvent("food_photo_captured", {
        source: outcome.origin,
        matched_count: resolved.filter((plate) => plate.item.food != null).length,
      });
      setPhase({ kind: "review" });
    },
    // The gate helpers close over `premium`; the rest are stable props.
    [recogniser, freeDuringOnboarding, mealSlot, customFoods, catalogFoods, premium],
  );

  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    void start(initialSource);
  }, [autoStart, initialSource, start]);

  const confirm = (picked: PhotoMealLine[]) => {
    if (delivered.current) return;
    const items: VoiceLogResolvedItem[] = [];
    for (const line of picked) {
      const base = resolvedRef.current[lines.indexOf(line)]?.item;
      if (!base || !line.food || line.grams <= 0) continue;
      items.push(confirmedItem(base, line.grams));
    }
    if (items.length === 0) return;
    delivered.current = true;
    onConfirmed(items);
  };

  const openSettings = () => {
    void nativeFoodVisionPlugin()?.openAppSettings().catch(() => undefined);
  };

  const mealLabel = SLOT_LABEL[mealSlot];

  if (phase.kind === "review") {
    return (
      <div className="meal-photo-scan" data-testid="meal-photo-scan" data-phase="review">
        <PhotoMealReview
          lines={lines}
          mealLabel={mealLabel}
          photoUrl={photoUrl}
          onChange={setLines}
          onLog={confirm}
          onPickManually={onCancel}
          subtitle="Mike’s guess · check every food and amount"
          {...(offline ? { note: "You’re offline, so Mike matched against the foods saved on this phone." } : {})}
        />
      </div>
    );
  }

  const column = { display: "flex", flexDirection: "column", gap: 12, padding: "6px 0 18px" } as const;

  if (phase.kind === "working") {
    return (
      <div className="meal-photo-scan" data-testid="meal-photo-scan" data-phase="working" style={column}>
        <h3 className="photo-review-title">Reading your plate…</h3>
        <p className="photo-review-sub" role="status">This happens on your iPhone.</p>
      </div>
    );
  }

  if (phase.kind === "problem") {
    const canRetry = phase.problem !== "web" && phase.problem !== "model_unavailable" && phase.problem !== "limit";
    return (
      <div className="meal-photo-scan" data-testid="meal-photo-scan" data-phase="problem" data-problem={phase.problem} style={column}>
        <h3 className="photo-review-title">{phase.problem === "limit" ? "That’s today’s free scans" : "Snap your plate"}</h3>
        <p className="photo-review-sub" role="alert">{phase.message}</p>
        {phase.problem === "denied" ? (
          <button type="button" className="btn btn-secondary" onClick={openSettings}>Open Settings</button>
        ) : null}
        {canRetry ? (
          <>
            {phase.problem !== "denied" && phase.problem !== "camera_unavailable" ? (
              <button type="button" className="btn btn-primary" onClick={() => void start("camera")}>Take a photo</button>
            ) : null}
            <button type="button" className="btn btn-secondary" onClick={() => void start("library")}>Choose from Photos</button>
          </>
        ) : null}
        <button type="button" className="text-link photo-review-manual" onClick={onCancel}>Pick foods myself</button>
      </div>
    );
  }

  return (
    <div className="meal-photo-scan" data-testid="meal-photo-scan" data-phase="choose" style={column}>
      <h3 className="photo-review-title">Snap your plate</h3>
      <p className="photo-review-sub">{PRIVACY_LINE}</p>
      <button type="button" className="btn btn-primary" onClick={() => void start("camera")}>Take a photo</button>
      <button type="button" className="btn btn-secondary" onClick={() => void start("library")}>Choose from Photos</button>
      <button type="button" className="text-link photo-review-manual" onClick={onCancel}>Pick foods myself</button>
    </div>
  );
}
