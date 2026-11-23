# Bloom · meal-reminder contracts (backend scaffold)

**Status:** scaffold. Types + pure logic + a local SQL migration that has
**never been executed against PostgreSQL** (no container runtime on this
machine). No hosted API, no auth wiring, no push provider, no live delivery
worker, no production readiness of any kind.

**Date prepared:** 2026-11-16.
**Applies to:** this repository at its current commit.
**Companions:** [`meal-reminder-system-plan.md`](meal-reminder-system-plan.md)
(the approved architecture plan) · [`../design/v5/README.md`](../design/v5/README.md)
(the binding v5 decisions) · [`../research/meal-reminders-and-supplement-timing.md`](../research/meal-reminders-and-supplement-timing.md)
(evidence) · [`SETUP.md`](SETUP.md) and
[`food-data-and-barcodes.md`](food-data-and-barcodes.md) (owner setup path) ·
[`meal-reminder-contracts.md`](meal-reminder-contracts.md) (this file) ·
[`food-lookup-contracts.md`](food-lookup-contracts.md) (the food/barcode
counterpart).

---

## 1. What exists, and what does not

### Exists

| Thing | Where | State |
| --- | --- | --- |
| Reminder domain types | `backend/types/index.ts` (additive section) | Written, type-checked |
| Planner, DST resolver, outbox state machine, validation, education registry | `backend/reminders/*` | Written, unit-tested (101 tests) |
| Local SQL migration for the reminder tables | `supabase/migrations/202611160005_meal_reminders.sql` | **Written, NEVER EXECUTED** |
| pgTAP tenant-isolation cases for the new tables | `supabase/tests/rls_meal_reminders.sql` | **Written, NEVER EXECUTED** |
| Unit tests for the pure logic | `tests/backend/reminder-contracts.test.ts` | Executed, passing |

### Does not exist

- No Edge Function, no dispatcher, no cron job, no push worker.
- No `supabase/functions/` directory.
- No hosted Supabase project, no key, no migration applied anywhere.
- No transport beyond the `preview_only` capability recorded in the plan.
- No camera, no barcode UI, no provider key.
- Nothing here is proven against PostgreSQL. The RLS assertions are written
  but unrun; see [`testing.md`](testing.md).

---

## 2. The type contracts

### 2.1 Canonical contracts — `backend/types/index.ts`

Additive only; no existing declaration was changed. Consumers: the modules in
`backend/reminders/` and `backend/food-data/`.

| Export | Purpose |
| --- | --- |
| `ReminderRole` | `"breakfast" \| "lunch" \| "dinner" \| "snacks"` — a user-chosen label, never inferred |
| `ReminderMeal` | `id`, `scheduleId`, `name`, `role?`, `localTime` (`"HH:mm"`), `dayOffset` (`0 \| 1`), `sortOrder`, `enabled` |
| `ReminderSchedule` | `id`, `ownerId`, `timezone` (IANA), `bedtimeLocalTime?`, `quietStart?`, `quietEnd?`, `revision`, `meals[]` |
| `ReminderPreference` | `leadMinutes`, `perMealCap`, `dailyCap`, `maxSnoozes`, `snoozeMinutes`, `minSpacingMinutes`, `allowedTransports[]` |
| `TransportCapability` | `unavailable \| permission_required \| permission_denied \| preview_only \| configured` |
| `PermissionState` | `unsupported \| off \| pending \| granted \| granted_provisional \| denied \| revoked \| preview_only` |
| `PrivateNotificationPayload` | The five-field transport allowlist (below) |
| `MealOpportunityStage` | `first_meal \| mid_day \| last_meal \| final_meal` |
| `MealOpportunity` | The in-app detail shape (occurrence, stage, focus, suggestion, education, provenance) |
| `MealPlan` | The plan shape (versions, opportunities, suppressed, `payloadHash`) |

**Owner-approved defaults** (also in `backend/reminders/validation.ts` as
`REMINDER_DEFAULTS`): lead **60 min**, **1** opportunity per meal, **3** per
local day, **1** snooze of **15 min** per occurrence, 60 min minimum spacing.

