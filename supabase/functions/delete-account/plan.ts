/** Pure deletion plan for the `delete-account` Edge Function.
 *
 *  Everything here is database-agnostic: the function (and the unit tests)
 *  hand in a `DeletionDb`, so the ORDER of operations, the tolerance for tables
 *  that are not deployed yet, the idempotency rules and the "caller comes from
 *  the verified token only" rule are all testable with a fake client.
 *
 *  Account identity comes from `db.getUser(jwt)` ONLY. This module never sees
 *  the request body (the optional Apple code is handled by index.ts / apple.ts).
 */

export type OwnedAction =
  /** Hard-delete every row the user owns. */
  | "delete"
  /** Keep the row, drop the link to the user (set the column to null). */
  | "detach";

export interface OwnedTable {
  table: string;
  /** The column that holds the owner's auth.users id. */
  column: string;
  action: OwnedAction;
  /** Why this table is handled the way it is (kept next to the code, reviewed with it). */
  why: string;
}

/** Every table in `supabase/migrations/` that links a row to `auth.users`, in the
 *  order they are cleared: children before parents, so no step depends on the
 *  database's `on delete cascade` to succeed. (Cascade still runs when the auth
 *  user is removed and is the safety net, not the plan.)
 *
 *  `account_deletion_jobs` is deliberately absent: it references auth.users with
 *  `on delete cascade`, so it is removed with the user. It is used for status only
 *  (see `DeletionDb.beginJob` / `failJob`). If a table does not exist where the
 *  function runs, its step is skipped, never an error (index.ts `isMissingTable`:
 *  PGRST205 / PGRST200 / 42P01); this plan claims nothing about where any
 *  migration is applied.
 *
 *  A test (`tests/delete-account-plan.test.ts`) reads every migration and fails if
 *  a new `references auth.users` column appears that is not listed here. */
export const OWNED_TABLES: readonly OwnedTable[] = [
  // 005 · meal reminders (owner -> schedule -> meal -> occurrence -> outbox -> attempts)
  { table: "reminder_outbox_attempts", column: "owner_id", action: "delete", why: "delivery attempts of the user's reminders" },
  { table: "reminder_occurrence_actions", column: "owner_id", action: "delete", why: "the user's taps on reminders" },
  { table: "reminder_outbox", column: "owner_id", action: "delete", why: "queued reminder deliveries" },
  { table: "reminder_occurrences", column: "owner_id", action: "delete", why: "planned reminder occurrences" },
  { table: "reminder_meals", column: "owner_id", action: "delete", why: "the user's meal schedule" },
  { table: "reminder_plans", column: "owner_id", action: "delete", why: "reminder plans" },
  { table: "reminder_schedules", column: "owner_id", action: "delete", why: "reminder schedules (bedtime, timezone)" },
  { table: "reminder_preferences", column: "owner_id", action: "delete", why: "reminder consent and preferences" },
  // 008 · account documents (held migration from ticket D1; skipped while it is not applied)
  { table: "account_documents", column: "owner_id", action: "delete", why: "synced profile, diet preferences, custom recipes and saved portions" },
  // 202612060001 · shadow-food suggestions pushed by Blood Buddy (names only; no children).
  // Missing-table handling is mechanical and claims nothing about where any migration is
  // applied: index.ts `isMissingTable` maps a PostgREST 404/400 carrying PGRST205 (schema
  // cache), PGRST200 or 42P01 (relation does not exist) to { status: "missing" }, and
  // runAccountDeletion records the table in `skipped` and continues — a missing table
  // never fails the run and never blocks the auth-user delete. The step stays in the
  // plan so these rows are deleted whenever the table exists.
  { table: "food_suggestions", column: "owner_id", action: "delete", why: "shadow-food suggestions Blood Buddy pushed for the user (food names and search terms only)" },
  // 002 · diary
  // 202612190001 · Coach chat memory (rolling summary, last turns, compact profile)
  { table: "coach_memory", column: "user_id", action: "delete", why: "Coach chat memory: summary, recent turns and profile" },
  // 20261220220944 · server-side Premium entitlements (written by the service role only)
  { table: "user_entitlements", column: "user_id", action: "delete", why: "the user's Premium entitlement rows (grandfathered, RevenueCat or manual grants)" },
  // 20261222010000 · opt-in account copy of workouts. The switch goes first: without it the table refuses new rows,
  // so a device that is still open can't add one behind the delete.
  { table: "workout_sync", column: "owner_id", action: "delete", why: "the \"Save workouts to your account\" switch" },
  { table: "active_workouts", column: "owner_id", action: "delete", why: "active workout, sets and notes (health data)" },
  { table: "workout_items", column: "owner_id", action: "delete", why: "saved workouts, routines and custom exercises (health data)" },
  // 20261220230000 · rolling window for the cloud voice/describe parsers
  { table: "voice_log_quota", column: "owner_id", action: "delete", why: "timestamps of the user's recent cloud parses, kept for rate limiting" },
  { table: "diary_day_totals", column: "owner_id", action: "delete", why: "per-day nutrient totals" },
  { table: "recommendation_responses", column: "owner_id", action: "delete", why: "coaching responses tied to the user's days" },
  { table: "diary_entries", column: "owner_id", action: "delete", why: "logged foods (health data)" },
  { table: "custom_foods", column: "owner_id", action: "delete", why: "foods the user created" },
  { table: "custom_food_verifications", column: "owner_id", action: "delete", why: "private food verification snapshots" },
  { table: "food_verification_blocks", column: "owner_id", action: "delete", why: "service-managed verification abuse blocks" },
  { table: "diary_days", column: "owner_id", action: "delete", why: "diary days" },
  { table: "guest_migrations", column: "user_id", action: "delete", why: "guest-to-account import ledger" },
  { table: "consents", column: "user_id", action: "delete", why: "consent records" },
  { table: "preferences", column: "user_id", action: "delete", why: "diet and nutrient preferences" },
  { table: "profiles", column: "id", action: "delete", why: "profile row (its id IS the auth user id)" },
  // 007 · crowdsourced barcode labels
  {
    table: "barcode_label_submissions",
    column: "submitted_by",
    action: "detach",
    why:
      "a packaged product's public nutrition-label facts, not the user's data; the policy is already `on delete set null`, so the link to the user is removed and the label data is kept for the shared catalogue",
  },
  // 20261220220944 · sanitized crash diagnostics
  {
    table: "crash_reports",
    column: "user_id",
    action: "detach",
    why:
      "app stability diagnostics scrubbed on the device (no emails, tokens, food, health or GLP-1 values). The FK is `on delete set null`, so the link to the user is removed and the anonymous crash row stays for triage",
  },
  // 002 · audit
  {
    table: "audit_log",
    column: "actor_id",
    action: "detach",
    why:
      "operator/security trail (e.g. who promoted a reviewed education entry); it carries no health payloads by schema rule. The FK is `on delete set null`, so the actor link is removed (anonymised) and the trail stays intact",
  },
];

