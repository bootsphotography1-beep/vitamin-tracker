import { useSyncExternalStore } from "react";
import { addDays } from "../../lib/dates";
import { COSMETIC_LADDER, FULL_STICKER_AT, GROUPS, GROUP_STICKER_AT, TRICK_LADDER, stickerId, type Group, type StickerGroup } from "./catalog";
import { emptyDayRecord, type DayRecord, type MomentPlan } from "./evaluateCompletion";
import type { CosmeticSlot } from "./renderers/svg/accessories";
import { cosmeticSlot } from "./catalog";

/**
 * The device-only ledger: IDs and day keys, never a nutrient value (spec 9.7). Versioned.
 * Earned items are never revoked when an entry is deleted later. Syncing it is a v2 option.
 */
export const LEDGER_KEY = "mike.v7.mascot";
const VERSION = 1;
const DAY_MS = 86_400_000;
export const ITEM_GAP_MS = 10 * 60_000;
export const MAX_ITEMS_PER_DAY = 1;
export const MAX_ITEMS_PER_WEEK = 4;

export interface MascotSettings {
  /** Show buddy on Today. */
  show: boolean;
  /** Buddy reactions: off keeps the buddy still and quiet, with no bubbles. */
  reactions: boolean;
  /** Buddy haptics. */
  haptics: boolean;
  /** Flicked away: hidden until the next day key. */
  hiddenUntilDayKey: string | null;
}

export interface Ledger {
  v: typeof VERSION;
  owned: string[];
  tricks: string[];
  stickers: { id: string; dayKey: string }[];
  equipped: Partial<Record<CosmeticSlot, string>>;
  counters: { goalDays: number; groupDone: Record<Group, number>; fullDays: number; bestLogging: number };
  goalDayKeys: string[];
  celebrated: Record<string, DayRecord>;
  itemDays: string[];
  lastAwardAt: number;
  /** Items not looked at yet: a plain dot, never a count. */
  unseen: string[];
  settings: MascotSettings;
  /** Small one-time notes ("taking a break" copy, the first hello). */
  flags: string[];
}

export function emptyLedger(): Ledger {
  return {
    v: VERSION, owned: [], tricks: [], stickers: [], equipped: {},
    counters: { goalDays: 0, groupDone: { vitamins: 0, minerals: 0, electrolytes: 0 }, fullDays: 0, bestLogging: 0 },
    goalDayKeys: [], celebrated: {}, itemDays: [], lastAwardAt: 0, unseen: [],
    settings: { show: true, reactions: true, haptics: true, hiddenUntilDayKey: null },
    flags: [],
  };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

export function sanitizeLedger(raw: unknown): Ledger {
  const base = emptyLedger();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<Ledger> & Record<string, unknown>;
  if (r.v !== VERSION) return base; // a future version is ignored, never guessed at
  const eq: Ledger["equipped"] = {};
  (["head", "face", "neck", "hand"] as const).forEach((s) => {
    const id = (r.equipped as Record<string, unknown> | undefined)?.[s];
    if (typeof id === "string" && cosmeticSlot(id) === s) eq[s] = id;
  });
  const c = (r.counters ?? {}) as Partial<Ledger["counters"]>;
  const celebrated: Ledger["celebrated"] = {};
  Object.entries((r.celebrated ?? {}) as Record<string, Partial<DayRecord>>).forEach(([k, v]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v) return;
    celebrated[k] = { groups: strings(v.groups).filter((g): g is Group => (GROUPS as readonly string[]).includes(g)), full: v.full === true, moments: num(v.moments), lastMomentAt: num(v.lastMomentAt), headsUp: strings(v.headsUp) as DayRecord["headsUp"] };
  });
  const s = (r.settings ?? {}) as Partial<MascotSettings>;
  return {
    v: VERSION,
    owned: strings(r.owned), tricks: strings(r.tricks),
    stickers: Array.isArray(r.stickers) ? r.stickers.filter((x): x is { id: string; dayKey: string } => !!x && typeof x.id === "string" && typeof x.dayKey === "string") : [],
    equipped: eq,
    counters: { goalDays: num(c.goalDays), groupDone: { vitamins: num(c.groupDone?.vitamins), minerals: num(c.groupDone?.minerals), electrolytes: num(c.groupDone?.electrolytes) }, fullDays: num(c.fullDays), bestLogging: num(c.bestLogging) },
    goalDayKeys: strings(r.goalDayKeys), celebrated,
    itemDays: strings(r.itemDays), lastAwardAt: num(r.lastAwardAt), unseen: strings(r.unseen),
    settings: { show: s.show !== false, reactions: s.reactions !== false, haptics: s.haptics !== false, hiddenUntilDayKey: typeof s.hiddenUntilDayKey === "string" ? s.hiddenUntilDayKey : null },
    flags: strings(r.flags),
  };
}

