# Blood Buddy sync in Mike

Blood Buddy (a separate iOS app) pushes a few suggested foods for each account into Mike's `food_suggestions` table.
Mike shows them as **shadow foods**: suggestions the user can add to a diary day or dismiss. This document covers what
Mike shows, how rows arrive, the table and RLS, the wire contract, what leaves the phone, and what must happen before
production. It describes the code on branch `feature/blood-buddy-sync`. Nothing here has been run against production.

Status legend: **verified** = checked against code read in this pass; **unverified** = not checked in this pass, or not
runnable here; **owner** = an action only the owner can take.

Related: the Blood Buddy side is `docs/SYNC.md` in the Blood Buddy repository (not linked from here).

---

## 1. What Mike shows

Source: `src/components/ShadowFoods.tsx`, `src/state/useShadowFoods.ts` (verified).

- **Per meal group.** Pending suggestions for the selected day are listed under their meal (breakfast, lunch, dinner,
  snacks). Suggestions with no meal are listed in a separate "Suggested by Blood Buddy" group.
- **Each row** shows the food name and one reason line: `Blood Buddy · <reason>` when there is a reason, or
  `Blood Buddy · instead of <food>` for a swap, or `Suggested by Blood Buddy` when neither is set (`reasonLine`).
- **Add** (`+`) opens Mike's normal search for that meal, with the suggestion's search term (or its name) filled in. The
  user picks the amount in that search, not from the suggestion.
- **Dismiss** (`×`) hides the row. The label names the food.
- **Status.** Only `pending` rows are shown. A row leaves the list as soon as it is added or dismissed (optimistic update).
- **Food name only.** A suggestion has no serving, gram, portion or quantity field (`ShadowFood` in `src/lib/shadowFoods/types.ts`).
- **Never in the diary until the user adds.** Dismiss and add write only `status`. A diary entry is created only by the user's
  own add through the normal search.
- **Days shown.** Today −1 … today +1, in local days (`suggestionWindow`, `src/lib/shadowFoods/service.ts`).
- **Accounts.** A guest, a signed-out user, or another account's rows show nothing, and writes do nothing (`useShadowFoods`).

**How "added" is set.** After `+`, the component waits for a new diary entry whose name matches the suggestion
(`useAddFlow` and `matchesSuggestion`, `ShadowFoods.tsx:22-44`). When one appears, the row is marked `added`. This is
an inference from the diary, not an explicit confirmation. See §7, item 6.

## 2. How rows arrive

### From Blood Buddy (write)

Blood Buddy upserts through PostgREST: `POST rest/v1/food_suggestions` with
`on_conflict=owner_id,source,for_date,food_name,meal` and `Prefer: resolution=merge-duplicates` (Blood Buddy
`BloodBuddyKit/Sources/BBSync/MikeSyncClient.swift:122-137`, verified). The payload omits `id`, `owner_id` and `status`, so a re-sync
never resets a suggestion the user has acted on. Each push also deletes that account's still-pending rows for earlier
days (round 11), and replaces today's pending rows that are no longer planned.

### To Mike (read and status write)

Source: `src/lib/shadowFoods/service.ts` (verified).

- **Pull.** One `GET` on `food_suggestions` with `owner_id=eq.<uid>`, `source=eq.blood-buddy`, `status=eq.pending`,
  `for_date` in the window, ordered by `created_at.asc,food_name.asc`, and `limit=500`. It does not page. Each row is
  re-checked on the way in and dropped if it is not a usable suggestion (`shadowFoodFromRow`).
- **Status write.** `PATCH` on one row, filtered by `owner_id` and `id`, with body `{ "status": "added" | "dismissed" }`.
  A failed write puts the row back and rejects. A write that matches no row leaves it off the list.

### When the pull runs (verified)

- On sign-in, on manual refresh, and on a realtime nudge. Realtime is **off by default** (`realtime ?? false`,
  `src/state/SyncContext.tsx:434`).
- On focus, visibility change, `online`, and retry runs. These are throttled to one pull per 60 s (`src/lib/shadowFoods/pullGate.ts`).
- **Not** on the 8 s poll, and **not** on diary pushes (`src/state/SyncContext.tsx:399-409`).

