import type { Budget } from "./limits";

/**
 * The workout exchange shared by the MCP tools, the app's `/api/grants/:id/workout` endpoint and the grant vault.
 *
 * It is deliberately small and device-local in spirit: one summary the person explicitly shares with a connection, and one
 * typed workout waiting for them to review in the app. No diary table, no new database. The values live, encrypted, in the
 * grant's own GrantVault Durable Object and disappear when the grant is revoked.
 */

/** Longest workout text an agent may queue for review. */
export const WORKOUT_TEXT_MAX = 500;

/** Longest shared workout summary the app may store for an agent to read. */
export const WORKOUT_SUMMARY_MAX = 4000;

/** Same shape as log_meal's request_id: 8-64 letters, digits, _ or -. */
export const WORKOUT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function isWorkoutRequestId(value: unknown): value is string {
  return typeof value === "string" && WORKOUT_REQUEST_ID_PATTERN.test(value);
}

/** A workout queued by an agent and waiting for the person to review it in the app. */
export interface WorkoutPending {
  requestId: string;
  text: string;
}

export type WorkoutErrorCode = "grant_revoked" | "storage_error" | "invalid_request" | "invalid_summary";

export type WorkoutSummaryRead = { ok: true; summary: string | null } | { ok: false; code: WorkoutErrorCode };

export type WorkoutSummaryWrite = { ok: true } | { ok: false; code: WorkoutErrorCode };

export type WorkoutPendingRead = { ok: true; pending: WorkoutPending | null } | { ok: false; code: WorkoutErrorCode };

export type WorkoutQueueResult =
  | { ok: false; code: "rate_limited"; budget: Budget }
  | { ok: false; code: "already_reviewed" }
  | { ok: true; state: "queued" | "already_queued"; pending: WorkoutPending }
  | { ok: false; code: "grant_revoked" | "storage_error" | "invalid_request" }
  | { ok: false; code: "pending_exists" | "request_id_reused"; pending: WorkoutPending };

export type WorkoutDiscardResult =
  | { ok: true; discarded: boolean }
  | { ok: false; code: "grant_revoked" | "storage_error" | "invalid_request" }
  | { ok: false; code: "request_id_mismatch"; pending: WorkoutPending };
