import { hashString, hashValue } from "./hash";
import type { DiaryEntry } from "./storage";

/** One account document item per day and meal. Only opaque references travel
 * with the order. The diary still owns the actual rows and their log times. */
export type FoodOrder = { id: string; rows: string[]; updatedAt: string };

export function sanitizeFoodOrders(raw: unknown): FoodOrder[] {
  if (!Array.isArray(raw)) return [];
  const valid = (key: unknown) => typeof key === "string" && /^[a-f0-9]{16}$/.test(key);
  return raw.filter((v) => v && valid(v.id) && Array.isArray(v.rows) && v.rows.every(valid)
    && typeof v.updatedAt === "string" && Number.isFinite(Date.parse(v.updatedAt)))
    .map(({ id, rows, updatedAt }) => ({ id, rows, updatedAt }));
}

// A replacement snapshot has a ~base36 timestamp suffix on other devices
// (sync/adapter.uniqueClientId), but keeps its original local id here.
const rowKey = (id: string) => hashString(id.replace(/(?:~[a-z0-9]{8,}(?:\.\d+)?)+$/, ""));

export function makeFoodOrder(date: string, meal: string, ids: string[]): FoodOrder {
  return { id: hashValue([date, meal]), rows: ids.map(rowKey), updatedAt: new Date().toISOString() };
}

/** Apply the saved permutation only to its surviving members. New logs and
 * arrivals from other meals keep their chronological insertion slots. */
export function orderedFoods(entries: readonly DiaryEntry[], orders?: readonly FoodOrder[]): DiaryEntry[] {
  const rows = [...entries].sort((a, b) => a.addedAt - b.addedAt);
  if (rows.length < 2 || !orders?.length) return rows;
  const key = hashValue([rows[0].date, rows[0].meal]);
  const saved = orders.find((order) => order.id === key);
  if (!saved) return rows;
  const rank = new Map(saved.rows.map((id, i) => [id, i]));
  const positions = rows.map((row) => rank.get(rowKey(row.id)));
  const known = rows.flatMap((row, i) => positions[i] === undefined ? [] : [{ row, rank: positions[i] }]);
  known.sort((a, b) => a.rank - b.rank);
  let next = 0;
  return rows.map((row, i) => positions[i] === undefined ? row : known[next++].row);
}

export function moveFood<T>(rows: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= rows.length || !Number.isInteger(to) || to < 0 || to >= rows.length) return rows;
  const result = rows.slice();
  result.splice(to, 0, ...result.splice(from, 1));
  return result;
}