### 2.2 The transport payload allowlist

```ts
interface PrivateNotificationPayload {
  title: "bloom";
  body: "Your meal idea is ready.";
  hint: "Open Bloom to see it.";
  occurrenceId: string;   // opaque
  deepLink: string;        // in-app route carrying only the opaque id
}
```

Exactly five fields. No food, no nutrient, no portion, no meal name, no
time-of-day label, no health term. The copy is **constant** for every meal and
every user, so there is no channel for content to leak — including a
user-authored meal name, which never enters the payload at all. The
serialisation is unit-tested.

**One shape, both sides.** The backend (`backend/reminders/occurrence-key.ts`)
and the frontend (`src/lib/notificationPayload.ts`) build the *same* payload:
the same five field names, the same three-line constant copy, one opaque id
and the app's own deep-link route (`/meal-idea?occurrence=<opaque id>`). The
two lower copy lines are never merged into one. A cross-side contract test
(`tests/backend/reminder-contracts.test.ts`) asserts the two builders agree
field for field.

The `occurrenceId` is opaque and content-free. It carries no meal name, no
food, no nutrient and no readable date. The deep link opens the app's meal
idea screen for that occurrence and nothing else.

### 2.3 Module map — `backend/reminders/`

| File | Key exports | Notes |
| --- | --- | --- |
| `hash.ts` | `sha256Hex`, `canonicalJson`, `hashJson` | Dependency-free, synchronous SHA-256. Verified against the standard test vectors. |
| `local-time.ts` | `resolveLocalTime`, `materializeOccurrences` (in `planner.ts`), `isWithinQuietHours`, `isAfterBedtime`, `addLocalDays`, `formatWallClock` | Pure; no clock reads |
| `occurrence-key.ts` | `occurrenceKey`, `deliveryKey`, `opportunityId`, `buildPrivatePayload` | The stable-key model (§3) |
| `suppression.ts` | `SUPPRESSION_REASONS`, `SuppressionReason`, `REASON_COPY`, `TERMINAL_REASONS` | The shared "why did I not get a reminder" vocabulary |
| `validation.ts` | `validateScheduleInput`, `validatePreferenceInput`, `validateConsentRequest`, `validateOccurrenceActionInput`, `REMINDER_LIMITS` | Request validation, pure |
| `planner.ts` | `planReminderOpportunities`, `materializeOccurrences`, `decideSnooze` | The deterministic planner (§4) |
| `outbox.ts` | `selectClaimableJobs`, `expireStaleClaims`, `evaluateRecheck`, `nextStateAfterAttempt`, `claimDueAndRecheck`, `OutboxStore` | The transactional interface (§6) |
| `education-registry.ts` | `EDUCATION_ENTRIES`, `TIMING_CONSTRAINTS`, `selectRenderableEntries`, `findProhibitedWording` | Read-only, source-versioned, review-gated (§7) |
| `export.ts` | `buildReminderExport`, `REMINDER_STATE_TABLES` | Export payload + deletion table list (§8) |
| `types.ts` | `PlanInput`, `PlanResult`, `PlannedOpportunity`, `ExistingOccurrence`, `ReminderConsentSnapshot`, `ReminderVersionKeys` | Planner input/output shapes |

### 2.4 The planner contract

```ts
planReminderOpportunities(input: PlanInput): PlanResult
```

`PlanInput` carries: `ownerId`, the explicit `localDate`, the `schedule`, the
`preferences`, the `consent` snapshot, the `versions`, an optional `diary`
snapshot, the `existing` occurrences (from earlier revisions) and an optional
`resolveContent` callback.

**The planner decides** which occurrences exist, when each reminder is due,
which occurrences are suppressed and why, and the stable occurrence and
delivery keys.

**The planner does not decide** which food to suggest. That half of the engine
already exists in `src/lib/recommendations.ts` and `src/lib/nutrition.ts` and
is **injected** through `resolveContent`, so it is never re-implemented on the
server. The frontend planner can therefore keep ownership of the catalogue
logic and mirror this contract exactly.

