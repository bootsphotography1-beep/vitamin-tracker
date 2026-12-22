/** Water, logged from Today's Hydration widget.
 *
 *  Amounts are stored in whole millilitres and shown in the person's unit, so
 *  switching between oz and mL never changes what was logged. One log per
 *  signed-in person, on this device only (it is not part of the sync documents).
 *
 *  Apple Health sits behind this store: every add and every undo is announced
 *  on HYDRATION_LOG_EVENT, and appleHealthWater.ts mirrors it. Logging never
 *  waits for Health and never fails because of it.
 *
 *  Privacy: amounts are never sent to analytics. */

import { useEffect, useState } from "react";
import { addDays, isValidKey, todayKey } from "./dates";
import { appRegion } from "./region";
import { todayWidgetsOwner, TODAY_WIDGETS_EVENT } from "./todayWidgets";

export type WaterUnit = "oz" | "ml";

export interface WaterEntry {
  readonly id: string;
  /** The diary day it counts towards. */
  readonly date: string;
  readonly ml: number;
  /** When it was logged, epoch ms. */
  readonly at: number;
}

export interface HydrationState {
  readonly unit: WaterUnit;
  readonly goalMl: number;
  readonly entries: readonly WaterEntry[];
}

export type HydrationLogDetail =
  | { readonly type: "add"; readonly entry: WaterEntry }
  | { readonly type: "remove"; readonly entry: WaterEntry };

export const HYDRATION_EVENT = "mike:hydration-changed";
/** One CustomEvent<HydrationLogDetail> per add or remove, for the Health mirror. */
export const HYDRATION_LOG_EVENT = "mike:hydration-log";
const KEY_PREFIX = "mike:hydration:v1";
const KEEP_DAYS = 400;

export const ML_PER_OZ = 29.5735;
/** A day's goal stays between a glass and a very large day. */
export const GOAL_BOUNDS_ML = { min: 250, max: 6000 } as const;
const MAX_ENTRY_ML = 3000;

const DEFAULT_GOAL_ML: Record<WaterUnit, number> = { oz: Math.round(64 * ML_PER_OZ), ml: 2000 };
const QUICK_ADD: Record<WaterUnit, readonly number[]> = { oz: [8, 12, 16], ml: [250, 350, 500] };
const GOAL_STEP: Record<WaterUnit, number> = { oz: 8, ml: 250 };

export function toMl(amount: number, unit: WaterUnit): number {
  return Math.round(unit === "oz" ? amount * ML_PER_OZ : amount);
}

/** Whole ounces or millilitres, as shown. */
export function fromMl(ml: number, unit: WaterUnit): number {
  return Math.round(unit === "oz" ? ml / ML_PER_OZ : ml);
}

/** The one-tap amounts, in the shown unit. */
export function quickAmounts(unit: WaterUnit): readonly number[] {
  return QUICK_ADD[unit];
}

/** Fluid ounces where the US customary system is in use, millilitres elsewhere. */
export function defaultWaterUnit(region: string = appRegion()): WaterUnit {
  return region === "US" || region === "LR" ? "oz" : "ml";
}

// ---------- storage ----------

const memory = new Map<string, HydrationState>();

export function hydrationKey(owner: string = todayWidgetsOwner()): string {
  return `${KEY_PREFIX}:${owner}`;
}

function clampGoal(ml: number): number {
  return Math.min(GOAL_BOUNDS_ML.max, Math.max(GOAL_BOUNDS_ML.min, Math.round(ml)));
}

function cleanEntry(raw: unknown): WaterEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const { id, date, ml, at } = raw as Record<string, unknown>;
  if (typeof id !== "string" || !id || typeof date !== "string" || !isValidKey(date)) return null;
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0 || ml > MAX_ENTRY_ML) return null;
  return { id, date, ml: Math.round(ml), at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
}

export function sanitizeHydration(raw: unknown): HydrationState {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const unit = o.unit === "oz" || o.unit === "ml" ? o.unit : defaultWaterUnit();
  const goalMl = typeof o.goalMl === "number" && Number.isFinite(o.goalMl) ? clampGoal(o.goalMl) : DEFAULT_GOAL_ML[unit];
  const seen = new Set<string>();
  const entries = (Array.isArray(o.entries) ? o.entries : []).flatMap((item) => {
    const entry = cleanEntry(item);
    if (!entry || seen.has(entry.id)) return [];
    seen.add(entry.id);
    return [entry];
  });
  return { unit, goalMl, entries };
}

