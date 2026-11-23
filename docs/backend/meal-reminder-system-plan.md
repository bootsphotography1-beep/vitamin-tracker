# Bloom meal-reminder + supplement-timing system plan

**Status:** Plan only. No schema change, no code, no migration, no provider activation.
**Phase:** Phase 1 research/architecture (this document). Implementation is a later, separately-approved phase.
**Date prepared:** 2026-11-16.
**Companion documents:** [`../research/meal-reminders-and-supplement-timing.md`](../research/meal-reminders-and-supplement-timing.md) (evidence, policy, copy and state inventory) · [`../research/meal-reminders-sources.json`](../research/meal-reminders-sources.json) (sources M1–M37) · [`../research/nutrition-recommendations.md`](../research/nutrition-recommendations.md) (prior launch policy, sources S1–S29).
**Repo documents this plan builds on:** [`architecture.md`](architecture.md) · [`contracts.md`](contracts.md) · [`recommendation-contract.md`](recommendation-contract.md) · [`phase-plan.md`](phase-plan.md) · [`threat-model.md`](threat-model.md) · [`works-vs-placeholders.md`](works-vs-placeholders.md) · [`erd.md`](erd.md) · [`testing.md`](testing.md).

**Non-goals for this document.** It does not change `supabase/migrations/*`, does not add tables, does not add columns, does not add packages, does not configure providers, and does not ask the owner for keys, console access or deployment steps. Everything below is a proposal with a stated version key so a future implementation can be audited against it.

---

## 1. Scope and the two hard product rules

### 1.1 What the feature is

- The user sets a **manual, named meal schedule** (their own names, their own local times), a **bedtime**, and **quiet hours**.
- Bloom computes **one deterministic food opportunity per planned meal**, from the existing 28-food verified catalogue.
- Bloom may offer **general supplement education** and **behavioural bedtime guidance** — never a personalized dose, timing instruction, product or benefit claim.
- A **private, generic** notification tells the user an idea is ready; the food and nutrient detail appears only in-app.

### 1.2 The two hard rules that everything else derives from

**Rule A — no deficiency framing, ever.** A partially or fully logged day is an *intake* record, not a *status* record [S4][M34]. The planner may only say "this food contributes X". It may never produce "you are low on X", "catch up on X", or any output that depends on treating a missing value as zero.

**Rule B — bedtime constrains notifications and behaviour, never nutrient timing.** The only bedtime-constrained advice the evidence supports is: avoid a large meal within a few hours of bed, avoid caffeine (effects up to ~8 hours), avoid bright light and strenuous activity before bed, most adults need 7–8 hours [M6][M4]. There is **no** supported time-of-day nutrient instruction for any nutrient (§3 of the research doc). The planner therefore has a `bedtimeConstraint` that may **suppress or reframe** opportunities and may add behavioural bedtime education — and that may **never** produce a nutrient-timing instruction. This is enforced structurally: there is no field, no registry entry and no code path that maps a clock time to a nutrient.

---

## 2. Design principles carried forward from existing docs

| Principle | Existing source | How this plan honours it |
| --- | --- | --- |
| Missing nutrients are `null`, never `0` | [`architecture.md`](architecture.md) invariant 3 | Planner treats a `null` catalogue value as *no contribution and no claim*; never as zero (§4.4) |
| Past diary totals survive catalogue updates | `diary_entries.per_100g_snapshot` | Plans record `catalogueVersion`; a catalogue bump re-plans (§6.7) |
| Supplement education kept separate from food-dose recommendations | [`architecture.md`](architecture.md) invariant 5, [`recommendation-contract.md`](recommendation-contract.md) | Two **separate** registries with separate versions: `nutrientEducation` and `timingConstraints` (§4.2, §4.3) |
| FDA Daily Value is a **general reference**, never a personal target | [`recommendation-contract.md`](recommendation-contract.md) | The planner emits `referenceBasis: "FDA_DAILY_VALUES_ADULTS_4_PLUS"` and never a target |
| Owner isolation via RLS `auth.uid() = owner_id` | [`threat-model.md`](threat-model.md) | Every proposed table is owner-scoped; the planner and dispatcher run as `service_role` only |
| Versioned, auditable responses | `algorithm_version`, `input_revision`, `source_version` | The plan extends this to **four** version keys (§3.3) |
| `audit_log.metadata` must not contain health payloads | [`threat-model.md`](threat-model.md) | Notification logs and audit metadata carry opaque ids and reason codes only (§6.11) |
| Consents are append-only for clients | [`contracts.md`](contracts.md) | The reminder consent reuses `consents` with a new `consent_type`; revocation is a new row (§7.3) |
| No client writes to server-materialized tables | `diary_day_totals`, `recommendation_responses` | Same posture for `reminder_plans` and `reminder_outbox` (§7.2) |
| Nothing in this repo has been executed against Postgres (no Docker) | [`testing.md`](testing.md) | No RLS claim is made; the RLS test file for this feature is listed as **NOT EXECUTED** (§9) |

---

## 3. Domain model (proposed — not applied)

### 3.1 Entities

```
reminder_schedule      (owner-level)      1 ──── n reminder_meal
reminder_preference    (owner-level)
consents               (existing table, new consent_type = 'meal_reminders')
nutrient_education     (global, read-only to clients, versioned)
timing_constraints     (global, read-only to clients, versioned)
reminder_plan          (owner-scoped, deterministic, versioned) 1 ──── n reminder_opportunity
reminder_outbox        (owner-scoped, idempotency-keyed queue)
```

### 3.2 Proposed table shapes (for a future migration — **not applied now**)

| Table | Key columns (proposed) | Notes |
| --- | --- | --- |
| `reminder_schedule` | `id uuid pk`, `owner_id uuid`, `timezone text` (IANA), `bedtime_local_time time`, `quiet_start time`, `quiet_end time`, `revision int`, `created_at`, `updated_at`, `deleted_at` | One active schedule per owner. `revision` increments on every edit and is what invalidates stale plans and jobs. |
| `reminder_meal` | `id uuid pk`, `schedule_id uuid`, `owner_id uuid`, `name text` (user-authored), `role text` (user-chosen label, nullable), `local_time time`, `day_offset smallint` (0 or 1 — see §6.2), `sort_order int`, `enabled bool` | `day_offset` is stored explicitly rather than inferred, so midnight-crossing meals and shift patterns are unambiguous. |
| `reminder_preference` | `owner_id uuid pk`, `lead_minutes int` (default 60), `daily_cap int` (default 3), `per_meal_cap int` (default 1), `max_snoozes int` (default 1), `snooze_minutes int` (default 30), `allowed_transports text[]`, `updated_at` | Caps are **configurable product heuristics**, versioned as part of the algorithm (§6.10). |
| `nutrient_education` | `registry_version text`, `entry_key text`, `nutrient_id text` (nullable), `title text`, `body text`, `source_url text`, `source_revision text`, `evidence_strength text`, `review_status text`, `reviewed_by text`, `reviewed_at timestamptz`, `created_at` | Server-managed, read-only to clients. **Copy ships only when `review_status = 'approved'`.** |
| `timing_constraints` | `constraint_id text pk`, `registry_version text`, `kind text` (e.g. `caffeine_window`, `large_meal_window`, `light_exposure`), `scope text` (meal-relative / day-relative), `params jsonb`, `source_url text`, `source_revision text`, `evidence_strength text`, `review_status text`, `reviewed_by text`, `reviewed_at timestamptz` | Contains **behavioural** constraints only. There is deliberately **no** `kind` for a nutrient-timing constraint. |
| `reminder_plan` | `id uuid pk`, `owner_id uuid`, `local_date date`, `plan_version text`, `algorithm_version text`, `input_revision text`, `catalogue_version text`, `education_registry_version text`, `timing_registry_version text`, `payload jsonb`, `created_at`, `expires_at` | Unique on `(owner_id, local_date, plan_version)`. Deterministic: the same inputs always yield the same `payload` and the same content hash. |
| `reminder_outbox` | `id uuid pk`, `owner_id uuid`, `plan_id uuid`, `opportunity_key text` (idempotency key), `scheduled_for_utc timestamptz`, `state text`, `attempts int`, `claim_token uuid`, `claimed_at`, `claim_expires_at`, `delivered_at`, `outcome text`, `reason_code text`, `created_at`, `updated_at` | Unique on `opportunity_key`. States: `pending → claimed → delivered | suppressed | expired`. |
| `push_subscriptions` | `id uuid pk`, `owner_id uuid`, `transport text`, `endpoint text`, `p256dh text`, `auth text`, `created_at`, `revoked_at` | **BLOCKED** — only exists once a push provider is chosen (§10). Endpoint URLs are capability URLs and must be treated as secrets [M22]. |

