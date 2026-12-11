/**
 * Scores the food search against tests/fixtures/search-intent-queries.json.
 *
 * Shared by the vitest check (tests/search-intent.test.ts) and the command
 * line report (scripts/search-intent-eval.ts), so both read the fixture the
 * same way. The search function is passed in, which lets the same fixture be
 * run against an older ranking from another checkout.
 */
import type { Food } from "../src/data/foodTypes";

export interface FixtureFood {
  id: string;
  name: string;
}

export interface FixtureQuery {
  q: string;
  why: string;
  heldOut?: boolean;
  ambiguous?: boolean;
  top1: FixtureFood[];
  top3?: FixtureFood[];
}

export interface IntentFixture {
  version: number;
  queries: FixtureQuery[];
  history: {
    frequency: Record<string, number>;
    favourites: string[];
    overrides: Record<string, FixtureFood[]>;
  };
}

/** The options the search accepts. Older rankings ignore what they do not know. */
export interface EvalSearchOptions {
  frequency?: ReadonlyMap<string, number>;
  usual?: ReadonlyMap<string, number>;
  favourites?: ReadonlySet<string>;
}

export type SearchFn = (
  foods: Food[],
  query: string,
  tab: "all" | "my",
  options?: EvalSearchOptions,
) => Food[];

export interface QueryOutcome {
  q: string;
  heldOut: boolean;
  ambiguous: boolean;
  top1Hit: boolean;
  top3Hit: boolean;
  /** The first three results, as id and name. */
  got: FixtureFood[];
  /** Where the first acceptable top-1 answer ranked (1-based), or null. */
  rank: number | null;
}

export interface EvalSummary {
  n: number;
  top1: number;
  top3: number;
}

export interface EvalReport {
  outcomes: QueryOutcome[];
  all: EvalSummary;
  tuning: EvalSummary;
  heldOut: EvalSummary;
}

function summarize(outcomes: QueryOutcome[]): EvalSummary {
  const n = outcomes.length;
  if (n === 0) return { n, top1: 0, top3: 0 };
  return {
    n,
    top1: outcomes.filter((o) => o.top1Hit).length / n,
    top3: outcomes.filter((o) => o.top3Hit).length / n,
  };
}

/** Run every fixture query and score the first three results. */
export function evaluateIntent(
  search: SearchFn,
  catalog: Food[],
  fixture: IntentFixture,
  withHistory = false,
): EvalReport {
  const options: EvalSearchOptions | undefined = withHistory
    ? {
        frequency: new Map(Object.entries(fixture.history.frequency)),
        favourites: new Set(fixture.history.favourites),
      }
    : undefined;
  const outcomes = fixture.queries.map((query): QueryOutcome => {
    const override = withHistory ? fixture.history.overrides[query.q] : undefined;
    const top1 = new Set((override ?? query.top1).map((food) => food.id));
    const acceptable = new Set([...top1, ...(query.top3 ?? []).map((food) => food.id), ...query.top1.map((f) => f.id)]);
    const results = search(catalog, query.q, "all", options);
    const firstThree = results.slice(0, 3);
    const rankIndex = results.findIndex((food) => top1.has(food.id));
    return {
      q: query.q,
      heldOut: Boolean(query.heldOut),
      ambiguous: Boolean(query.ambiguous),
      top1Hit: firstThree.length > 0 && top1.has(firstThree[0].id),
      top3Hit: firstThree.some((food) => acceptable.has(food.id)),
      got: firstThree.map((food) => ({ id: food.id, name: food.name })),
      rank: rankIndex === -1 ? null : rankIndex + 1,
    };
  });
  return {
    outcomes,
    all: summarize(outcomes),
    tuning: summarize(outcomes.filter((o) => !o.heldOut)),
    heldOut: summarize(outcomes.filter((o) => o.heldOut)),
  };
}

/** Every prefix of every fixture query, as typed one key at a time. */
export function keystrokes(fixture: IntentFixture): string[] {
  const out: string[] = [];
  for (const query of fixture.queries) {
    for (let i = 1; i <= query.q.length; i += 1) out.push(query.q.slice(0, i));
  }
  return out;
}

export interface TimingReport {
  /** The first search, which also builds the per-food index. */
  coldMs: number;
  keystrokes: number;
  medianMs: number;
  p90Ms: number;
  p99Ms: number;
  maxMs: number;
}

/** Time one search per keystroke over the whole catalogue. */
export function timeKeystrokes(search: SearchFn, catalog: Food[], fixture: IntentFixture): TimingReport {
  const now = () => performance.now();
  const start = now();
  search(catalog, "gre", "all");
  const coldMs = now() - start;
  const times: number[] = [];
  for (const typed of keystrokes(fixture)) {
    const t = now();
    search(catalog, typed, "all");
    times.push(now() - t);
  }
  times.sort((a, b) => a - b);
  const at = (p: number) => times[Math.min(times.length - 1, Math.floor(p * times.length))];
  return {
    coldMs,
    keystrokes: times.length,
    medianMs: at(0.5),
    p90Ms: at(0.9),
    p99Ms: at(0.99),
    maxMs: times[times.length - 1],
  };
}
