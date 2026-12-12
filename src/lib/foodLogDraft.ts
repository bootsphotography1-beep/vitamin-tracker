import { isValidKey } from "./dates";
import { isMealSlot, type DraftRowSnapshot, type ServingBasis } from "./firstMeal";
import type { MealSlot } from "./nutrition";
import type { FoodSearchTab } from "./search";

/* Ordinary food logging — the UNFINISHED log checkpoint (Mike Round 7).
 *
 * This is deliberately NOT the first-meal walkthrough. It is a small
 * snapshot of the search / portion surface a person was actually editing, so
 * a cold relaunch can put them back on the exact step with the exact input —
 * including a past-day or Quick Log destination. Each independently started
 * log gets its OWN stable id: a search checkpoint and the portion it turns
 * into are one session, while a deferred draft started earlier survives a
 * later save or discard. Drafts ride the single `bloom:v1` durable write (see
 * storage.ts), so a failed write leaves the input editable and a successful
 * add clears only its own draft in the transaction that records the entry.
 *
 * No artifact is created by merely opening a screen: a checkpoint is written
 * only from a real edit (query, filter, food choice, amount, unit mode,
 * serving or meal). Raw amount text is kept verbatim — invalid input stays
 * editable and submission stays disabled instead of being silently dropped. */

export type FoodLogStep = "search" | "portion";

/** A fresh, stable identity for an independently started unfinished log.
 *  The same id is kept through search → portion → resume, so an upsert never
 *  turns one session into another. */