Realtime: `SHADOW_FOOD_REALTIME_TABLES` declares the table for realtime (`src/lib/shadowFoods/types.ts`). The table is not
in the `supabase_realtime` publication yet (§6, item 4). The subscriber (`realtime.ts`) was **not read** in this pass.

### Store

The shadow-food store is bound to one account when the sync controller attaches, and cleared when it detaches
(sign-out, account switch, demo) (`src/lib/shadowFoods/runtime.ts`, verified).

## 3. Table and RLS

Source: `supabase/migrations/202612060001_food_suggestions.sql` (verified).

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | primary key, `gen_random_uuid()` |
| `owner_id` | `uuid` | `auth.uid()` by default; FK to `auth.users` with cascade delete; immutable (trigger, SQLSTATE 42501) |
| `source` | `text` | must be `blood-buddy` |
| `for_date` | `date` | local day key |
| `meal` | `text` | `breakfast`, `lunch`, `dinner`, `snacks`, or null (no meal) |
| `food_name` | `text` | trimmed length 1–200 |
| `search_term` | `text` | trimmed length 1–200 |
| `fdc_id` | `int` | nullable, no check (see §4) |
| `replaces_food_name` | `text` | null or trimmed length 1–200 |
| `reason` | `text` | null or ≤ 280 characters |
| `status` | `text` | `pending` (default), `added` or `dismissed` |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` set by trigger on every update |

- **Unique key:** `food_suggestions_owner_key`, `unique nulls not distinct (owner_id, source, for_date, food_name, meal)`.
  It is a real constraint, because PostgREST `on_conflict` needs one. `NULLS NOT DISTINCT` makes two null-meal rows collide.
  It needs PostgreSQL 15 or later. The migration says so; the `supabase/config.toml` pin was **unverified** in this pass.
- **Index:** `(owner_id, for_date)`.
- **RLS** is enabled. Four policies, all `to authenticated`, all on `auth.uid() = owner_id`: select, insert (with check),
  update (using and with check), delete.
- **Grants:** `revoke all … from public, anon, authenticated`, then `grant select, insert, update, delete … to authenticated`.
  Nothing is granted to `anon`.
- **Deliberately absent:** serving, quantity, portion, weight, nutrient, blood-type, health, check-in and diary-entry columns.
- **pgTAP suite:** `supabase/tests/rls_food_suggestions.sql` (`select plan(46)`, verified in the file). **Not run.** Docker is not installed here.
  Every RLS and constraint claim in this section is **UNVERIFIED** until that suite passes on a local database.

## 4. Wire contract and fixture

Source: `docs/contracts/` (verified).

- `docs/contracts/food_suggestions.v1.json` holds PostgREST-shaped rows, rows Mike must ignore, the upsert payload Blood
  Buddy sends, and the domain objects Mike must produce. All data is synthetic. No serving, gram, portion, quantity,
  blood-type or health field exists in it.
- `docs/contracts/food_suggestions.v1.json.sha256` is the sidecar hash, format `<hex>  food_suggestions.v1.json`.
  Recompute with `shasum -a 256 docs/contracts/food_suggestions.v1.json`.
- `docs/contracts/README.md` describes the rule and the tests.

**Byte-equality rule.** The JSON, the sidecar and the README must be byte-identical in this repository and in Blood
Buddy's. A change to any of them is mirrored in the other repository in the same round. **Verified in this pass:** the
three files are byte-identical in both repositories, and the SHA-256 of the JSON is
`ab252953e43a7d1171864c907c58225e6a3122f8f02bdb47d8e45f652e576ed2`.

**Tests that read the fixture.** Mike: `tests/shadow-foods-contract.test.ts` (`npx vitest run tests/shadow-foods-contract.test.ts`).
Blood Buddy: `BloodBuddyKit/Tests/BBSyncTests/ContractFixtureTests.swift`. Neither was run in this pass.

**`fdc_id` on the wire.** Blood Buddy always sends the key. It sends a JSON number for a canonical id in `1…2147483647`,
and null otherwise. Mike's `fdcIdFromWire` (`src/lib/shadowFoods/types.ts`) accepts a number or a digit string, keeps a
positive safe integer, and returns null for anything else. Nothing sends an FDC id today.

## 5. Privacy

**What Mike stores for each suggestion:** the owner, the constant source, the local day, the meal or null, the food
name, a lower-case search term, `fdc_id` (null in practice), the limit food for a swap (or null), a short reason (or null),
the status and timestamps.

**What Mike never stores:** serving size, grams, portions, quantities, nutrient amounts, blood type, health data,
check-ins, or diary content from Blood Buddy. The table has no such column.

**Indirect content.** Swap names and their "Instead of …" reasons, and good-add names drawn from the user's blood-type
group list, can reveal that a food suits the user's group. Treat the names as mildly health-related. Whether to keep this
is an owner decision, still pending (Blood Buddy `docs/SYNC.md`).

**What the client touches.** The Mike shadow-food code reads pending rows and writes only `status` (`service.ts`, verified).
It never writes the diary itself. A diary entry is created only by the user's own add.

## 6. Production checklist

**Every item below is an owner action or an open build item. None has been run.** Mike's `main` and Xcode Cloud are
untouched until the owner merges `feature/blood-buddy-sync`.

1. **Review and merge** `feature/blood-buddy-sync` (owner). Mike's main checkout is not touched by this work.
2. **Apply migration `202612060001_food_suggestions.sql`** through the owner's normal process. Needs PostgreSQL 15 or
   later (`NULLS NOT DISTINCT`). **Not applied here.** Blood Buddy never runs database commands.
3. **Run the pgTAP suite on a local database first:** `supabase/tests/rls_food_suggestions.sql` (plan 46), using
   `supabase start && supabase db reset && supabase test db`. Needs Docker. **Not yet run.**
4. **Realtime (only if turned on, owner approval):** add `food_suggestions` to the list in
   `docs/sync/realtime-publication.held.sql` and apply that script. The script is held and is not applied by a migration.
   Its current list is `diary_entries`, `diary_days`, `custom_foods`, `account_documents` (verified). Realtime is off by default in the app.
5. **Sign in with Apple provider:** Blood Buddy's Apple client ID is **not** added to Mike's Supabase auth settings or
   `supabase/config.toml`. That is a cross-app auth change and an owner decision; it is deliberately left out of Mike.
6. **Blood Buddy side (not in this repository):** create `BloodBuddy/Config/MikeSync.xcconfig` with the project URL and the
   **anon key** only. The file is gitignored; never commit it and never paste the real values into the example file.
7. **Verify with two accounts that RLS isolates rows** on a staging database. Account A sees only A's rows; B's
   update or delete on A's row affects 0 rows; an insert with another account's `owner_id` fails; `anon` is denied.
   **All UNVERIFIED** until run.
8. **Delete-account edge function** (owner): its plan is said to include `food_suggestions` (owner-scoped delete), and a
   missing table is skipped. **Unverified** in this pass; the function was not read.

### Verification status

| Item | Status |
|---|---|
| pgTAP RLS and constraint tests | **UNVERIFIED** — not run; Docker not installed |
| vitest `tests/shadow-foods-contract.test.ts` | not run for this document |
| `tsc` | not run for this document |
| Contract fixture byte equality with Blood Buddy | **verified** (byte-identical; SHA-256 above) |
| Database behaviour on a real Postgres | **UNVERIFIED** |
| Realtime delivery | **UNVERIFIED** — publication not applied |
| Two-account RLS isolation | **UNVERIFIED** |

---

## 7. Known open items

These are not fixed. The orchestrator will address them.

1. Settings hides Disconnect and Sync now after a transient `.failed` state (UI). *(Blood Buddy)*
2. Privacy copy says "Food names only" though dates, meal and reason are also sent, and ABO filtering shapes the list (owner decision). *(Blood Buddy)*
3. `.connected` is set before the first pull, so a failing first pull is not shown in onboarding (UI). *(Blood Buddy)*
4. MikeLogMerge silently drops file-imported meals missing from the live diary on a synced day (owner decision). *(Blood Buddy)*
5. Mike add and dismiss errors are swallowed (`void`) with no message (`ShadowFoods.tsx`).
6. Pending-row persistence on search close can wrongly mark `added` (`useAddFlow`).
7. Whole-word match rule (`matchesSuggestion` matches on words longer than two letters).
8. Low-opacity food-name contrast.
9. No live-region announcements for add and dismiss.

---

## Change log

- Round 3 (ticket K4): first version, written from the code as read. Owner actions are marked; unverified items are marked. No secrets, real URLs or keys appear in this file.