`PlanResult` carries `inputRevision` and `payloadHash` (hashes of canonical
JSON) plus `opportunities` and `suppressed` (each with a reason code).

---

## 3. The stable-key model (the load-bearing part)

| Key | Formula | Stable across |
| --- | --- | --- |
| Occurrence key | `occ_<sha256(owner \| meal \| localDate)>` | plan revisions, time edits, name edits |
| Delivery key | `dlv_<sha256(occurrence \| kind \| snoozeIndex)>` | plan revisions, replans |
| Opportunity id | `op_<sha256("opportunity" \| occurrence)>` | plan revisions |
| Plan identity | `plan_<hash(owner, localDate, planVersion, registry versions)>` | — (plan identity, **not** delivery identity) |

### Deviation from the architecture plan — recorded, not silent

`meal-reminder-system-plan.md` §6.5 writes the outbox idempotency key as
`sha256(owner | local_date | occurrenceId | planVersion | educationRegistryVersion | timingRegistryVersion | catalogueVersion)`.

**That formula contains `planVersion`**, so a replan produces a different key,
i.e. a second outbox row and a second delivery for the same meal — exactly what
the binding v5 handoff forbids ("a diary edit cannot bypass one-per-meal/day
caps or create another delivery after the occurrence was handled"). The plan's
own text says the unique constraint makes re-planning idempotent, which is only
true when the key excludes the plan version.

**Resolution:** the delivery key is derived from the **stable occurrence key**
and the plan version is recorded separately as plan identity. The v5 handoff is
the binding decision, so it wins. The plan document should be amended.

### How the caps survive a replan

1. `reminder_occurrences` has `unique (owner_id, meal_id, local_date)` and
   `unique (owner_id, occurrence_key)`. One logical occurrence per meal per day,
   structurally.
2. The daily cap is counted against occurrences that **already hold a
   delivery** (`status` in `open`, `snoozed`), including occurrences created by
   earlier plan revisions. A replan of an occurrence that is already counted
   does not consume more budget, and does not get a second delivery.
3. A handled occurrence (`status = 'handled'`, reason `logged` / `done`) is
   suppressed as `meal_already_logged` / `meal_marked_done`, permanently.

---

## 4. Scheduling rules implemented

| Rule | Value | Where |
| --- | --- | --- |
| Lead time | 60 min before the meal | `REMINDER_DEFAULTS.leadMinutes` |
| Caps | 1 per meal, 3 per local day | `REMINDER_DEFAULTS.perMealCap/dailyCap` |
| Snooze | 15 min, at most **once** per occurrence | `REMINDER_DEFAULTS`, plus a partial unique index in the database |
| Consent | OFF until a schedule is saved **and** the user enables planning with the **current** consent version | `planReminderOpportunities` gate + a database trigger |
| Quiet hours | The reminder instant inside the quiet window is **suppressed**, never deferred | `isWithinQuietHours` → `quiet_hours` |
| Bedtime | A meal planned after bedtime, or a reminder instant after bedtime, is suppressed | `isAfterBedtime` → `bedtime_passed` |
| Past due | A missed window is dropped, never delivered late | outbox recheck → `missed_window` |
| DST gap | A local time that **does not exist** is **skipped** (v5 binding) | `resolveLocalTime` → `nonexistent_skipped` |
| DST overlap | The **earlier** instant is used, once | `resolveLocalTime` → `ambiguous_first_occurrence` |
| dayOffset | Explicit `0` or `1` per meal, never inferred | `ReminderMeal.dayOffset` |
| Tone stage | A function of the configured meal order and remaining meals, never the wall clock | `materializeOccurrences` |
| Timezone | IANA, resolved at planning time; the device timezone is never substituted | `ReminderSchedule.timezone` |

The plan's earlier "shift a nonexistent local time forward to the first valid
instant" proposal is implemented as an **opt-in** policy
(`resolveLocalTime(..., { nonexistentPolicy: "shift_forward" })`) and is **not**
the default, because the v5 handoff says "skip nonexistent".

---

## 5. The database scaffold

`supabase/migrations/202611160005_meal_reminders.sql` — additive, runs after
`202611150004_ownership_immutability.sql`, modifies nothing that already
exists.

### 5.1 Tables

| Table | Purpose | Owner |
| --- | --- | --- |
| `reminder_consent_policies` | The consent policy version a client may grant | global, server-written |
| `reminder_schedules` | The owner schedule (timezone, bedtime, quiet hours, `revision`) | owner |
| `reminder_meals` | The user's named meals | owner |
| `reminder_preferences` | Lead, caps, snooze budget | owner |
| `reminder_plans` | Versioned, deterministic plan snapshots | owner (server-written) |
| `reminder_occurrences` | The stable logical occurrences | owner (server-written) |
| `reminder_outbox` | The delivery queue | owner (server-written) |
| `reminder_outbox_attempts` | The delivery attempt log | owner (server-only) |
| `reminder_occurrence_actions` | Local user actions: skip, snooze, mark done | owner (client append) |
| `education_entries` | Read-only, source-versioned general education | global (server-written) |
| `timing_constraints` | Behavioural timing constraints only | global (server-written) |

### 5.2 Ownership transitivity (composite foreign keys)

```
auth.users ──> reminder_schedules ──> reminder_meals ──> reminder_occurrences ──> reminder_outbox
                        │                                                          │
auth.users ─────────────┴────────────> reminder_plans ────────────────────────────┘
                                                                                  │
                                              reminder_outbox_attempts <──────────┘
```

Every step is a composite FK that includes `owner_id`, so a row can never point
at another owner's row even when the `owner_id` column itself is forged:

- `reminder_meals (owner_id, schedule_id) -> reminder_schedules (owner_id, id)`
- `reminder_occurrences (owner_id, meal_id) -> reminder_meals (owner_id, id)`
- `reminder_outbox (owner_id, plan_id) -> reminder_plans (owner_id, id)`
- `reminder_outbox (owner_id, occurrence_id) -> reminder_occurrences (owner_id, id)`
- `reminder_outbox_attempts (owner_id, outbox_id) -> reminder_outbox (owner_id, id)`
- `reminder_occurrence_actions (owner_id, occurrence_id) -> reminder_occurrences (owner_id, id)`

### 5.3 Indexes and unique constraints

| Name | Table | Kind |
| --- | --- | --- |
| `reminder_schedules_owner_id_id_key` | `reminder_schedules` | unique (composite FK target) |
| `reminder_schedules_one_active_per_owner_idx` | `reminder_schedules` | unique partial, `deleted_at is null` |
| `reminder_meals_owner_id_id_key`, `reminder_meals_schedule_id_id_key` | `reminder_meals` | unique (composite FK targets) |
| `reminder_meals_schedule_idx`, `reminder_meals_owner_idx` | `reminder_meals` | lookup |
| `reminder_plans_owner_id_id_key` | `reminder_plans` | unique (composite FK target) |
| `reminder_plans_owner_local_version_key` | `reminder_plans` | unique (owner, local_date, plan_version) |
| `reminder_plans_owner_date_idx` | `reminder_plans` | lookup |
| `reminder_occurrences_owner_id_id_key` | `reminder_occurrences` | unique (composite FK target) |
| `reminder_occurrences_owner_key_key` | `reminder_occurrences` | unique (owner, occurrence_key) |
| `reminder_occurrences_owner_meal_date_key` | `reminder_occurrences` | unique (owner, meal, local_date) |
| `reminder_occurrences_owner_date_idx`, `..._owner_status_idx` | `reminder_occurrences` | lookup |
| `reminder_outbox_owner_id_id_key` | `reminder_outbox` | unique (composite FK target) |
| `reminder_outbox_opportunity_key_key` | `reminder_outbox` | unique (the delivery idempotency key) |
| `reminder_outbox_due_idx` | `reminder_outbox` | (state, scheduled_for_utc) — the claim scan |
| `reminder_outbox_owner_date_idx`, `reminder_outbox_occurrence_idx` | `reminder_outbox` | lookup |
| `reminder_occurrence_actions_owner_key_key` | `reminder_occurrence_actions` | unique (owner, action_key) |
| `reminder_occurrence_actions_one_snooze_per_occurrence_idx` | `reminder_occurrence_actions` | unique partial, `action = 'snooze'` |
| `reminder_outbox_attempts_outbox_idx` | `reminder_outbox_attempts` | lookup |
| `education_entries_registry_key` | `education_entries` | unique (registry_version, entry_key) |
| `reminder_consent_policies_single_current_idx` | `reminder_consent_policies` | unique partial, `status = 'current'` |

### 5.4 Grants and policies

| Table | `anon` | `authenticated` | `service_role` |
| --- | --- | --- | --- |
| `reminder_schedules` | none | SELECT / INSERT / UPDATE / DELETE (own) | all |
| `reminder_meals` | none | SELECT / INSERT / UPDATE / DELETE (own) | all |
| `reminder_preferences` | none | SELECT / INSERT / UPDATE / DELETE (own) | all |
| `reminder_occurrences` | none | SELECT (own) — **no writes** | all |
| `reminder_occurrence_actions` | none | SELECT / INSERT (own, append only) | all |
| `reminder_plans` | none | SELECT (own) — **no writes** | all |
| `reminder_outbox` | none | SELECT (own) — **no writes** | all |
| `reminder_outbox_attempts` | none | **none** (delivery log) | all |
| `reminder_consent_policies` | none | SELECT | all |
| `education_entries` | none | SELECT where `review_status = 'approved'` | all |
| `timing_constraints` | none | SELECT where `review_status = 'approved'` | all |

Consequences, by construction rather than by convention:

- A client **cannot mark a delivery successful** (no UPDATE on the outbox).
- A client **cannot enqueue anything** (no INSERT on the outbox, no INSERT on
  plans, no INSERT on attempts).
- A client **cannot enqueue across owners** (no write grants at all, plus the
  composite FKs and the owner policies).
- A client **cannot write the catalogue-like registry** (no write policies).
- A client **cannot forge a consent version** (see §5.5).

`consents` keeps its existing shape and its existing append-only posture for
clients; this migration only adds a trigger.

### 5.5 Triggers and functions

| Trigger / function | Table | Effect |
| --- | --- | --- |
| `reminder_consent_version_guard()` | `consents` (BEFORE INSERT) | A client may only insert a `meal_reminders` consent for the **current** policy version, for **itself**, and only once a schedule is saved. Otherwise `42501`. The server role may insert any row it needs. |
| `reminder_plans_immutable_snapshot()` | `reminder_plans` (BEFORE UPDATE) | The snapshot columns (owner, date, versions, payload, payload_hash) can never change. Only `status` and `expires_at` may move. `42501` otherwise. |
| `education_entries_guard_review()` | `education_entries` (BEFORE UPDATE) | A direct UPDATE may not move `clinical_pending` → `approved`. `42501`. |
| `timing_constraints_guard_review()` | `timing_constraints` (BEFORE UPDATE) | Same. |
| `promote_education_entry(...)` | — | The **only** promotion mechanism. `SECURITY DEFINER`, `search_path` locked, `EXECUTE` revoked from `PUBLIC`/`anon`/`authenticated` and granted to `service_role` only. It refuses to run without a named reviewer and an evidence reference, and it writes an `audit_log` row. |

### 5.6 What the migration deliberately does NOT contain

- No seed of any education or timing content. The five reviewed prototype
  entries live in `backend/reminders/education-registry.ts` with
  `review_status: "clinical_pending"` and are **not published**, so no
  clinically-unapproved claim is exposed as approved.
- No `push_subscriptions` table (blocked until a push provider exists).
- No automatic promotion path of any kind.

---

## 6. The outbox contract

### 6.1 The transaction

```
BEGIN
  select ... from reminder_outbox
   where state = 'pending' and scheduled_for_utc <= now()
   order by scheduled_for_utc, id
   for update skip locked limit n
  update ... set state='claimed', claim_token=?, claim_expires_at=now()+interval
   where id = any(?) and state='pending'
  -- recheck every claimed row inside the SAME transaction
  --   pass -> stays 'claimed'
  --   fail -> update state='suppressed', reason_code=?
COMMIT
  ... hand the claimed rows to the transport ...
  update ... set state='delivered' | 'expired' | 'ambiguous', outcome=?
```

`FOR UPDATE SKIP LOCKED` stops two ticks claiming the same row. The unique
`opportunity_key` makes the **queue** idempotent.

### 6.2 The recheck (all eight checks, in a fixed order)

`evaluateRecheck(job, context)` returns `{ decision: "deliver" }` or
`{ decision: "suppress", reason }`.

1. Ownership — the owner still exists.
2. Consent — current version, not revoked.
3. Schedule — the live `revision` still matches the plan's.
4. Plan freshness — the catalogue and registry versions still match.
5. Transport capability and permission.
6. Quiet hours and bedtime.
7. Diary / meal state (logged, done, skipped, disabled).
8. Caps and spacing.
9. Past due (a missed window is dropped, never delivered late).

There is **no path that delivers a payload without passing every check**.

### 6.3 Honest delivery outcomes

| Outcome | Next state | Auto-retry? |
| --- | --- | --- |
| `delivered` | `delivered` | no |
| `failed_retryable` | `pending` until the budget is spent, then `expired` | yes, bounded |
| `failed_terminal` | `suppressed` | no |
| `ambiguous_unknown` | `ambiguous` | **never** |

**No exactly-once remote delivery is claimed.** The unique key makes the queue
idempotent; the network is not. An ambiguous outcome (the request may or may
not have reached the device) is represented explicitly and is **not** retried,
because retrying could double-notify a user. It needs deliberate
reconciliation.

Retries are bounded at **3 attempts** (`MAX_DELIVERY_ATTEMPTS`), and a claim
lease that expires returns the row to `pending` only while the budget allows
it.

### 6.4 The storage interface

`OutboxStore` / `OutboxTransaction` (`backend/reminders/outbox.ts`) is what an
Edge Function must implement with `service_role`. There is no client-facing
equivalent, and no implementation of it exists in this repository.

---

## 7. The education registry

`backend/reminders/education-registry.ts` holds the **five** source-linked
cards from the v5 handoff (NHLBI healthy sleep habits, NIH ODS vitamin D, NIH
ODS iron consumer, NIH ODS FAQ, NCCIH magnesium/sleep news). Every one of
them carries `reviewStatus: "clinical_pending"`, because clinical/dietitian
review has not happened.

**There is no auto-promotion mechanism.**

- `selectRenderableEntries(entries, "live")` returns **only** `approved`
  entries. Nothing is approved, so a live build renders nothing.
- `selectRenderableEntries(entries, "preview")` returns the pending entries,
  each flagged `pendingReview: true` so the UI can label them honestly.
- The only promotion path in the whole repository is the audited database
  function `public.promote_education_entry(...)`, which requires a named
  reviewer and an evidence reference and writes an `audit_log` row.
- There is no seed, no cron job, no script and no code path that promotes a
  pending entry on its own.

`PROHIBITED_WORDING` / `findProhibitedWording` are the automated checks over
registry copy and generated plan payloads (deficiency framing, catch-up
framing, allergen claims, supplement recommendations, delivery promises).

**Not enforced by string matching:** the nutrient→sleep prohibition. The
magnesium card legitimately names sleep in order to state that the evidence is
insufficient; that prohibition is a review rule ("an entry that makes a
nutrient→sleep *benefit* claim is not admitted at all"), and it is enforced by
the human review workflow, not by a pattern. The database makes the absence of
a nutrient-timing constraint kind **structural** (a CHECK constraint on
`timing_constraints.kind`).

---

## 8. Export and deletion

`buildReminderExport(...)` produces the owner export: the schedule, the meals,
the timezone, bedtime, quiet hours, the caps and the consent record. Plans and
outbox rows are **not** exported (derived and operational).

`REMINDER_STATE_TABLES` lists every table that holds scheduling state, in
cascade order:

```
reminder_outbox_attempts, reminder_outbox, reminder_occurrence_actions,
reminder_occurrences, reminder_plans, reminder_meals, reminder_preferences,
reminder_schedules
```

Deletion cascades through the composite foreign keys from `auth.users`, so
removing the owner removes the whole scheduling state. `consents` rows also
cascade in the **current** schema (`consents.user_id` references
`auth.users(id) ON DELETE CASCADE`); the append-only intent in the plan
applies to how a consent row is amended (a revocation is recorded, a row is
never rewritten), not to a retention promise for the table.

---

## 9. Verification status — read this before believing anything here

| Check | Status |
| --- | --- |
| `npx vitest run tests/backend/reminder-contracts.test.ts` | **EXECUTED** — 67 tests, 0 failures |
| `npx tsc --noEmit --strict …` over `backend/reminders/*`, `backend/food-data/*`, `backend/types/index.ts` and the two new test files | **EXECUTED** — exit 0 |
| `npm test` (whole suite) | **EXECUTED** — 229 tests, 14 files, 0 failures, exit 0 |
| `npm run typecheck` (`src/`) | **EXECUTED** — exit 0 |
| The SQL migration | **NOT EXECUTED** — no container runtime |
| `supabase/tests/rls_meal_reminders.sql` | **NOT EXECUTED** — no container runtime |

**What the pgTAP file covers when it is eventually run:** anon sees nothing;
cross-owner SELECT/UPDATE/DELETE is impossible; spoofed `owner_id` inserts fail
WITH CHECK; ownership transitivity across schedule → meal → occurrence → outbox
(`23503`); clients cannot write plans, outbox or attempts and cannot mark a
delivery successful (`42501`); the stable occurrence key and the delivery key
both raise `23505` on duplicates; at most one snooze per occurrence (`23505`);
the plan snapshot cannot be rewritten (`42501`); registry entries are
server-only and only approved ones are client-readable; promotion requires a
named reviewer and a server role; deleting a schedule cascades its meals, and
deleting the owner cascades every reminder table.

Until somebody runs `supabase start && supabase db reset && supabase test db`,
**no claim about RLS correctness is made anywhere in this repository.**

---

## 10. Open items for the coordinator and the SETUP docs writer

Software steps (beyond owner keys) that remain before this scaffold becomes
usable:

1. **Apply and prove the migration** — needs a container runtime. Record the
   pgTAP result in `docs/backend/testing.md`.
2. **Implement the `OutboxStore` against Postgres** in an Edge Function
   (`supabase/functions/notification-dispatcher/`), with the claim/recheck
   transaction from §6.1 verbatim. `service_role` only.
3. **Choose the dispatcher trigger** — `pg_cron` + `pg_net` versus `pgmq`
   (still open question 1 in the plan). Not decided here.
4. **Write the server routes** that the plan lists in §8.4
   (`GET/PUT/DELETE /reminder-schedule`, `POST /reminder-consent`,
   `GET /reminder-plans/:localDate`, the snooze/skip/pause endpoints). They
   are NOT implemented; the validation helpers in `backend/reminders/validation.ts`
   are the intended request boundary.
5. **Decide the transport.** Until a push provider exists, the transport stays
   `preview_only` and nothing may claim a delivery.
6. **Mirror the contracts in the client.** The frontend planner owns
   `src/lib/mealPlan.ts`; the keys in §3 must match exactly, or the caps and
   the dedupe will not line up between client and server.
7. **Reconcile the plan document's idempotency formula** with §3.

**Nothing here needs an owner key.** The reminder scaffold needs no push
provider credential, no USDA key and no hosted project to be correct — only a
PostgreSQL runtime to be *proven*.