export function newFoodLogDraftId(): string {
  return `fld-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export interface FoodLogDraft {
  /** Stable session identity (search → portion → resume keep the same id). */
  id: string;
  /** Which surface the unfinished log is on. */
  step: FoodLogStep;
  /** Raw search query (may be empty or mid-edit). */
  query: string;
  /** Catalogue filter. */
  tab: FoodSearchTab;
  /** Food captured when a result was chosen; null while only searching. */
  food: DraftRowSnapshot | null;
  /** Raw entered amount, kept verbatim so invalid input stays editable. */
  amount: string;
  /** Unit mode of the portion editor. */
  mode: "grams" | "servings";
  /** Selected serving label ("" = custom / grams). */
  servingLabel: string;
  /** Gram weight of one serving, 0 when not in servings mode. */
  servingGrams: number;
  /** Explicit destination meal. */
  meal: MealSlot;
  /** Original destination date (YYYY-MM-DD), never silently shifted. */
  date: string;
  /** True when the destination came from Quick Log (not the Diary day). */
  quickLog: boolean;
  updatedAt: number;
}

/** The portion editor's state needed to restore the exact step. */
export interface RestoredPortion {
  amount: string;
  mode: "grams" | "servings";
  servingLabel: string;
  servingGrams: number;
}

/** A search is dirty only when the person actually typed query text.
 *
 *  Switching between All foods and My foods on a blank search is BROWSING,
 *  not an unfinished log: it must never raise the safe-exit dialog or write a
 *  checkpoint. Once there is real query text (or a chosen food, which moves
 *  the checkpoint to the portion step), the current filter is recorded with
 *  that work and the usual confirmation flow applies. Merely opening the
 *  screen stays clean and exits straight back. */
export function searchIsDirty(query: string): boolean {
  return query.trim().length > 0;
}

/** Rebuild the basis the editor had at checkpoint time, for the resume-card
 *  portion label. A serving mode without a usable serving is grams. */
export function draftBasis(draft: FoodLogDraft): ServingBasis {
  if (draft.mode === "servings" && Number.isFinite(draft.servingGrams) && draft.servingGrams > 0) {
    return { kind: "serving", label: draft.servingLabel || "Serving", grams: draft.servingGrams };
  }
  return { kind: "grams" };
}

/** The gram weight the checkpoint describes, or NaN for invalid input. */
export function draftGrams(draft: FoodLogDraft): number {
  const amount = Number(draft.amount);
  if (!Number.isFinite(amount) || amount <= 0) return NaN;
  const basis = draftBasis(draft);
  return basis.kind === "grams" ? amount : amount * basis.grams;
}

function isValidSnapshot(raw: unknown): raw is DraftRowSnapshot {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<DraftRowSnapshot>;
  return (
    typeof s.foodId === "string" && s.foodId.length > 0 &&
    typeof s.name === "string" &&
    !!s.per100g && typeof s.per100g === "object"
  );
}

/** Structural validation for a stored checkpoint. Invalid parts degrade to
 *  null (a broken snapshot is dropped like a broken saved portion); a wholly
 *  unusable value reads as "no unfinished log". Nothing here ever writes. */
export function sanitizeFoodLogDraft(raw: unknown): FoodLogDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Partial<FoodLogDraft> & Record<string, unknown>;
  if (d.step !== "search" && d.step !== "portion") return null;
  if (typeof d.query !== "string") return null;
  if (d.tab !== "all" && d.tab !== "my" && d.tab !== "meals") return null;
  if (typeof d.amount !== "string") return null;
  if (d.mode !== "grams" && d.mode !== "servings") return null;
  if (typeof d.servingLabel !== "string") return null;
  if (!isMealSlot(d.meal)) return null;
  if (typeof d.date !== "string" || !isValidKey(d.date)) return null;
  const servingGrams = typeof d.servingGrams === "number" && Number.isFinite(d.servingGrams) && d.servingGrams >= 0
    ? d.servingGrams
    : 0;
  const food = isValidSnapshot(d.food) ? d.food : null;
  // A portion step without its food cannot be restored to a usable editor.
  if (d.step === "portion" && !food) return null;
  return {
    // A legacy single-slot payload has no id; give it a stable one so it
    // stays discoverable and resumable exactly as before.
    id: typeof d.id === "string" && d.id.length > 0 ? d.id : "legacy-food-log",
    step: d.step,
    query: d.query,
    tab: d.tab,
    food,
    amount: d.amount,
    mode: d.mode,
    servingLabel: d.servingLabel,
    servingGrams,
    meal: d.meal,
    date: d.date,
    quickLog: Boolean(d.quickLog),
    updatedAt: typeof d.updatedAt === "number" && Number.isFinite(d.updatedAt) ? d.updatedAt : 0,
  };
}

function isSameSemanticDraft(a: FoodLogDraft, b: FoodLogDraft): boolean {
  if (a.step !== b.step || a.meal !== b.meal || a.date !== b.date) return false;
  if (b.step === "portion") {
    return (
      (a.food?.foodId ?? null) === (b.food?.foodId ?? null) &&
      a.amount.trim() === b.amount.trim() &&
      a.mode === b.mode &&
      a.servingLabel === b.servingLabel
    );
  }
  return a.query.trim().toLowerCase() === b.query.trim().toLowerCase();
}

/** Upsert by stable id and drop any OTHER semantically identical draft so
 *  repeated sessions (e.g. searching "Rolled oats" vs "oats" and saving the
 *  same 65 g portion) never spawn duplicate recovery sections on Diary. */
export function upsertFoodLogDraft(drafts: FoodLogDraft[], draft: FoodLogDraft): FoodLogDraft[] {
  const withoutDuplicatePeers = drafts.filter(
    (d) => d.id === draft.id || !isSameSemanticDraft(d, draft),
  );
  if (withoutDuplicatePeers.some((d) => d.id === draft.id)) {
    return withoutDuplicatePeers.map((d) => (d.id === draft.id ? draft : d));
  }
  return [...withoutDuplicatePeers, draft];
}

/** Remove exactly one session. An empty id, or an id not present, is a no-op —
 *  a later save or discard can never clear an unrelated earlier draft. */
export function removeFoodLogDraft(drafts: FoodLogDraft[], id: string | null | undefined): FoodLogDraft[] {
  if (!id) return drafts;
  return drafts.filter((d) => d.id !== id);
}
