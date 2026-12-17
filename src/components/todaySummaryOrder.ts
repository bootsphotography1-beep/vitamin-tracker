/**
 * Today summary card: the order of the three top-row slots, left to right
 * (owner, 2026-12-14: calories left, vitamins / minerals / electrolytes in the
 * middle, the score on the right). Reorder this array to move them; nothing
 * else needs to change. Each id must appear exactly once.
 */
export type TodaySummarySlot = "calories" | "micros" | "score";

export const TODAY_SUMMARY_ORDER: readonly TodaySummarySlot[] = ["calories", "micros", "score"];