### 3.3 Version keys (the auditability contract)

Every plan, every opportunity and every log line carries these. They are what makes the feature auditable and what invalidates stale work.

| Key | Meaning | Example |
| --- | --- | --- |
| `algorithmVersion` | the planner implementation | `bloom-mealplan-1.0.0` |
| `inputRevision` | hash of schedule revision + preferences + diary totals + exclusions + local date | sha256 over a canonical, ordered input object |
| `catalogueVersion` | the published food catalogue version used | `usda-sr-legacy-2018-04-v1` |
| `educationRegistryVersion` | the nutrient-education registry version | `bloom-education-1.0.0` |
| `timingRegistryVersion` | the timing-constraint evidence version | `bloom-timing-1.0.0` |
| `planVersion` | plan identity for (owner, local_date) | `bloom-plan-1.0.0` |

**Rule: changing any of these changes the plan identity.** A bump in `educationRegistryVersion` or `timingRegistryVersion` re-plans outstanding opportunities (§6.7) — this is how "we fixed the copy" reaches users who already have a queued notification.

---

## 4. The deterministic planner

### 4.1 Inputs (read-only)

```
schedule (meals, times, day offsets, sort order, revision)
preferences (lead_minutes, caps, snooze)
timezone (IANA), bedtime, quiet hours
diet + exclusions (existing preferences)
diary entries for the local date (existing snapshot data)
catalogue (published foods, nutrients, servings)
nutrientEducation registry (approved entries only)
timingConstraints registry (approved entries only)
```

### 4.2 Registry 1 — nutrient education (general, not personalised)

A **read-only, versioned** registry of short, reviewed education entries keyed by nutrient or topic. It is deliberately *not* the food recommender and *not* the timing engine.

Entry shape (proposed):

```ts
interface NutrientEducationEntry {
  entryKey: string;              // e.g. "fat_soluble_absorption", "iron_with_vitamin_c"
  nutrientId?: NutrientId;       // optional; null for cross-nutrient topics
  title: string;                 // short heading
  body: string;                  // 1–3 sentences, general education only
  sourceUrl: string;
  sourceRevision: string;        // the source's own publication/revision date
  evidenceStrength: "Supported" | "Limited" | "Insufficient" | "No evidence located";
  reviewStatus: "draft" | "approved" | "blocked";
  reviewedBy?: string;           // RD / clinician handle
  reviewedAt?: string;
}
```

**Admission rules (enforced by review workflow, not by code alone):**
- A row with `evidenceStrength` of *Insufficient* or *No evidence located* **may not** contain a benefit statement. It may only state the limitation and refer out. This is how the magnesium entry (research §3.1) is admitted — as a limitation statement, not a claim.
- An entry whose body would link a nutrient to sleep is **not admitted at all** (research §11 prohibition 3). The magnesium and melatonin limitation statements live under a `topic: sleep` namespace whose entries are *about the evidence*, not *about a benefit*.
- `reviewStatus` must be `approved` before the registry version can be referenced by a plan.

### 4.3 Registry 2 — timing constraints (behavioural only)

A **separate, read-only, versioned** registry of behavioural constraints that bedtime and quiet hours may apply. Each entry is a source-backed behavioural rule.

```ts
interface TimingConstraint {
  constraintId: string;          // e.g. "avoid_caffeine_near_bed"
  kind: "caffeine_window" | "large_meal_window" | "light_exposure" | "caffeine_window_shift";
  scope: "meal_relative" | "day_relative";
  params: { hoursBeforeBed?: number; hoursAfterMealStart?: number; ... };
  sourceUrl: string;
  sourceRevision: string;
  evidenceStrength: "Supported" | "Limited";
  reviewStatus: "draft" | "approved" | "blocked";
  reviewedBy?: string;
  reviewedAt?: string;
}
```

**There is intentionally no `nutrient_timing` kind.** Adding one would be the mechanism by which an unsupported "take D at lunch" instruction could enter the system. This absence is a review checkpoint: if a future requirement needs it, it needs a new evidence review, a new registry version, and explicit owner sign-off — not a one-line code change.

### 4.4 Planner algorithm (deterministic, no clock reads)

```
planMealOpportunities(input) -> MealPlan
```

**Step 0 — Materialise occurrences.** For the target local date, produce the ordered list of meal occurrences from the schedule: each occurrence has `occurrenceId`, `mealId`, `name`, `role`, `localTime`, `dayOffset`, `localDate`, `plannedUtcInstant`, and `reminderUtcInstant = plannedUtcInstant − lead_minutes`. Ordering is by `plannedUtcInstant`, ties broken by `sort_order` then `mealId` (stable). **No `Date.now()` is read inside the planner** — the target date is always an explicit input, so replanning yesterday's date is identical to the original run.

**Step 1 — Candidate generation.** For each occurrence, candidates = published catalogue foods whose **meal-role plausibility set** includes the occurrence's role, filtered by `matchesPreferences(food, diet, exclusions)` (reuse the existing function in `src/lib/recommendations.ts`; do not re-implement).

**Step 2 — Serving-based contribution scoring (not per-100 g).** For each candidate, compute the contribution of **the catalogue's first listed serving** — the household measure already recorded in `src/data/foods.ts` (e.g. "Serving (234 g)" for oatmeal, "1 medium (118 g)" for banana) — scaled with the existing `scaleFood()` helper from `src/lib/nutrition.ts`. Normalise by the nutrient's FDA Daily Value from `src/data/nutrients.ts`.

> **Why not rank by the per-100 g maximum.** Ranking by per-100 g picks absurd winners on a 28-food catalogue: sunflower seed kernels are 325 mg magnesium and 227 mcg folate per 100 g, so a per-100 g ranking nominates a 28 g handful as "the magnesium answer" and 30 g of raw spinach as "the folate answer" — meals that are not meals. The catalogue's own household servings are the reasonable portions, and using them keeps the suggestion at the size a person would actually eat. This is also what the existing engine already does (`servings[0]` in `computeRecommendations`), so the plan preserves an existing convention rather than introducing a new ranking rule.