/** Drop day records older than 60 days. */
export function pruneLedger(l: Ledger, today: string): Ledger {
  const cutoff = addDays(today, -60);
  const celebrated = Object.fromEntries(Object.entries(l.celebrated).filter(([k]) => k >= cutoff));
  return Object.keys(celebrated).length === Object.keys(l.celebrated).length ? l : { ...l, celebrated };
}

export type Award = { kind: "sticker"; id: string } | { kind: "cosmetic"; id: string } | { kind: "trick"; id: string };

function itemCaps(l: Ledger, dayKey: string): { day: boolean; week: boolean } {
  const today = l.itemDays.filter((d) => d === dayKey).length;
  const weekStart = addDays(dayKey, -6);
  const week = l.itemDays.filter((d) => d >= weekStart && d <= dayKey).length;
  return { day: today < MAX_ITEMS_PER_DAY, week: week < MAX_ITEMS_PER_WEEK };
}

/** The cosmetic or trick that is due and not owned yet, in ladder order (oldest rung first). */
function dueItem(l: Ledger, logging: number): Award | null {
  const goal = l.counters.goalDays, full = l.counters.fullDays;
  for (const rung of COSMETIC_LADDER) {
    if (l.owned.includes(rung.id)) continue;
    const have = rung.track === "logging" ? Math.max(logging, l.counters.bestLogging) : rung.track === "goal" ? goal : full;
    if (have >= rung.at) return { kind: "cosmetic", id: rung.id };
  }
  for (const t of TRICK_LADDER) if (!l.tricks.includes(t.id) && goal >= t.at) return { kind: "trick", id: t.id };
  return null;
}

export interface ApplyResult { ledger: Ledger; awards: Award[]; collectionComplete: boolean }

/**
 * Record a played moment. Counters move only for what the plan says may earn. At most one cosmetic or trick per day
 * and four per week (the rest queue for the next qualifying day), one item per 10 minutes, and one sticker per rung.
 */
export function applyMoment(l0: Ledger, plan: MomentPlan, ctx: { dayKey: string; now: number; logging: number }): ApplyResult {
  const { dayKey, now } = ctx;
  let l: Ledger = { ...l0, celebrated: { ...l0.celebrated }, counters: { ...l0.counters, groupDone: { ...l0.counters.groupDone } } };
  const rec = { ...(l.celebrated[dayKey] ?? emptyDayRecord()) };
  const awards: Award[] = [];
  // The moment itself is recorded whatever the earning gates say, so it never replays.
  // A full day means every group is covered too: the full moment stands for all of them, so none replays later.
  if (plan.kind === "full") { rec.full = true; rec.groups = [...GROUPS]; }
  if (plan.kind === "group") { rec.groups = [...new Set([...rec.groups, ...plan.groups])]; rec.moments += 1; rec.lastMomentAt = now; }
  if (plan.kind === "full") rec.lastMomentAt = now;
  rec.headsUp = [...new Set([...rec.headsUp, ...plan.headsUp])];
  l.celebrated[dayKey] = rec;

  const earned = plan.earn.groups.length > 0 || plan.earn.full;
  if (earned && plan.kind !== "none" && plan.kind !== "nod") {
    // Counters (E2 + E3 + E4 + E5 all held).
    if (!l.goalDayKeys.includes(dayKey)) { l.goalDayKeys = [...l.goalDayKeys, dayKey]; l.counters.goalDays += 1; }
    for (const g of plan.earn.groups) {
      l.counters.groupDone[g] += 1;
      const idx = (GROUP_STICKER_AT as readonly number[]).indexOf(l.counters.groupDone[g]);
      if (idx >= 0) awards.push({ kind: "sticker", id: stickerId(g, idx + 1) });
    }
    if (plan.earn.full) {
      l.counters.fullDays += 1;
      const idx = (FULL_STICKER_AT as readonly number[]).indexOf(l.counters.fullDays);
      if (idx >= 0) awards.push({ kind: "sticker", id: stickerId("full", idx + 1) });
    }
    // One cosmetic or trick, if the caps and the 10 minute gap allow it (E6, E7).
    const caps = itemCaps(l, dayKey);
    if (caps.day && caps.week && (!l.lastAwardAt || now - l.lastAwardAt >= ITEM_GAP_MS)) {
      const due = dueItem(l, ctx.logging);
      if (due) { awards.push(due); l.itemDays = [...l.itemDays, dayKey]; l.lastAwardAt = now; }
    }
  }
  awards.forEach((a) => {
    if (a.kind === "sticker") l.stickers = l.stickers.some((s) => s.id === a.id) ? l.stickers : [...l.stickers, { id: a.id, dayKey }];
    if (a.kind === "cosmetic") l.owned = l.owned.includes(a.id) ? l.owned : [...l.owned, a.id];
    if (a.kind === "trick") l.tricks = l.tricks.includes(a.id) ? l.tricks : [...l.tricks, a.id];
    if (!l.unseen.includes(`${a.kind}:${a.id}`)) l.unseen = [...l.unseen, `${a.kind}:${a.id}`];
  });
  return { ledger: l, awards, collectionComplete: collectionComplete(l) };
}

