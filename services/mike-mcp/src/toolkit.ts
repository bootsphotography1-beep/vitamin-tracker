/** What every Mike tool needs: its context, result shapes, scope and budget checks, and the day a call is about. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { NutritionProfile } from "./app";
import type { GrantProps, Scope } from "./env";
import { READ_LIMIT_PER_DAY, WRITE_LIMIT_PER_HOUR, type Budget } from "./limits";
import { profileFromDocument } from "./nutrition";
import { SupabaseAuthError } from "./supabase/auth";
import { DbError, type DiaryDb } from "./supabase/rest";
import { daysBetween, isValidDateKey, isValidTimezone, localParts } from "./time";
import type { WorkoutQueueResult, WorkoutSummaryRead } from "./workout";

export interface ToolContext {
  props: GrantProps;
  db: DiaryDb;
  vault: {
    consumeWrite(): Promise<Budget>;
    consumeRead(): Promise<Budget>;
    getWorkoutSummary(): Promise<WorkoutSummaryRead>;
    queueWorkout(args: { requestId: string; text: string }): Promise<WorkoutQueueResult>;
  };
  now(): Date;
  uuid(): string;
}

/* ------------------------------------------------------------------ results */

export function ok(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data };
}
export function fail(error: string, message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }], structuredContent: { error, message, ...extra } };
}

export function describeFailure(error: unknown): CallToolResult {
  if (error instanceof SupabaseAuthError) {
    return fail("reconnect_required", "Mike's sign-in for this connection has expired or was revoked. Ask the person to reconnect the Mike connector in their AI app.");
  }
  if (error instanceof DbError) {
    if (error.status === 401 || error.status === 403) return fail("reconnect_required", "Mike refused this connection's access. Ask the person to reconnect the Mike connector.");
    return fail("storage_error", "Mike could not read or save the diary just now. Nothing was changed that the response does not confirm; try again shortly.");
  }
  console.error("mike-mcp tool error", error instanceof Error ? error.name : "unknown");
  return fail("internal_error", "Something went wrong inside Mike. Nothing was logged; try again.");
}

export function needScope(ctx: ToolContext, scope: Scope): CallToolResult | null {
  return ctx.props.scopes.includes(scope)
    ? null
    : fail("insufficient_scope", `This connection was not granted "${scope}". The person must reconnect Mike and allow it.`, { required_scope: scope });
}

/** How long to wait, in words an agent can pass on to the person. */
const waitInWords = (seconds: number) => (seconds < 120 ? `${seconds} second(s)` : `${Math.ceil(seconds / 60)} minute(s)`);

/**
 * The structured rate-limit result. `retry_after` is in seconds; `scope` says which limit was reached. The agent must stop
 * and tell the person, then wait `retry_after` seconds before any further call (see the server instructions, rule 9).
 */
export function rateLimited(scope: "writes" | "reads", budget: Budget, message: string): CallToolResult {
  return fail("rate_limited", message, { scope, retry_after: budget.retryAfterSec });
}

export async function needWriteBudget(ctx: ToolContext): Promise<CallToolResult | null> {
  return writeLimitError(await ctx.vault.consumeWrite());
}

export function writeLimitError(budget: Budget): CallToolResult | null {
  return budget.ok
    ? null
    : rateLimited("writes", budget, `Too many changes from this connection (limit ${WRITE_LIMIT_PER_HOUR} per hour). Stop, tell the person, and try again in about ${waitInWords(budget.retryAfterSec)}.`);
}

/** Every tool that reads the diary or the catalogue spends a read. Resets at 00:00 UTC. */
export async function needReadBudget(ctx: ToolContext): Promise<CallToolResult | null> {
  const budget = await ctx.vault.consumeRead();
  return budget.ok
    ? null
    : rateLimited("reads", budget, `Too many reads from this connection today (limit ${READ_LIMIT_PER_DAY}). Stop, tell the person, and try again in about ${waitInWords(budget.retryAfterSec)}.`);
}

/* ------------------------------------------------------------------ shared helpers */

export interface DayRef {
  date: string;
  timezone: string;
}

export async function resolveDay(ctx: ToolContext, input: { date?: string; timezone?: string }): Promise<DayRef | CallToolResult> {
  let timezone = input.timezone;
  if (timezone !== undefined && !isValidTimezone(timezone)) return fail("invalid_timezone", `"${timezone.slice(0, 40)}" is not an IANA time zone such as "America/New_York".`);
  timezone ??= (await ctx.db.latestTimezone()) ?? "UTC";
  if (!isValidTimezone(timezone)) timezone = "UTC";
  const today = localParts(ctx.now(), timezone).date;
  const date = input.date ?? today;
  if (!isValidDateKey(date)) return fail("invalid_date", "date must be a real calendar date written YYYY-MM-DD.");
  const ahead = daysBetween(today, date);
  if (ahead > 1) return fail("invalid_date", "That date is in the future. Mike only logs food that has been eaten.");
  if (ahead < -366) return fail("invalid_date", "That date is more than a year ago. Ask the person to add it in the Mike app.");
  return { date, timezone };
}

export const isDayRef = (v: DayRef | CallToolResult): v is DayRef => "timezone" in v;

export async function loadProfile(ctx: ToolContext): Promise<NutritionProfile | undefined> {
  try {
    return profileFromDocument(await ctx.db.getProfileDocument());
  } catch {
    return undefined; // table missing or unreadable: general values, said honestly in the response
  }
}

/** Runs a tool body and turns any failure into a plain answer. */
export async function track<T>(fn: () => Promise<T>): Promise<T | CallToolResult> {
  try {
    return await fn();
  } catch (error) {
    return describeFailure(error);
  }
}