**Step 3 — Focus-nutrient selection.** For each occurrence, choose at most one focus nutrient, from the set the catalogue actually carries (`calcium, iron, magnesium, vitaminC, vitaminD, vitaminB12, folateDfe`, plus `fiber` as context). Selection order: (a) nutrients whose **known** contribution in the current day's logged totals is lowest relative to the general reference, **but only when the day's coverage for that nutrient is complete**; (b) otherwise, a deterministic rotation so the day is not monotonous. A nutrient with an incomplete day sum is **never** chosen as a focus that would produce a gap-style message — a gap-style message is prohibited entirely (Rule A), so the focus nutrient here only decides *what to talk about*, never *what to claim*.

**Step 4 — Ranking and selection.** Score candidates by the serving-based normalised contribution of the focus nutrient, then apply, in order:
1. **Meal-role plausibility** (§4.5) — hard filter.
2. **Preference/exclusion filter** — hard filter (existing `matchesPreferences`).
3. **Allergen rule** — hard filter on *any* food carrying an allergen-ish tag (`dairy`, `eggs`, `fish`, `peanuts`, `treeNuts`, `gluten`) when the user has that tag in their exclusions. Foods with **no** allergen-ish tag are **not** treated as allergen-free; the copy says "based on the exclusions you set" (research §2, row 18).
4. **Repeat suppression within the day** — the same `foodId` may not appear in two opportunities on the same local date; the same focus nutrient may not be the focus of two opportunities on the same date unless no alternative exists.
5. **Serving sanity** — a candidate whose catalogue serving is not a plausible single-meal portion for its role is dropped (e.g. a 579 kcal/100 g nut serving is fine as a 28 g handful, but a 100 g portion of the same food is not proposed as a meal).
6. **Deterministic tie-break** — by `foodId` ascending. No randomness, no locale-dependent comparison, no time dependence.

**Step 5 — Bedtime constraint application.** For occurrences whose planned time falls inside the bedtime window (configured `hoursBeforeBed` from the `timingConstraints` registry), the planner may:
- **suppress** the opportunity (e.g. a very large late meal),
- **reframe** it (e.g. prefer a smaller/lighter candidate),
- **attach** an approved behavioural education entry (e.g. "a light snack is fine"),
- **move** it to the next occurrence.
It may **not** attach a nutrient-timing instruction, because no such registry entry type exists (§4.3).

**Step 6 — Assemble the plan.** Produce a `MealPlan` containing, per occurrence: the chosen candidate (id, name, qualifier, serving label, grams), the focus nutrient and its **known** contribution and percentage of the general reference, the source provenance (`fdcId`, catalogue version), the list of education entry keys attached, the tone stage, and the **private** notification payload. Unknown nutrient values are omitted, never zero-filled.

### 4.5 Meal-role plausibility (explicit, versioned, catalogue-only)

The existing `foodRole()` in `src/lib/recommendations.ts` derives a coarse role from the food name and is used for swap comparability. It is **not** sufficient for meal planning: `avocado, raw` and `tofu, firm` both fall through to `"other"`. The plan adds a **separate**, versioned plausibility layer rather than changing the existing function (no edit to `src/` in this phase).

Proposed plausibility set per catalogue food (to be confirmed against the 28 verified rows in `src/data/foods.ts`):

| Role | Plausible catalogue foods |
| --- | --- |
| `breakfast` | oatmeal (cooked), rolled oats, oat bran, whole-wheat bread, milk, yogurt, egg, banana, strawberries, peanut butter |
| `lunch` | brown rice, lentil, black bean, chickpea, chicken breast, tuna, tofu, whole-wheat bread, spinach, broccoli, carrot, apple, orange, almonds, sweet potato, potato, avocado |
| `dinner` | brown rice, lentil, black bean, chickpea, chicken breast, tuna, tofu, broccoli, spinach, sweet potato, potato, avocado |
| `snacks` | yogurt, milk, cheddar cheese, apple, orange, strawberries, carrots, almonds, peanut butter, sunflower seed kernels, banana |

**Design rules for this layer:**
- It is derived **only** from the verified catalogue rows and from the food's own name/qualifier/tags. No external nutritional claim, no allergen inference, no "typical mealtime" data.
- A food with no plausible role is simply never suggested (e.g. cooked oatmeal is not proposed as dinner).
- The set is data, versioned with `mealRoleVersion`, so a change is auditable.

### 4.6 Allergen gap — how the system behaves without allergen metadata

**Fact.** The catalogue's tags are `dairy, eggs, fish, peanuts, treeNuts, gluten, meat`. There is **no** `soy` tag on tofu, no gluten tag on oats/oatmeal/oat bran, no `sesame`, no shellfish, and no "may contain" information. Only 11 of the 28 foods carry any tag at all.

**Therefore:**
1. **No allergen metadata may be invented.** The plan does not add allergen fields, and the planner never infers "contains" or "does not contain" from a food's name.
2. The planner's allergen handling is **subtractive only**: a food is excluded if it carries a tag the user has excluded. Absence of a tag means *unknown*, not *free*.
3. All user-facing copy says "based on the exclusions you set", never "allergen-free", "safe for you", or "contains no …".
4. The research doc lists adding a real allergen source as an **open question that blocks allergen claims**, not the feature itself. If the owner later wants allergen claims, that is a separate data project with its own provenance, review and version — not an inference.

### 4.7 Tone staging

Tone is a function of **position in the configured meal order and the number of planned meals remaining** — never of the wall clock (research §8.7).

```
stage = remaining_meals_after_this_one == 0 ? "final_meal"
      : remaining_meals_after_this_one == 1 ? "last_meal"
      : occurrence_index == 0                ? "first_meal"
      :                                        "mid_day"
```

Stages change the **specificity of the food action** (more concrete preparation steps later in the day) and nothing else. They never change urgency, frequency, colour intensity, or whether a supplement is mentioned (never).

---

## 5. Response contracts (proposed)

### 5.1 `MealOpportunity` (in-app detail)

```ts
interface MealOpportunity {
  occurrenceId: string;           // opaque, stable per (owner, localDate, occurrence)
  occurrence: {
    mealId: string;
    name: string;                 // user-authored meal name
    role?: "breakfast" | "lunch" | "dinner" | "snacks";
    localDate: string;            // YYYY-MM-DD in the user's tz
    localTime: string;            // HH:mm
    plannedUtc: string;           // ISO
  };
  stage: "first_meal" | "mid_day" | "last_meal" | "final_meal";
  focus: {
    nutrientId: NutrientId;
    contribution: number;         // known value for the chosen serving
    unit: Unit;                   // canonical unit from src/data/nutrients.ts
    contributionPct: number;      // % of the general FDA Daily Value
    daySum: number | null;        // null when incomplete/unknown
    complete: boolean;            // mirrors nutrition.ts semantics
  };
  suggestion: {
    foodId: string;
    name: string;
    qualifier?: string;
    servingLabel: string;         // e.g. "1 medium (118 g)"
    grams: number;
    fdcId?: number;
    catalogueVersion: string;
  };
  education: Array<{ entryKey: string; title: string; body: string; sourceUrl: string; sourceRevision: string; }>;
  bedtimeNote?: { entryKey: string; body: string; };
  provenance: {
    algorithmVersion: string;
    inputRevision: string;
    catalogueVersion: string;
    educationRegistryVersion: string;
    timingRegistryVersion: string;
    referenceBasis: "FDA_DAILY_VALUES_ADULTS_4_PLUS";
  };
}
```

### 5.2 `PrivateNotificationPayload` (what actually leaves the device)

```ts
interface PrivateNotificationPayload {
  title: string;        // constant: "bloom"
  body: string;         // constant: "Your meal idea is ready."
  hint: string;         // constant: "Open Bloom to see it."
  occurrenceId: string; // opaque id derived from the stable occurrence key
  deepLink: string;     // "/meal-idea?occurrence=<occurrenceId>"
}
```

