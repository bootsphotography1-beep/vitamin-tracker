import type { Food } from "../data/foodTypes";
import {
  deleteAppleHealthMealEntry,
  isAppleHealthMealWriteEnabled,
  writeAppleHealthMealEntry,
} from "./appleHealth";
import type { DiaryEntry } from "./storage";

export interface DiaryHealthDiff {
  added: DiaryEntry[];
  updated: DiaryEntry[];
  removedIds: string[];
}

// Keep separate React diary commits in the same order as their native writes.
// The bridge stays off the save path, and a failed diff must not poison later work.
let diarySyncQueue: Promise<void> = Promise.resolve();

function diaryEntryChanged(prev: DiaryEntry, next: DiaryEntry): boolean {
  return (
    prev.grams !== next.grams ||
    prev.foodId !== next.foodId ||
    prev.name !== next.name ||
    prev.date !== next.date ||
    prev.meal !== next.meal ||
    prev.addedAt !== next.addedAt
  );
}

/** Pure diff of previous vs next diary entries for Apple Health write sync. */
export function diffDiaryForAppleHealth(
  prevDiary: readonly DiaryEntry[],
  nextDiary: readonly DiaryEntry[],
): DiaryHealthDiff {
  const prevById = new Map<string, DiaryEntry>(prevDiary.map((e) => [e.id, e]));
  const nextById = new Map<string, DiaryEntry>(nextDiary.map((e) => [e.id, e]));

  const added: DiaryEntry[] = [];
  const updated: DiaryEntry[] = [];
  const removedIds: string[] = [];

  for (const entry of nextDiary) {
    const prev = prevById.get(entry.id);
    if (!prev) {
      added.push(entry);
    } else if (diaryEntryChanged(prev, entry)) {
      updated.push(entry);
    }
  }

  for (const prev of prevDiary) {
    if (!nextById.has(prev.id)) {
      removedIds.push(prev.id);
    }
  }

  return { added, updated, removedIds };
}

/** Mirror a diary diff to Apple Health when meal writing is enabled. Never throws. */
export async function syncDiaryDiffToAppleHealth(
  diff: DiaryHealthDiff,
  getFood: (id: string) => Food | undefined,
): Promise<void> {
  if (!isAppleHealthMealWriteEnabled()) return;

  const sync = diarySyncQueue.then(() => syncDiaryDiff(diff, getFood));
  diarySyncQueue = sync.catch(() => undefined);
  await sync.catch(() => undefined);
}

async function syncDiaryDiff(
  diff: DiaryHealthDiff,
  getFood: (id: string) => Food | undefined,
): Promise<void> {
  for (const entry of diff.added) {
    await writeAppleHealthMealEntry(entry, getFood(entry.foodId));
  }
  for (const entry of diff.updated) {
    await writeAppleHealthMealEntry(entry, getFood(entry.foodId));
  }
  for (const entryId of diff.removedIds) {
    await deleteAppleHealthMealEntry(entryId);
  }
}
