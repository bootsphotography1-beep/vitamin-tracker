import { useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import type { Food } from "../../data/foodTypes";
import type { NutrientId } from "../../data/nutrients";
import type { MergedWeightPoint } from "../../lib/bodyMetrics";
import type { computeTotals } from "../../lib/nutrition";
import type { GlucoseUnit } from "../../lib/glucose";
import type { DiaryEntry } from "../../lib/storage";
import type { CaloriesLeftModel, MacroColumnModel, MicronutrientScore } from "../diaryNutrientPreviewModel";
import type { GlucoseOverview } from "../GlucoseCharts";

/** Where the canvas preview (lib/canvasPreview.ts) draws its Today, Trends, Micros and Train. Each real screen hands over what it
 *  already worked out and passes its normal layout as children. Nothing registers a screen in a normal build, where
 *  CanvasSlot is only a pass-through, so the app renders exactly what it did before. */

type Totals = ReturnType<typeof computeTotals>["totals"];

export interface TodayCanvas {
  date: string;
  /** The day's food, supplements left out. */
  entries: readonly DiaryEntry[];
  getFood: (id: string) => Food | undefined;
  totals: Totals;
  targetKcal: number;
  calories: CaloriesLeftModel;
  macros: readonly MacroColumnModel[];
  score: MicronutrientScore;
  hasEntries: boolean;
  /** Resume, get started and the premium banner. */
  lead: ReactNode;
  /** The real meals, then supplements: edit a portion, swipe to delete, drag between meals. */
  meals: ReactNode;
  /** Supplements alone, for a layout that draws the meals itself. */
  supplements: ReactNode;
  openTrends: () => void;
  openMicros: () => void;
}

/** Today's title, date and Edit. */
export interface TodayTopCanvas {
  /** The copy of Today shown while a finger drags between tabs. */
  preview: boolean;
  editing: boolean;
  onEdit: () => void;
}

/** The top card on Today by itself; everything around it stays the shipped screen. */
export interface TodayCardCanvas {
  date: string;
  /** Calories eaten; null when no food said. */
  eaten: number | null;
  /** Null when the person tracks without a calorie goal. */
  goal: number | null;
  macros: readonly MacroColumnModel[];
  micros: { covered: number; total: number };
  openMicros: () => void;
}

export interface TrendsCanvas {
  /** The copy of Trends shown while a finger drags between tabs. */
  preview: boolean;
  /** The last day shown. */
  date: string;
  history: ReadonlyMap<string, Record<NutrientId, { sum: number | null }>>;
  targetKcal: number;
  targetProtein: number | null;
  /** The daily goals; null when the person tracks without them. */
  goals: Readonly<Record<"energy" | "protein" | "carbohydrates" | "totalFat", number>> | null;
  weight: readonly MergedWeightPoint[];
  imperial: boolean;
  score: MicronutrientScore;
  healthOn: boolean;
  connectHealth: () => void;
  open: (page: "macros" | "micros" | "weight" | "sleep", from: HTMLButtonElement) => void;
  logWeight: (from: HTMLButtonElement) => void;
  /** The shipped squares, each with the card it grows into, and the eight weeks of training against the body. Null when the person removed that part of the app. */
  cards: Readonly<Record<"macros" | "micros" | "weight" | "sleep" | "glucose" | "training", ReactNode>>;
  glucose: GlucoseOverview;
  glucoseUnit: GlucoseUnit;
}

/** The top of the page behind "Score & vitamins". */
export interface MicrosTopCanvas { date: string; score: MicronutrientScore }

/** The muscle map page. `week` is the Monday Train was on. */
export interface MusclesCanvas { week?: string }

export interface CanvasScreens {
  today: ComponentType<TodayCanvas>;
  todayTop: ComponentType<TodayTopCanvas>;
  todayWeek: ComponentType<object>;
  todayCard: ComponentType<TodayCardCanvas>;
  trends: ComponentType<TrendsCanvas>;
  microsTop: ComponentType<MicrosTopCanvas>;
  train: ComponentType<object>;
  muscles: ComponentType<MusclesCanvas>;
}

let screens: Partial<CanvasScreens> = {};
const listeners = new Set<() => void>();
export function showCanvasScreens(next: Partial<CanvasScreens>) {
  screens = next;
  listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

interface SlotProps<K extends keyof CanvasScreens> { screen: K; data: React.ComponentProps<CanvasScreens[K]>; children: ReactNode }

function LiveSlot<K extends keyof CanvasScreens>({ screen, data, children }: SlotProps<K>) {
  const Screen = useSyncExternalStore(subscribe, () => screens[screen]) as ComponentType<object> | undefined;
  return Screen ? <Screen {...data}/> : <>{children}</>;
}
function PassThrough<K extends keyof CanvasScreens>({ children }: SlotProps<K>) { return <>{children}</>; }

export const CanvasSlot = import.meta.env.DEV || import.meta.env.MODE === "canvas-preview" ? LiveSlot : PassThrough;