**Allowlist.** The payload may contain **only** the five fields above. A serialisation test (§9, test 10) asserts the payload contains no food name, no nutrient id, no portion, no meal name, no time-of-day label and no health term. The payload is identical for every meal and every user — there is no per-meal or per-user variation, so there is no channel for content to leak. The field shape and the constant copy are specified in [`meal-reminder-contracts.md`](meal-reminder-contracts.md) §2.

---

## 6. Notification plan

### 6.1 Schedule, lead time, and the opt-in gate

- The schedule is **manual**: the user names each meal and sets its local time. Bloom never infers a meal from a clock time, and never names a meal the user did not name.
- Default lead time: **60 minutes before the meal**. The user may change it per schedule (not per meal, in the first iteration).
- **Opt-in gate (binding):** reminders stay OFF until **both** conditions hold:
  1. a schedule is saved (`reminder_schedule` + `reminder_meal` rows exist and are not deleted), and
  2. an explicit consent row exists in `consents` with `consent_type = 'meal_reminders'` and `version = <current consent version>` and `revoked_at IS NULL`.
  Until both hold: no OS/browser permission prompt is requested, no outbox row is written, and the UI must not use "you'll be reminded" wording.
- Permission and consent are **separate** state machines. Consent is Bloom's; permission is the OS/browser's. Either can be revoked independently.

### 6.2 Occurrences, local dates and midnight-crossing meals

- Each meal row stores `day_offset ∈ {0, 1}`. The planner materialises occurrences per local date: a meal with `day_offset = 1` belongs to the **next** local date.
- The UI detects a midnight-crossing schedule when a meal's local time is earlier in clock order than the previous meal's, and offers to set `day_offset = 1` explicitly ("this meal is after midnight, on the next day"). This is the shift-worker / late-dinner case and it is **explicit, never inferred**.
- The diary's existing local-date model is respected: `src/lib/dates.ts` builds local-date keys without UTC shifting, and an entry logged late at night stays on the local day. Occurrence local dates use the same rule.
- **Meal role is a label, not an inference.** For a 02:00 meal the user may label it "dinner" or "post-shift meal" — Bloom uses whatever the user set. The planner never reinterprets a role because of the clock.

### 6.3 Timezones and travel

- The schedule stores an **IANA** timezone (e.g. `Europe/Berlin`), matching the existing `timezone` field on diary days and entries and `isValidTimezone()` in `backend/src/validation.ts`.
- Wall-clock meal times are stored as local `HH:mm` + `day_offset`; the UTC instant is **derived** at planning time, never stored as the source of truth. This is what makes travel work: the user's 08:00 breakfast stays 08:00 local when they travel.
- **Travel / timezone change:** when the device's timezone changes, occurrences are re-materialised against the schedule's timezone. Two sub-cases, both explicit in the UI:
  - *Schedule timezone unchanged, device timezone changed* → the plan is re-materialised in the schedule timezone; the user is shown a one-line note ("You're in a different timezone now — reminders still follow your 08:00 meal time in Europe/Berlin, which is 03:00 for you"). Option to follow device time instead.
  - *Schedule timezone edited* → `revision` increments → all outstanding opportunities are invalidated and re-planned (§6.7), and the user is shown the before/after local times before saving.
- The server derives the occurrence instants; the client never uploads an absolute timestamp for a meal.

### 6.4 DST — ambiguous and nonexistent local times

Two cases must be handled deterministically, and the resolution must be **recorded** so it is auditable:

| Case | Example | Policy | Recorded |
| --- | --- | --- | --- |
| **Nonexistent** (spring forward gap) | `Europe/Berlin`, 02:30 on the DST change date | The local time does not exist. Deliver at the **first valid instant after the gap** (i.e. the instant the clock jumps to). | `dstResolution: "nonexistent_shifted_forward"` + the resolved local time |
| **Ambiguous** (fall back overlap) | `America/New_York`, 01:30 on the change date | The local time occurs twice. Use the **first** occurrence (the earlier UTC instant) and never deliver twice. | `dstResolution: "ambiguous_first_occurrence"` |

Implementation notes for the future phase: resolve wall-clock → UTC with `Intl.DateTimeFormat` round-tripping in the target IANA zone (or `Temporal` when available), never with a fixed UTC offset. The resolver must be a **pure function** `(localDate, localTime, tz) → { utcInstant, resolution }` so it can be unit-tested exhaustively. If the resolver cannot produce a unique answer it returns `null` and the occurrence is **skipped** (no notification) rather than guessed — and the skip is recorded with a reason code.

The rule is "one meal, one opportunity, one delivery", whatever the clocks do.

### 6.5 Past-due jobs, replay and dedupe

- **Past-due:** if an occurrence's reminder time passes while the app was closed, the job is **dropped**. It is not delivered late, and it is never delivered after the bedtime boundary.
- **No catch-up after bedtime (binding):** any opportunity whose planned time is after the bedtime boundary is not delivered at all, at any later time. This is a hard rule, not a preference.
- **Replay/dedupe:** the outbox `opportunity_key` derives from the **stable occurrence key**
  — `occ_<sha256(owner_id | meal_id | local_date)>` — **not** from the plan version. The
  plan revision is recorded separately as plan identity and does not create a second
  delivery. A unique constraint on the stable key makes re-running the planner,
  re-delivering after a crash, or a duplicate cron tick **idempotent**: the second attempt
  updates the existing row and produces no second notification. (This replaces the earlier
  formula that included `planVersion`; see
  [`meal-reminder-contracts.md`](meal-reminder-contracts.md) §3 for the deviation record and
  the resolution.)
- **Bounded attempts:** a claim that fails is retried at most a small fixed number of times (proposed: 2 retries) within a short window, then marked `expired` with a reason code. **Unbounded retries are prohibited** — a retry storm is how duplicate alerts happen.

### 6.6 Suppression rules (the complete list)

An opportunity is **not** delivered when any of these hold. Each suppression records a `reason_code`:

| Reason code | Condition |
| --- | --- |
| `consent_missing` | No current-version consent row |
| `consent_revoked` | A revocation row exists |
| `permission_denied` | The transport reports denied/revoked permission |
| `schedule_changed` | `schedule.revision` no longer matches the plan |
| `plan_stale` | Any version key in the plan differs from the current registry/catalogue version |
| `outside_transport_scope` | The transport cannot deliver this kind of job |
| `quiet_hours` | The reminder instant falls inside the quiet window |
| `bedtime_passed` | The planned time is past the bedtime boundary |
| `meal_already_logged` | The user has already logged that meal slot for that local date |
| `meal_skipped` | The user skipped that meal occurrence |
| `meal_disabled` | The meal row is disabled |
| `paused` | Reminders are globally paused |
| `daily_cap_reached` | The day's opportunity count has reached the cap |
| `per_meal_cap_reached` | The per-meal cap has been reached (normally 1) |
| `spacing_violation` | The opportunity is less than the minimum spacing after the previous delivery |
| `no_candidate` | The planner found no suitable catalogue food |
| `clock_skew` | Device time differs from server time beyond the threshold |
| `offline` | The device is offline at delivery time |
| `missed_window` | The job was past due when the app next became available |
| `superseded` | A newer plan replaced this one |

### 6.7 Stale invalidation on edits, deletes and recalculation