/** Lower-case hex SHA-256, shortened: an opaque correlation id for logs. */
export async function correlationId(userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`delete-account:${userId}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 6)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export type UserLookup =
  | { kind: "user"; id: string; /** Apple `sub` values of the user's Apple identities (for the revoke check). */ appleSubjects?: string[] }
  /** The token is genuine but its user no longer exists (already deleted). */
  | { kind: "gone" }
  /** Missing, malformed, forged or expired token. */
  | { kind: "unauthorized" }
  /** The auth service could not be reached or failed. */
  | { kind: "error" };

export type StepOutcome =
  | { status: "ok" }
  /** The table does not exist remotely (migration not applied). */
  | { status: "missing" }
  | { status: "error"; code: string };

export interface DeletionDb {
  /** Verify the bearer token with the auth service and return its user. */
  getUser(jwt: string): Promise<UserLookup>;
  deleteRows(table: string, column: string, userId: string): Promise<StepOutcome>;
  detachRows(table: string, column: string, userId: string): Promise<StepOutcome>;
  /** Record that a deletion is running. Best effort: a failure here never blocks deletion. */
  beginJob(userId: string): Promise<void>;
  /** Record a short error code (never PII). Best effort. */
  failJob(userId: string, code: string): Promise<void>;
  /** Hard-delete the auth user. A user that is already gone counts as success. */
  deleteAuthUser(userId: string): Promise<{ status: "ok" | "not_found" } | { status: "error"; code: string }>;
}

export type DeletionResult =
  | {
      ok: true;
      status: "deleted" | "already_deleted";
      cleared: string[];
      skipped: string[];
    }
  | { ok: false; error: "unauthorized" }
  | { ok: false; error: "auth_unavailable" }
  /** Some data was removed but the account still exists: the caller should retry. */
  | { ok: false; error: "partial_failure"; failedStep: string; cleared: string[]; skipped: string[] }
  /** The auth user could not be removed after every table was cleared. */
  | { ok: false; error: "auth_delete_failed"; cleared: string[]; skipped: string[] };

export interface RunOptions {
  log?: (message: string, fields: Record<string, unknown>) => void;
}

/** Verify the caller, clear every owned table, then delete the auth user LAST.
 *
 *  Idempotency:
 *   - every step is a "delete where owner = me" / "null where owner = me", so
 *     running it again after a partial failure simply continues;
 *   - once the auth user is gone, a repeat call with the same still-unexpired
 *     token finds the user `gone` and reports `already_deleted` (success);
 *   - `account_deletion_jobs` disappears with the user (cascade), so it can only
 *     carry state BETWEEN a failed attempt and its retry, which is exactly when
 *     it is needed. */
export async function runAccountDeletion(
  jwt: string,
  db: DeletionDb,
  options: RunOptions = {},
): Promise<DeletionResult> {
  const log = options.log ?? (() => {});

  const found = await db.getUser(jwt);
  if (found.kind === "unauthorized") return { ok: false, error: "unauthorized" };
  if (found.kind === "error") return { ok: false, error: "auth_unavailable" };
  if (found.kind === "gone") return { ok: true, status: "already_deleted", cleared: [], skipped: [] };

  const userId = found.id;
  const cid = await correlationId(userId);
  const cleared: string[] = [];
  const skipped: string[] = [];

  await db.beginJob(userId).catch(() => {});
  log("delete-account started", { cid });

  for (const step of OWNED_TABLES) {
    const outcome =
      step.action === "delete"
        ? await db.deleteRows(step.table, step.column, userId)
        : await db.detachRows(step.table, step.column, userId);
    if (outcome.status === "ok") {
      cleared.push(step.table);
    } else if (outcome.status === "missing") {
      skipped.push(step.table);
    } else {
      const code = `${step.table}:${outcome.code}`;
      await db.failJob(userId, code).catch(() => {});
      log("delete-account step failed", { cid, step: step.table, code: outcome.code });
      return { ok: false, error: "partial_failure", failedStep: step.table, cleared, skipped };
    }
  }

  const removed = await db.deleteAuthUser(userId);
  if (removed.status === "error") {
    await db.failJob(userId, `auth_user:${removed.code}`).catch(() => {});
    log("delete-account auth delete failed", { cid, code: removed.code });
    return { ok: false, error: "auth_delete_failed", cleared, skipped };
  }

  log("delete-account completed", { cid, cleared: cleared.length, skipped: skipped.length });
  return { ok: true, status: "deleted", cleared, skipped };
}
