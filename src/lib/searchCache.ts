/**
 * Small pieces that keep food search feeling instant: a bounded cache and the
 * rule that stops late online results from moving the rows a person is reading.
 */

/** A map that forgets the entry used longest ago once it is full. */
export class LruMap<V> {
  private readonly entries = new Map<string, V>();

  constructor(private readonly limit: number) {}

  /** The value, marked as just used. */
  get(key: string): V | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: string, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value as string);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

/** How many rows stay where they are when online results merge in: about what shows above the keyboard. */
export const HELD_ROWS = 3;

/**
 * Keep the rows already on screen in their places, so a late online answer
 * merges in below them. A new exact name match still leads: it is the food that
 * was typed. Held rows that no longer match are dropped.
 */
export function holdShownRows<T extends { id: string }>(
  ranked: readonly T[],
  heldIds: readonly string[],
  isExact: (item: T) => boolean,
): T[] {
  const byId = new Map(ranked.map((item) => [item.id, item]));
  const held = heldIds.flatMap((id) => byId.get(id) ?? []);
  if (held.length === 0) return [...ranked];
  const placed = new Set(held.map((item) => item.id));
  const lead: T[] = [];
  for (const item of ranked) {
    if (placed.has(item.id) || !isExact(item)) break;
    lead.push(item);
  }
  for (const item of lead) placed.add(item.id);
  return [...lead, ...held, ...ranked.filter((item) => !placed.has(item.id))];
}