- Any schedule edit (time, name, order, enabled flag, lead time, quiet hours, bedtime) increments `revision`.
- On revision change: all `pending` outbox rows for that owner are moved to `superseded`, and a new plan is generated for the affected local dates.
- A catalogue bump (`catalogueVersion` change) invalidates plans that reference the old catalogue; a registry bump (`educationRegistryVersion` / `timingRegistryVersion`) invalidates plans that reference the old registry **so that corrected copy replaces already-queued notifications**.
- A diary edit (a meal logged, deleted, or a portion changed) invalidates that occurrence's opportunity — the `already_logged` suppression fires at delivery time regardless (§6.6), so no re-plan is strictly required for correctness; re-planning is preferred for a better detail card.
- For browser-local transport, pending notifications are held by the **service worker / `UNUserNotificationCenter`**, so stale-job cancellation is an explicit call (`removePendingNotificationRequests(withIdentifiers:)` on Apple [M23]; `getNotifications()` + removal on the web [M21]), issued whenever the schedule revision changes.

### 6.8 Offline and stale data

- The app is offline-first. Reminders are therefore **best-effort**: the client computes and schedules what it can locally; the server plan is the source of truth for what *should* happen.
- Offline state is explicit in the UI ("You're offline — reminders will pick up when you're back"), and no offline delivery is claimed as background delivery.
- Stale catalogue or registry versions are detected by comparing the plan's version keys with the currently published versions at app start and before each scheduling pass.

### 6.9 What bedtime constrains (mechanically)

The bedtime window is derived from the schedule's `bedtime_local_time` and the approved `timingConstraints` registry entries:

| Constraint | Behaviour | Source |
| --- | --- | --- |
| `large_meal_window` (approved) | A meal planned within the window may be reframed to a lighter candidate or suppressed | [M6] |
| `caffeine_window` (approved) | Behavioural education may be attached; **no food is ever removed for containing caffeine**, because the catalogue carries no caffeine data | [M6] |
| `light_exposure` (approved) | Education only | [M6] |
| `caffeine_window_shift` (approved) | Education only; shift-aware phrasing | [M6] |

**Nighttime dietary education is copied from the meal catalogue, not written ad hoc** — the meal catalogue is the only place a meal's contents are known, and it is the source of truth for what was actually eaten.

**Two prohibitions live here and must be tested:**
1. No output of the planner may contain a nutrient→sleep statement.
2. No output may contain a time-of-day nutrient instruction.

Both are enforced by a content test over generated plan payloads (§9, tests 11–12), not by convention.

### 6.10 Caps, spacing and rate limits

| Limit | Default | Configurable? | Rationale |
| --- | --- | --- | --- |
| Opportunities per meal | **1** | no (first iteration) | One meal, one opportunity |
| Opportunities per local date | **3** | yes (initial product heuristic) | Keeps the feature a gentle nudge, not a nag; must be validated with real users |
| Minimum spacing between deliveries | 60 min | yes | Prevents two near-identical alerts |
| Snoozes per opportunity | 1 | yes (default offset 30 min) | A snooze must not become a drip |
| Snooze crossing into quiet hours | prohibited | no | The snooze is dropped, not silently moved |
| Retries | ≤2, bounded | no | Prevents duplicate alerts |
| Catch-up after bedtime | 0 | no | Hard rule |

Caps live in `reminder_preference` and are **versioned with the algorithm**, so a change to a cap changes `algorithmVersion` and is visible in the audit trail.

### 6.11 Privacy of the transport channel

- The payload is the five-field allowlist in §5.2 and is **constant**.
- **Push logs contain no food or health payload.** A log line records: `occurrenceId`, `transport`, `scheduledForUtc`, `attemptedAt`, `outcome`, `reason_code`. No food name, no nutrient, no portion, no meal name, no calorie value.
- **No analytics on notification content.** Product analytics record aggregate counters only — `opportunity_offered`, `opportunity_delivered`, `opportunity_opened`, `opportunity_suppressed` with a reason code. No event carries food or nutrient data.
- `audit_log.metadata` continues to obey the existing rule that it must not contain health payloads.
- The in-app detail is fetched **after** the user opens the app and the session is authenticated, so the food detail is never in a push-visible channel.

### 6.12 Transport adapters and capability boundaries

```ts
type TransportCapability =
  | "unavailable"        // the platform cannot do this at all
  | "permission_required"// capable, but permission is not granted yet
  | "permission_denied"  // capable, but the user blocked it
  | "preview_only"       // capable of showing a preview, but not configured for delivery
  | "configured";        // capable and configured

type PermissionState =
  | "unsupported" | "off" | "pending" | "granted"
  | "granted_provisional" | "denied" | "revoked" | "preview_only";

interface NotificationTransport {
  readonly id: "browser_local" | "ios_local" | "server_push";
  readonly capability: TransportCapability;
  readonly canDeliverInBackground: boolean;
  getPermissionState(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  preview(payload: PrivateNotificationPayload): Promise<{ rendered: boolean }>;
  schedule(job: { id: string; at: string; payload: PrivateNotificationPayload }): Promise<{ scheduled: boolean; reason?: string }>;
  cancel(ids: string[]): Promise<void>;
  listPending(): Promise<string[]>;
}
```

| Transport | Capability today | Background delivery? | Notes |
| --- | --- | --- | --- |
| `browser_local` | **`preview_only`** | **No** | The web Notifications API is limited-availability, secure-context-only and needs a user gesture for the permission prompt [M21]. Mobile browsers need the persistent service-worker form [M21]. **Until a push provider exists, the web app can render an in-app preview of the exact payload and schedule local notifications only while the page is alive — it must never claim background delivery.** |
| `ios_local` | `unavailable` | No | No native app exists; native iOS is Phase 6 in [`phase-plan.md`](phase-plan.md). When it exists it uses `UNUserNotificationCenter`, whose authorization states are notDetermined / denied / authorized / provisional / ephemeral [M24], with `requestAuthorization` [M25][M26] and pending-request management for cancelling stale jobs [M23][M27]. |
| `server_push` | `unavailable` | No | Needs a push provider: Web Push needs VAPID keys and a service-worker subscription whose endpoint is a secret capability URL [M22]; APNs/FCM need provider credentials [M32]. Supabase provides no push delivery service of its own — its example routes through a third-party provider with the token in Edge Function secrets [M32][M33]. |

**Capability boundary rules:**
- The UI derives its state from `capability` + `PermissionState`. A transport in `preview_only` may render the exact notification payload in-app and label it **"Preview only — notifications aren't switched on yet"**. It may never show "sent", "scheduled", "delivered" or "we'll remind you at 12:30".
- A transport in `permission_denied` shows the re-enable instructions for that platform; it never re-prompts automatically (the web permission request must follow a user gesture [M21], and the OS will not re-prompt after a denial on Apple platforms).
- **Revoke handling:** permission state is re-read at app start and before every scheduling pass. A transition from granted to denied/revoked immediately cancels outstanding jobs and moves the UI to `denied`/`revoked`, and the schedule remains saved (the user can re-enable later).
- Denied and revoked are **distinct UI states** even though the underlying web API reports both as `denied`: the web API cannot distinguish "never granted" from "revoked", so Bloom infers revoked only from its own stored history, and says so.

### 6.13 Delivery-time auth and ownership recheck

Every delivery passes through a **transactional claim → recheck → expire** step (§7.5). The recheck verifies, in one transaction:

1. **Ownership** — the job's `owner_id` still exists and the requesting principal matches it.
2. **Consent** — a current, non-revoked consent row exists for the reminder consent type and version.
3. **Schedule** — the plan's `schedule.revision` still matches the live schedule.
4. **Plan freshness** — the plan's version keys still match the live catalogue and registry versions.
5. **Permission** — the transport still reports `granted` (for client-side transports).
6. **Quiet hours / bedtime** — the instant is still outside the quiet window and before the bedtime boundary.
7. **Diary state** — the meal is not already logged, skipped or disabled.
8. **Caps and spacing** — the daily cap and the minimum spacing are not violated.

Any failure ⇒ the row moves to `suppressed` with the matching reason code and **nothing is delivered**. There is no path that delivers a payload without passing all eight checks.

---

## 7. Supabase plan (proposed — **no schema change now**)

### 7.1 Ownership and RLS

Every proposed table is owner-scoped with `auth.uid() = owner_id` policies on SELECT/INSERT/UPDATE/DELETE plus `WITH CHECK` on writes, mirroring [`threat-model.md`](threat-model.md). `anon` has no policies on any private table. `reminder_plans` and `reminder_outbox` have **no client policies at all** — they are service-role only, exactly like `diary_day_totals` and `recommendation_responses`.

### 7.2 Who may write what

| Operation | Client (authenticated) | `service_role` (server) |
| --- | --- | --- |
| Read own schedule / preferences | yes | yes |
| Write own schedule / preferences | yes (optimistic concurrency on `revision`) | yes |
| Append consent rows | yes (insert only; no update/delete) | yes |
| Revoke consent | no (append a revocation row via a service flow) | yes |
| Read own plans / opportunities | yes (read-only) | yes |
| Write plans | no | yes |
| Write / claim / complete outbox rows | no | yes |
| Write to `nutrient_education` / `timing_constraints` | no | yes (published by a curation flow) |
| Write `push_subscriptions` | no | yes |

### 7.3 Consents

