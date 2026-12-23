/** Sleep effectiveness = sleep efficiency: time asleep / time in bed. */
export type Effectiveness =
  | { known: true; percent: number; word: "Good" | "Fair" | "Low" }
  | { known: false };

/** 85%+ Good, 75-84% Fair, below 75% Low. Returns `known: false` when in-bed
 *  time is missing or impossible: it is never guessed. */
export function sleepEffectiveness(asleepMs: number, inBedMs: number | null | undefined): Effectiveness {
  if (inBedMs == null || !Number.isFinite(inBedMs) || !Number.isFinite(asleepMs)) return { known: false };
  if (inBedMs <= 0 || asleepMs < 0 || asleepMs > inBedMs) return { known: false };
  // The word follows the rounded number on screen, so "85%" never reads "Fair".
  const percent = Math.round((asleepMs / inBedMs) * 100);
  return { known: true, percent, word: percent >= 85 ? "Good" : percent >= 75 ? "Fair" : "Low" };
}
