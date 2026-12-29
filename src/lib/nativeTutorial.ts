/**
 * Bridge to the app-local `MikeTutorial` Capacitor plugin (`native/ios/App/App/MikeTutorialPlugin.swift`),
 * the fullscreen 3D exercise tutorial. iOS 18 and later only: elsewhere there is no plugin and no button.
 *
 * Nothing here loads anything. The 3D files are first read when `openTutorial` runs.
 */
import { t } from "../i18n";
import { muscleName } from "./train/muscleMap";

/** Mike's exercise ids that have a 3D model, with the model's own id. */
const MODELS: Record<string, string> = {
  "barbell-back-squat": "barbell-squat",
  "barbell-bench-press": "barbell-bench-press",
  "barbell-overhead-press": "barbell-overhead-press",
  "barbell-deadlift": "barbell-deadlift",
  "leg-press": "machine-leg-press",
  "lat-pulldown": "lat-pulldown",
  "barbell-bent-over-row": "barbell-bent-over-row",
  "dumbbell-bicep-curl": "dumbbell-curl",
};

interface TutorialPlugin {
  /** Settles once the tutorial is closed again. */
  open(options: { lift: string; body: "male" | "female"; theme: "light" | "dark" | "system"; words: Record<string, unknown> }): Promise<void>;
}

function tutorialPlugin(): TutorialPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { getPlatform?(): string; Plugins?: { MikeTutorial?: TutorialPlugin } } }).Capacitor;
  if (cap?.getPlatform?.() !== "ios") return null;
  const plugin = cap.Plugins?.MikeTutorial;
  return typeof plugin?.open === "function" ? plugin : null;
}

/** True on phones that can show the 3D tutorials at all. */
export function hasTutorials(): boolean {
  return tutorialPlugin() !== null;
}

/** True when this exercise has a 3D tutorial on this phone. */
export function hasTutorial(exerciseId: string): boolean {
  return Object.hasOwn(MODELS, exerciseId) && hasTutorials();
}

const MUSCLES: Record<string, () => string> = {
  Adductors: () => muscleName("adductors"),
  Biceps: () => muscleName("biceps"),
  Chest: () => muscleName("chest"),
  Forearms: () => muscleName("forearms"),
  "Front Delts": () => t("Front delts"),
  Glutes: () => muscleName("glutes"),
  Hamstrings: () => muscleName("hamstrings"),
  Lats: () => muscleName("lats"),
  "Lower Back": () => t("Lower back"),
  Quads: () => muscleName("quads"),
  "Rear Delts": () => muscleName("rear-delts"),
  "Side Delts": () => t("Side delts"),
  Traps: () => t("Traps"),
  Triceps: () => muscleName("triceps"),
  "Upper Back": () => muscleName("upper-back"),
};

/** Mirrors `LiftWords` in `native/ios/Exercise3D/Sources/MikeExercise3D/LiftPlayer.swift`. */
function words(title: string): Record<string, unknown> {
  return {
    title,
    close: t("Close"), play: t("Play"), pause: t("Pause"),
    fullSpeed: t("Full speed"), halfSpeed: t("Half speed"),
    male: t("Male"), female: t("Female"),
    best: t.ctx("camera angle", "Best"), front: t.ctx("camera angle", "Front"),
    side: t.ctx("camera angle", "Side"), back: t.ctx("camera angle", "Back"),
    view: t("Camera angle"), onlyThis: t("Shows only this muscle"),
    main: t("Main muscle"), helpsALot: t("Helps a lot"), helpsALittle: t("Helps a little"),
    loading: t("Loading the tutorial"), failed: t("The tutorial did not load"), retry: t("Try again"),
    muscles: Object.fromEntries(Object.entries(MUSCLES).map(([id, name]) => [id, name()])),
  };
}

/** Opens the fullscreen tutorial. Resolves when it is closed, rejects when it cannot open. */
export async function openTutorial(exerciseId: string, title: string, sex?: "female" | "male"): Promise<void> {
  const plugin = tutorialPlugin();
  const lift = Object.hasOwn(MODELS, exerciseId) ? MODELS[exerciseId] : undefined;
  if (!plugin || !lift) throw new Error("No tutorial for this exercise.");
  const theme = document.documentElement.dataset.theme;
  await plugin.open({
    lift, body: sex ?? "male", theme: theme === "light" || theme === "dark" ? theme : "system", words: words(title),
  });
}