- Reuse the existing `consents` table with `consent_type = 'meal_reminders'` and `version = <consent policy version>`. The unique constraint `(user_id, consent_type, version)` plus `revoked_at` gives append-only semantics with revocation recorded as a new row — consistent with the existing policy in [`contracts.md`](contracts.md).
- Consent is required **and current**: a consent for an older policy version does not authorise a new schedule, and the UI must show the new consent panel before any reminder is armed (state `stale` in the research doc's §8.1).

### 7.4 Deterministic versioned plans

- `reminder_plan` is written by the planner running as `service_role`, keyed by `(owner_id, local_date, plan_version)`.
- The planner is a **pure function** of its inputs (§4). Two runs with identical inputs produce byte-identical payloads; the `inputRevision` hash makes that checkable.
- `expires_at` bounds plan validity (proposed: end of the local date plus a short grace period) so stale plans are collectable.

### 7.5 Outbox pattern, idempotency and transactional claim

```
planner (service_role, one transaction)
  ├── upsert reminder_plan (idempotent on owner + local_date + plan_version)
  └── insert reminder_outbox rows (idempotent on opportunity_key)
         │
         ▼
dispatcher (pg_cron tick → Edge Function, or pgmq consumer)
  ├── BEGIN
  ├── SELECT ... FROM reminder_outbox
  │      WHERE state = 'pending' AND scheduled_for_utc <= now()
  │      ORDER BY scheduled_for_utc, id
  │      FOR UPDATE SKIP LOCKED LIMIT n
  ├── UPDATE ... SET state='claimed', claim_token=?, claim_expires_at=now()+interval
  │      WHERE id = ANY(claimed_ids) AND state='pending'
  ├── recheck all eight conditions (§6.13) for each claimed row
  │      ├── pass   → keep 'claimed', commit, then hand to the transport
  │      └── fail   → UPDATE state='suppressed', reason_code=?, commit
  └── COMMIT
        │
        ▼
after transport attempt
  └── UPDATE ... SET state='delivered', delivered_at=?, outcome=?
      (or state='expired' after the bounded retry budget)
```

**Why `FOR UPDATE SKIP LOCKED`:** two concurrent dispatcher ticks must not claim the same row, and a skip-locked scan lets the second tick take the next rows instead of blocking. Combined with the unique stable occurrence key (`unique (owner_id, occurrence_key)`), a single logical occurrence can own only one delivery row. That makes the **delivery identity** idempotent: identity derives from the **stable occurrence key**, and the plan revision is recorded separately as plan identity. **Exactly-once network delivery is never claimed** — an ambiguous transport outcome is terminal and is not automatically retried. [`meal-reminder-contracts.md`](meal-reminder-contracts.md) §3 and §6.3 are the corrected contract.

**Why the claim expires:** if a dispatcher dies mid-claim, the row would otherwise stay `claimed` forever. `claim_expires_at` returns it to `pending` — bounded by the retry budget so it cannot loop indefinitely.

**Supabase primitives (verified):**
- **Supabase Cron** is built on `pg_cron`; jobs live in a `cron` schema and each run and status is recorded in a job-run-details table; a job can run SQL or make an HTTP request such as invoking an Edge Function; Supabase recommends no more than 8 concurrent jobs and no more than 10 minutes per job [M29]. → Use one dispatcher job, not one per user.
- **Scheduling Edge Functions** shows the `pg_cron` + `pg_net` pattern with the project URL and secret key held in **Supabase Vault** — the publishable key must not be used because it is public, and any role able to log in to the database can read the secret while the request is queued [M30]. → The dispatcher runs with a Vault-backed secret; the publishable key is never used for server-to-server calls.
- **Supabase Queues** (`pgmq`) offers guaranteed delivery and exactly-once delivery to a consumer **within a customizable visibility window**, with messages durable in Postgres and authorization via API permissions and RLS [M31]. → A `pgmq` queue is a viable alternative to the hand-rolled outbox dispatcher, and its visibility window maps directly onto the claim-expiry semantics above. **Recommendation: keep the transactional outbox as the source of truth for *what should happen*, and optionally use `pgmq` for the delivery hand-off.**
- **Edge Function secrets** are the correct home for provider credentials, configured separately for local and production [M33].

### 7.6 Export and delete semantics

| Data | Export | Delete |
| --- | --- | --- |
| `reminder_schedule`, `reminder_meal`, `reminder_preference` | Included in the owner export payload (schedule, meals, times, timezone, bedtime, quiet hours, caps, revisions) | Hard delete with the owner (or soft-delete with `deleted_at` and a retention job, consistent with `diary_entries`) |
| `consents` rows for `meal_reminders` | Included (type, version, granted/revoked timestamps) | Retained as part of the audit record, consistent with the existing append-only consent design |
| `reminder_plan` | Not part of the default export (derived data, reproducible) — but exportable on request | Cascade delete |
| `reminder_outbox` | Not exported (operational) | Cascade delete |
| `reminder_opportunity` rows inside the plan payload | Not exported | Cascade delete |
| `push_subscriptions` (when it exists) | Included only as an opaque endpoint identifier, never the key material | Hard delete on revocation or account deletion |

Account deletion must cancel every pending job (including browser-local pending notifications) before the rows are purged, and the deletion job must be reflected in `account_deletion_jobs` exactly as the existing design intends.

### 7.7 No keys, no console, no deployment

This plan does **not** require the owner to create a hosted Supabase project, install anything, provide a service-role key, or configure a push provider. Every item above is a design that can be implemented locally against the existing scaffold (which itself is currently blocked on Docker — see [`testing.md`](testing.md)).

---

## 8. Files and interfaces to implement later

**None of these exist yet. Creating them is a later phase and requires approval.**

### 8.1 Frontend (`src/`)

| Path | Purpose | Key exports |
| --- | --- | --- |
| `src/data/mealRoles.ts` | Versioned meal-role plausibility for the 28 catalogue foods; **no allergen inference** | `MEAL_ROLES`, `mealRoleVersion`, `rolesForFood(foodId)` |
| `src/data/nutrientEducation.ts` | Client-safe mirror of the approved education registry | `NUTRIENT_EDUCATION`, `EDUCATION_REGISTRY_VERSION`, `educationFor(entryKey)` |
| `src/data/timingConstraints.ts` | Behavioural timing constraints only — **no nutrient-timing kind** | `TIMING_CONSTRAINTS`, `TIMING_REGISTRY_VERSION` |
| `src/lib/mealPlan.ts` | The deterministic planner (§4) | `planMealOpportunities(input): MealPlan`, `PlanVersion` |
| `src/lib/mealOccurrences.ts` | Occurrence materialisation, day offsets, quiet hours, bedtime window | `materializeOccurrences(...)`, `withinQuietHours(...)`, `beforeBedtime(...)` |
| `src/lib/localTime.ts` | Wall-clock → UTC resolution with DST disambiguation | `resolveLocalTime(localDate, localTime, tz): { utcInstant, resolution } \| null` |
| `src/lib/reminderSchedule.ts` | Schedule CRUD, revision handling, serialisation | `ReminderSchedule`, `upsertSchedule(...)` |
| `src/lib/notificationPayload.ts` | The private payload builder (constant three-line copy, opaque id derived from the stable occurrence key) | `buildPrivatePayload(occurrenceKey): PrivateNotificationPayload` |
| `src/lib/notificationTransport.ts` | Transport interface + capability detection + browser-local adapter | `NotificationTransport`, `detectBrowserTransport()`, `PermissionState` |
| `src/state/ReminderContext.tsx` | Reminder state, permission machine, consent, plan state | `ReminderProvider`, `useReminders()` |
| `src/components/ReminderScheduleScreen.tsx` | Schedule editor (states in research §8.2) | — |
| `src/components/NotificationPermissionCard.tsx` | Permission + consent states (research §8.1) | — |
| `src/components/MealOpportunityCard.tsx` | In-app opportunity detail (§5.1) | — |
| `src/components/BedtimeEducationCard.tsx` | Behavioural bedtime education | — |
| `src/components/NotificationPreview.tsx` | **Preview-only** renderer of the exact private payload | — |

### 8.2 Backend (`backend/`)

| Path | Purpose | Key exports |
| --- | --- | --- |
| `backend/src/meal-planner.ts` | Server-side planner (same algorithm, same versions) | `planForOwner(...)` |
| `backend/src/notification-outbox.ts` | Outbox insert/claim/complete with idempotency keys | `enqueueOpportunities`, `claimDue`, `completeDelivery` |
| `backend/src/transport.ts` | Transport interface + server-push adapter (blocked) | `Transport`, `createTransport(...)` |
| `backend/src/local-time.ts` | Server-side DST resolution | `resolveLocalTime(...)` |
| `backend/types/index.ts` | **Additions only:** `MealPlan`, `MealOpportunity`, `PrivateNotificationPayload`, `ReminderSchedule`, `ReminderPreference`, `PermissionState` | — |

### 8.3 Supabase (not applied in this phase)

| Path | Purpose |
| --- | --- |
| `supabase/migrations/<timestamp>_meal_reminders.sql` | The proposed tables, RLS policies, constraints, indexes, grants |
| `supabase/tests/rls_meal_reminders.sql` | pgTAP cross-owner isolation tests (see §9) |
| `supabase/functions/notification-dispatcher/` | The dispatcher Edge Function (claim → recheck → deliver → complete) |
| `supabase/functions/notification-dispatcher/cron.sql` | The `pg_cron` + `pg_net` schedule that invokes the dispatcher |

### 8.4 Open API/contract additions to `contracts.md` (proposed, for a later phase)

```
GET    /reminder-schedule                 → schedule + preferences + permission state
PUT    /reminder-schedule                 → upsert (idempotent by revision)
DELETE /reminder-schedule                 → cancel + soft delete
POST   /reminder-consent                  → append a consent row
GET    /reminder-plans/:localDate         → the deterministic plan for a local date
GET    /reminder-opportunities/:id        → detail for one opaque opportunity id
POST   /reminder-opportunities/:id/snooze → snooze (bounded, one per opportunity)
POST   /reminder-opportunities/:id/skip   → skip this occurrence
POST   /reminder-pause                    → pause all reminders (cancels pending jobs)
```

Every one of these is owner-scoped and authenticated; `GET /reminder-opportunities/:id` resolves the opaque id **after** session authentication, so an id alone reveals nothing.

---

## 9. Minimal acceptance tests

These are the **minimum** set that would have to pass before the feature could be considered working. They are written as intent, not as code, and none has been written or executed.

### 9.1 Planner

1. **Determinism** — the same inputs (schedule revision, preferences, diary, catalogue, registries) produce byte-identical plan payloads and identical `inputRevision`.
2. **No clock reads** — planning for a past local date produces the same result as the original run for that date.
3. **Serving-based ranking** — the chosen candidate's portion equals the catalogue's first listed serving; a food is never proposed at an implausible portion for its meal role.
4. **Per-100 g trap** — a regression fixture asserts the plan does not nominate a per-100 g maximum (for example a 28 g handful of sunflower seed kernels as a meal, or 30 g of raw spinach as the lunch answer).
5. **Null ≠ 0** — a food whose catalogue value is `null` for the focus nutrient never produces a contribution, a percentage, or a claim.
6. **Repeat suppression** — the same `foodId` never appears in two opportunities on one local date; the same focus nutrient is not used twice when an alternative exists.
7. **Role plausibility** — cooked oatmeal is never proposed for dinner; a role-impossible food is never selected.
8. **Exclusions** — a food tagged `dairy` is never proposed when `dairy` is excluded; `matchesPreferences` behaviour is unchanged from the existing engine.

### 9.2 Content safety (the tests that protect the evidence boundary)

9. **No deficiency language** — no generated string matches a prohibited-term list (deficient, low in, short of, catch up, make up for, at risk of deficiency, must, missing).
10. **No nutrient→sleep statement** — no generated string links a nutrient id to sleep, insomnia, rest, wind-down or bedtime benefit. Enforced over every registry entry and every generated plan.
11. **No time-of-day nutrient instruction** — no generated string pairs a nutrient id with a clock time or a meal slot as an instruction.
12. **No personal ceiling** — no upper limit value is ever rendered against a user's total; upper-limit education carries no numeric limit in a user-facing position.
13. **Allergen claims** — no generated string contains an allergen-free or contains-no- claim; copy says "based on the exclusions you set".
14. **Generic payload** — the serialised `PrivateNotificationPayload` contains only the four allowlisted fields and is byte-identical across different meals, foods and users.

### 9.3 Notification behaviour

15. **Opt-in gate** — with no saved schedule, or with a schedule but no current consent, no outbox row is written, no permission prompt is requested, and no "you'll be reminded" string is rendered.
16. **One per meal, three per day** — a four-meal schedule with a cap of 3 yields exactly 3 opportunities, at most one per meal.
17. **Spacing** — two opportunities scheduled 10 minutes apart are reduced to one delivery with reason `spacing_violation`.
18. **Quiet hours** — an opportunity inside the quiet window is suppressed with `quiet_hours`, not deferred to after the window.
19. **Bedtime** — an opportunity after the bedtime boundary is never delivered, including when it becomes past due.
20. **Past due** — a job that missed its window is dropped with `missed_window`; it is never delivered later, and never after bedtime.
21. **Already logged** — logging the meal after the plan was created suppresses the delivery with `meal_already_logged`.
22. **Skipped** — a skipped occurrence is not delivered, with `meal_skipped`.
23. **Paused** — pausing cancels pending jobs with `paused` and stops new ones.
24. **Stale invalidation** — a schedule edit increments the revision and supersedes outstanding rows; a registry version bump supersedes queued opportunities so the corrected copy replaces the queued notification.
25. **Idempotent replay** — running the planner twice, or running two dispatcher ticks concurrently, produces one delivery and one outbox row per `opportunity_key`.
26. **Bounded retries** — a failing transport attempt is retried at most twice and then expires; it does not produce a third alert.
27. **Revoke handling** — a transition from granted to denied/revoked cancels pending jobs and moves the UI to the denied/revoked state.
28. **Preview honesty** — in `preview_only` capability the UI renders the preview and never displays "sent", "scheduled" or "delivered"; a test asserts those strings are absent in preview mode.

### 9.4 Time and locale

29. **DST nonexistent** — a 02:30 meal on a spring-forward date resolves to the first valid instant after the gap and records `nonexistent_shifted_forward`.
30. **DST ambiguous** — a 01:30 meal on a fall-back date resolves to the first occurrence and produces exactly one delivery.
31. **Unresolvable** — a resolver that cannot produce a unique instant returns null and the occurrence is skipped, not guessed.
32. **Midnight crossing** — a meal with `day_offset = 1` is materialised on the next local date and matched to the correct diary day.
33. **Timezone change** — changing the device timezone re-materialises occurrences in the schedule timezone and shows the before/after local times.
34. **Travel** — the meal stays at its configured local wall-clock time in the schedule timezone regardless of where the device is.
35. **Local date** — an entry logged at 23:50 local stays on that local date, matching the existing `src/lib/dates.ts` behaviour.

### 9.5 Server and isolation

36. **Cross-owner read** — owner B cannot read owner A's schedule, plan, opportunity or outbox row (pgTAP).
37. **Cross-owner write** — owner B cannot insert or update owner A's rows, including by forging `owner_id` (pgTAP).
38. **Service-role boundary** — the anon and authenticated roles have no policies on `reminder_plans` and `reminder_outbox`.
39. **Delivery-time recheck** — a job whose consent was revoked between enqueue and delivery is suppressed with `consent_revoked` and nothing is delivered.
40. **Append-only consent** — a client can insert a consent row but cannot update or delete one.
41. **Export completeness** — the owner export contains the schedule, meals, timezone, bedtime, quiet hours and caps.
42. **Delete** — account deletion removes the schedule, plans and outbox rows and cancels pending notifications.

> **Execution status.** None of these tests exist yet. The RLS subset (36–42) requires a local Postgres/Supabase instance and **cannot be executed in this environment** because Docker/Podman is unavailable — the same blocker recorded in [`testing.md`](testing.md). No claim of RLS correctness is made anywhere in this plan.

---

## 10. BLOCKED external capabilities

These are **not** planned workarounds; they are external capabilities that do not exist yet. None of them can be resolved from inside this repository.

| # | Capability | Status | Why it blocks | What it needs |
| --- | --- | --- | --- | --- |
| 1 | **Push provider** (Web Push with VAPID, or APNs/FCM/Expo) | **BLOCKED** | The transport adapter is `preview_only` until a provider exists. Supabase provides no push service of its own; its example routes through a third-party provider [M32] | Provider account, VAPID key pair or APNs/FCM credentials, a secret in Edge Function secret storage [M33] |
| 2 | **OS/browser notification permission** | **BLOCKED** (user action) | The web permission prompt must follow a user gesture [M21]; Apple will not re-prompt after a denial [M24] | The user granting it; a denied/revoked state that we can read but not override |
| 3 | **Native iOS transport** | **BLOCKED** | No native app exists; native iOS is Phase 6 in [`phase-plan.md`](phase-plan.md). `UNUserNotificationCenter` states and the calendar trigger are needed for a wall-clock meal schedule [M23][M24][M27][M28] | An approved native project, a signed build, and an APNs entitlement for remote push |
| 4 | **HTTPS deployment + service worker** | **BLOCKED** | Web notifications require a secure context [M21] and mobile needs the persistent service-worker form [M21] | A deployed origin with a service worker and a valid certificate |
| 5 | **Database schema change** | **BLOCKED** for this phase | No migration is applied in Phase 1 by instruction | Approval to add the §3.2 tables and RLS policies |
| 6 | **Docker/Postgres runtime** | **BLOCKED** | RLS tests cannot be executed here | Docker or Podman, so `supabase start` and `supabase test db` can run |
| 7 | **Hosted Supabase project + service-role key** | **BLOCKED** and **not requested** | The outbox dispatcher needs a service-role or Vault-backed secret [M30] | Owner action, deliberately out of scope for a scaffold plan — no keys are requested by this document |
| 8 | **Clinician/RD sign-off on copy** | **BLOCKED** | Required by the prior research policy (§8 of [`../research/nutrition-recommendations.md`](../research/nutrition-recommendations.md)) and by the FTC substantiation standard [M20] | A reviewer to approve each registry entry and each user-facing sentence |
| 9 | **Legal review** | **BLOCKED** | Intended-use framing, claim classification and consumer-health-data obligations need counsel [M17][M18][M19][M20] | Counsel, for launch |
| 10 | **Allergen metadata source** | **BLOCKED** | No allergen claim can be made from the catalogue's partial tags (§4.6) | A licensed or authoritative allergen dataset with its own provenance and review |
| 11 | **Catalogue size** | **Constraint, not a blocker** | 28 foods is tight for three meals a day with repeat suppression; the planner will legitimately hit `no_candidate` on some days | A larger published catalogue (the ingestion pipeline is Phase 3 in [`phase-plan.md`](phase-plan.md)) |
| 12 | **Background delivery guarantee** | **BLOCKED** | Even with a provider, delivery is best-effort and platform-dependent; browser push quotas differ by browser [M22] | Honest product copy that never promises delivery |

---

## 11. Open questions carried into implementation

| # | Question | Owner |
| --- | --- | --- |
| 1 | Is `pgmq` the dispatcher transport, or a hand-rolled claim loop over the outbox? | Engineering |
| 2 | Minimum-spacing value (proposed 60 min) and whether spacing applies across snoozes | Owner + Engineering |
| 3 | Whether the daily cap of 3 should count snoozes separately | Owner |
| 4 | Whether `role` is stored at all, given the recommendation to use only the user's own meal name | Primary |
| 5 | Whether the plan is recomputed on the server or only locally while offline (both are needed; which is authoritative when they disagree) | Engineering |
| 6 | Whether `day_offset` is user-facing or inferred with confirmation | Primary |
| 7 | Retention window for `reminder_outbox` and `reminder_plan` rows (proposed 30 days) | Engineering + privacy |
| 8 | How a revoked permission is distinguished from a never-granted one in the web transport, given the API reports both as `denied` | Engineering |
| 9 | Whether the education registry is edited in-app (for the owner) or via SQL/migration only | Engineering |
| 10 | Whether `no_candidate` should surface a "tell us what you ate" fallback rather than silence | Primary |

---

*This document is a plan. It records no implementation, asserts no test results, and makes no regulatory determination. Regulatory and clinical review are required before any user-facing claim ships.*