/** Days-logged milestones grant their cosmetic quietly (no moment), under the same daily and weekly caps. */
export function grantLoggingItems(l0: Ledger, ctx: { dayKey: string; now: number; logging: number }): ApplyResult {
  let l = { ...l0, counters: { ...l0.counters } };
  if (ctx.logging > l.counters.bestLogging) l.counters.bestLogging = ctx.logging;
  const awards: Award[] = [];
  const caps = itemCaps(l, ctx.dayKey);
  if (caps.day && caps.week && (!l.lastAwardAt || ctx.now - l.lastAwardAt >= ITEM_GAP_MS)) {
    const due = dueItem(l, ctx.logging);
    if (due && due.kind === "cosmetic" && COSMETIC_LADDER.some((r) => r.id === due.id && r.track === "logging")) {
      l.owned = [...l.owned, due.id]; l.itemDays = [...l.itemDays, ctx.dayKey]; l.lastAwardAt = ctx.now; l.unseen = [...l.unseen, `cosmetic:${due.id}`];
      awards.push(due);
    }
  }
  return { ledger: l, awards, collectionComplete: collectionComplete(l) };
}

export function collectionComplete(l: Ledger): boolean {
  return COSMETIC_LADDER.every((r) => l.owned.includes(r.id)) && TRICK_LADDER.every((t) => l.tricks.includes(t.id));
}

export function equipItem(l: Ledger, id: string | null, slot: CosmeticSlot): Ledger {
  const equipped = { ...l.equipped };
  if (id && l.owned.includes(id) && cosmeticSlot(id) === slot) equipped[slot] = id;
  else delete equipped[slot];
  return { ...l, equipped };
}

export const weekStartKey = (day: string) => addDays(day, -6);
export const msPerDay = DAY_MS;
export type { StickerGroup };

/* ---- store ---- */
let snapshot: Ledger = emptyLedger();
let loaded = false;
const listeners = new Set<() => void>();

function load(): Ledger {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(LEDGER_KEY);
    return raw ? sanitizeLedger(JSON.parse(raw)) : emptyLedger();
  } catch {
    return emptyLedger();
  }
}

export function getLedger(): Ledger {
  if (!loaded) { snapshot = load(); loaded = true; }
  return snapshot;
}

export function setLedger(next: Ledger): void {
  snapshot = next; loaded = true;
  try { window.localStorage.setItem(LEDGER_KEY, JSON.stringify(next)); } catch { /* private mode: holds for this session */ }
  listeners.forEach((l) => l());
}

export function updateLedger(fn: (l: Ledger) => Ledger): void {
  setLedger(fn(getLedger()));
}

export function updateSettings(patch: Partial<MascotSettings>): void {
  updateLedger((l) => ({ ...l, settings: { ...l.settings, ...patch } }));
}

export function resetLedgerForTests(): void { snapshot = emptyLedger(); loaded = true; }

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === LEDGER_KEY) { snapshot = load(); cb(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}

export function useLedger(): Ledger {
  return useSyncExternalStore(subscribe, getLedger, () => emptyLedger());
}