export function loadHydration(owner?: string): HydrationState {
  const key = hydrationKey(owner);
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) return sanitizeHydration(JSON.parse(raw));
  } catch {
    // Blocked or damaged storage: this session's copy still works.
  }
  return memory.get(key) ?? sanitizeHydration(null);
}

function save(next: HydrationState): void {
  const key = hydrationKey();
  memory.set(key, next);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Kept in memory for this session.
  }
  window.dispatchEvent(new Event(HYDRATION_EVENT));
}

// ---------- actions ----------

function announce(detail: HydrationLogDetail): void {
  window.dispatchEvent(new CustomEvent<HydrationLogDetail>(HYDRATION_LOG_EVENT, { detail }));
}

export function addWater(ml: number, date: string = todayKey(), options: { id?: string; at?: number } = {}): WaterEntry | null {
  const entry = cleanEntry({ id: options.id ?? crypto.randomUUID(), date, ml, at: options.at ?? Date.now() });
  const state = loadHydration();
  if (!entry || state.entries.some((e) => e.id === entry.id)) return null;
  const oldest = addDays(todayKey(), -KEEP_DAYS);
  save({ ...state, entries: [...state.entries.filter((e) => e.date >= oldest), entry] });
  announce({ type: "add", entry });
  return entry;
}

/** Takes one log back (Undo). Returns what was removed. */
export function removeWater(id: string): WaterEntry | null {
  const state = loadHydration();
  const entry = state.entries.find((e) => e.id === id);
  if (!entry) return null;
  save({ ...state, entries: state.entries.filter((e) => e.id !== id) });
  announce({ type: "remove", entry });
  return entry;
}

export function setWaterGoal(ml: number): void {
  if (!Number.isFinite(ml)) return;
  save({ ...loadHydration(), goalMl: clampGoal(ml) });
}

/** One step up or down in the shown unit, landing on a round number. */
export function stepWaterGoal(delta: -1 | 1): void {
  const { goalMl, unit } = loadHydration();
  const step = GOAL_STEP[unit];
  const shown = fromMl(goalMl, unit);
  const next = delta > 0 ? (Math.floor(shown / step) + 1) * step : (Math.ceil(shown / step) - 1) * step;
  setWaterGoal(toMl(next, unit));
}

/** A goal nobody has changed follows the unit to that unit's round default. */
export function setWaterUnit(unit: WaterUnit): void {
  const state = loadHydration();
  if (state.unit === unit) return;
  const untouched = state.goalMl === DEFAULT_GOAL_ML[state.unit];
  save({ ...state, unit, goalMl: untouched ? DEFAULT_GOAL_ML[unit] : state.goalMl });
}

// ---------- a day ----------

export interface HydrationDay {
  readonly unit: WaterUnit;
  readonly totalMl: number;
  readonly goalMl: number;
  /** In the shown unit, rounded once from the total. */
  readonly total: number;
  readonly goal: number;
  /** 0 to 1. */
  readonly fill: number;
  readonly complete: boolean;
  /** Oldest first. */
  readonly entries: readonly WaterEntry[];
}

export function hydrationDay(state: HydrationState, date: string): HydrationDay {
  const entries = state.entries.filter((e) => e.date === date).sort((a, b) => a.at - b.at);
  const totalMl = entries.reduce((sum, e) => sum + e.ml, 0);
  const total = fromMl(totalMl, state.unit);
  const goal = fromMl(state.goalMl, state.unit);
  // Eight 8 oz taps are 64 oz on screen, so they meet a 64 oz goal whatever the millilitres round to.
  const complete = total >= goal;
  return { unit: state.unit, totalMl, goalMl: state.goalMl, total, goal, entries, complete, fill: complete ? 1 : Math.max(0, totalMl / state.goalMl) };
}

/** The live water log. Follows other tabs, other screens and a change of account. */
export function useHydration(): HydrationState {
  const [state, setState] = useState(() => loadHydration());
  useEffect(() => {
    const refresh = () => setState(loadHydration());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(KEY_PREFIX)) refresh();
    };
    refresh();
    const events = [HYDRATION_EVENT, TODAY_WIDGETS_EVENT];
    events.forEach((name) => window.addEventListener(name, refresh));
    window.addEventListener("storage", onStorage);
    return () => {
      events.forEach((name) => window.removeEventListener(name, refresh));
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return state;
}

export function resetHydrationForTests(): void {
  memory.clear();
}
