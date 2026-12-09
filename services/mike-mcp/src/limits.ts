/** Per-connection usage limits and the budget-check answer. Kept free of `cloudflare:*` imports so the tool handlers
 *  (and scripts/live-check.mts, which runs them under Node) can use them without loading the Durable Object module. */

/** Log calls (writes) per connection per rolling hour. */
export const WRITE_LIMIT_PER_HOUR = 60;

/**
 * Reads per connection per UTC day. A read is a tool call that looks at the diary or the catalogue (search_foods, get_day,
 * get_targets) or a log_meal's replay check. Writes have their own, hourly, limit above.
 */
export const READ_LIMIT_PER_DAY = 300;

/** The answer to a budget check. `retryAfterSec` is 0 when the call may go ahead. */
export interface Budget {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}
