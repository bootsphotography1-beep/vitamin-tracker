# Mike for the web — implementation plan

**Date:** 2026-12-03 · **Status:** approved by owner 2026-12-03 (no code written yet)
**Orchestrator:** Claude Opus 5.5 · **Vice orchestrator:** GPT-6.2 Sol (high) · **Workers:** Claude Haiku 5.5, GPT-6 Luna, Claude Sonnet 5.5 for the heavy tickets
**Research behind it:** [`docs/research/web-version/`](../research/web-version/README.md). It has 39 public screenshots, a codebase audit and six 1440 px wireframes, and a separate worker checked it with zero findings left open.

---

## 1. What the research changed

1. **Mike already has a desktop shell.** At ≥1024 px `App.tsx:84,240` renders `DesktopApp`: a left rail (216 px), a main column (≤808 px) and a "Today so far" panel (≤416 px). It shares the same reducer and screens. The web version is mostly **finishing and hardening that shell**, not a rewrite.
2. **The real blockers are about the web, not about layout** (audit risks 1–4):
   - **No URL routing.** Back, refresh and links all land on Today.
   - **Two tabs overwrite each other's diary.** There is one `bloom:v1` blob and no `storage` listener, so food can be lost silently.
   - **No diary sync.** The Supabase tables exist, but no client code uses them, so web and iPhone would be two separate diaries.
   - **No hosting for the app.** `wrangler.jsonc` and `vercel.json` only serve `landing/`.
3. **Competitor evidence is mobile and promotional only.** Both Cronometer and MyFitnessPal put their web apps behind accounts, and their help centres blocked automated access. Nothing below claims a competitor's desktop behaviour as observed. Two orchestrator notes from general knowledge are marked *(unverified)*.

## 2. Reference direction: what we take from whom

| Source | We take | We leave |
|---|---|---|
| **Cronometer** | Nutrient depth as the identity of the page. A compact energy summary above the diary (CRO-03), meal headers that carry their kcal/P/C/F totals, and grouped nutrient targets as percent bars. *(unverified: on its desktop web app the full nutrient-target panels sit below the diary.)* | Expenditure/burned rings (Mike has no activity source). Segmented dashboard tabs. |
| **MyFitnessPal** | The **dense diary table** with a footer of **Totals / Your goal / Remaining** rows *(unverified: classic desktop diary)*, the calorie "x / goal · y left" line (MFP-07), and visible per-meal actions. | Premium-gated logging. Bottom tab bar. Ads and marketing chrome. |
| **MacroFactor** | Range chips on trends (MCF-03), food rows that show P/F/C inline with a visible edit control (MCF-01), and Eaten ↔ Left toggle. | Hour-timeline log (Mike groups by meal). |
| **Carb Manager** | A per-meal "nutrient · value · % of goal" table (CBM-01), applied to Mike's six micronutrients. | — |

**Brand:** Stone & Tide (`DESIGN.md`, `app.css` §0) is the source of truth. PRODUCT.md's coral/emerald text is stale and is fixed in ticket W-12. No new tokens or type sizes. Pattern-level reference only: no competitor logos, art or copy.

## 3. Target experience (desktop, 1440 px)

The wireframes are in [`synthesis.md` §6](../research/web-version/synthesis.md). They are accepted as the starting layout, with these orchestrator calls:

- **Shell:** rail (Today · Trends · Mike · You, plus a primary **Add food** button), main column and context panel. There are two fixed width presets, so the layout does not jump between pages (D1). The rail highlights the parent page when you are on one of its sub-pages (D21).
- **Today:** a dense meal table with 40 px rows and the columns Food · Serving · kcal · P · C · F · ⋯ (D3). Each meal header shows its totals and "% of day" (D4), and the ⋯ button stays visible on every row (D5). **New, from MFP:** a table footer with **Totals / Goal / Remaining** rows. The context panel holds one summary (kcal, three macros, six micronutrients, Eaten/Left toggle). It replaces the duplicate `GuidancePanel` (D2, D12).
- **Add food:** a split view, with search and results in the main column and portion plus a live "this adds / day after" readout in the context panel (D9). One entry point offers Search · Barcode · Photo · Voice · Quick log · Custom. Barcode and photo honestly fall back to a file picker on desktop (D10).
- **Trends:** a Daily | Range switch, range chips 7d/30d/90d, and a grouped nutrient table: Macros · Vitamins · Minerals, as in Cronometer (D13, D14).
- **Nutrient detail** gets its own linkable page (D15). **Mike** cards get "Why this?" (D16), adding from them only prefills a log and never logs silently (D17), and Ask Mike sits in the context panel (D18). **You** is a settings list with a status panel that truthfully says "this browser only" (D19, D20).
- **Desktop input:** keyboard (`A` add, `/` search, ↑↓ Enter Esc, `E` edit, `Del` delete with Undo), hover states, and a 2 px accent focus ring (D6, D8). With a fine pointer, rows are 40 px and icon buttons 32 px; with a coarse pointer (iPad) they keep 48 px (D7).
- **768–1023 px (new):** rail collapses to icons, the main column stays, and the context panel becomes a toggleable drawer. This replaces today's letterboxed 560 px phone strip.

## 4. Phases and tickets

The VO may refine the breakdown, not the goal or the acceptance criteria. Testers are never the authors of the work they check. Max 3 review rounds per ticket.

### Phase 0 — Baseline (no code changes)
| # | Ticket | Model |
|---|---|---|
| W-00 | Render the current desktop shell at 768/1024/1280/1440 in light and dark, and save screenshots. Confirm or refute: the `dailyPlan` fall-through (audit risk 8), whether swipe-delete is reachable by mouse, the `outline:none` focus gaps, and the bundle size and first-load time. | Haiku |

### Phase 1 — Web foundations (blockers; mostly invisible)
| # | Ticket | Model |
|---|---|---|
| W-01 | **URL routing**, built in-house with no new dependency. Two-way sync between the reducer state (`view`, `nutrientDetail`, `search.open`, `portion`, `mealIdeaKey`) and `history`. Routes: `/`, `/day/:date`, `/add`, `/trends`, `/trends/:nutrient`, `/mike`, `/mike/idea/:key`, `/you/:section`. Back/forward, refresh and deep links all work. The phone shell keeps its current behaviour. | Sonnet |
| W-02 | **Multi-tab safety.** A `storage` listener on `bloom:v1` triggers `reloadDiary` and a "Changed in another tab" notice. A **stale-write guard** stores a revision number in the blob, compares it before saving, and on a mismatch re-reads and merges by entry id (never drops food). Includes unit tests for two simulated tabs. | Sonnet |
| W-03 | **Breakpoints.** Add the 768–1023 tablet layout, and keep in-progress form text and scroll position when the window crosses 1024 px (no full remount, or state lifted). | Luna |
| W-04 | **Hosting config, no deploy.** A Cloudflare Pages config for the app's `dist/`, separate from the `mike-beta` landing project. Includes an SPA fallback and `_headers` (CSP, nosniff, frame-deny, referrer). It also documents the Supabase redirect URL and CORS origin entries the owner must add. | Haiku |

### Phase 2 — Desktop screens (the Cronometer/MFP layer)
| # | Ticket | Model |
|---|---|---|
| W-05 | **Today table**: D3/D4/D5/D6, the Totals/Goal/Remaining footer, roving tabindex, hover and focus actions, Undo delete. | Sonnet |
| W-06 | **Context summary**: merge `GuidancePanel` with the Summary Console content, plus the Eaten/Left toggle (D2, D12). | Luna |
| W-07 | **Add food split** (D9–D11) with real dialog semantics, focus return to the originating row, and keyboard flow. | Luna |
| W-08 | **Trends Range table and nutrient detail page** (D13–D15), using local history and honest "not enough days" states. | Luna |
| W-09 | **Mike page and docked Ask Mike** (D16–D18), with offline/unreachable states. | Haiku |
| W-10 | **You/settings list and status panel** (D19, D20), including the storage size readout. | Haiku |
| W-11 | **Desktop polish**: focus ring D8, hover states, pointer-fine sizing D7, rail parent highlight D21, and fitting the header into the 216 px rail. | Haiku |
| W-12 | Docs: update `PRODUCT.md` (platform becomes iOS + web; brand becomes Stone & Tide) and add a `DESIGN.md` §5 for desktop. | Haiku |

### Phase 3 — Accounts and sync (gated on the owner's decision, own plan)
Supabase diary sync on the existing schema (`diary_entries.client_entry_id`, `edit_version`, soft delete). Also: moving a guest diary into an account (`guest_migrations`), signing out across tabs, allow-listing the web origin, and a security review of the session token in `localStorage` with the CSP. **Sonnet** builds it; an independent Sonnet reviewer checks it.

### Phase 4 — Verification and release
| # | Ticket | Model |
|---|---|---|
| W-T1…n | Testers per phase: Playwright at 768/1024/1280/1440 in light and dark, keyboard-only runs, axe, `prefers-reduced-motion`, and two-tab data-loss tests. The existing 845 unit and 121 e2e tests must stay green, including the phone viewports. | Haiku (tester ≠ author) |
| W-F1…n | Fixers for confirmed findings; loop until zero open issues. | original author's model |
| W-R | Preview deploy, **only after the owner authorizes it**. | Haiku |

## 5. Acceptance criteria (the whole web version, phases 0–2 and 4)

1. At 1440, 1280 and 1024 px every page uses the rail + main + context shell with no horizontal scroll. 768–1023 px uses the tablet layout. Below 768 px the phone app is unchanged.
2. Every page has a URL. Back/forward, refresh and pasted deep links (`/trends/iron`, `/day/2026-12-01`) land on the right page.
3. Two tabs logging alternately lose no food (automated test), and the other tab shows the change notice.
4. Today shows the meal table with the Totals/Goal/Remaining footer. Every row action can be reached by mouse and by keyboard alone.
5. Add food works end to end with the keyboard only (`A` → type → ↓ → Enter → Enter). Focus returns to the table afterwards.
6. Unknown nutrient values show `—`. The UI never claims sync or camera abilities it does not have.
7. axe reports no serious or critical issues. AA contrast holds in light and dark. Reduced motion is respected.
8. The full existing unit and e2e suites pass, and the phone screenshots match the current baseline.
9. Screenshots of each page at 1440/1024/768 in light and dark, which the orchestrator inspects personally.

## 6. Constraints

- **The uncommitted owner work must land first.** `src/App.tsx`, `AppStateContext.tsx` and `app.css` are modified in the working tree, and those are exactly the files this plan touches. Implementation starts on a new branch `feature/web-version`, in a worktree created after that work is committed.
- No new runtime dependencies without owner approval (routing is built in-house; charts reuse existing SVG patterns).
- No pushes, deploys, Supabase config changes or account creation without explicit owner authorization.
- Workers write only the files their ticket names, and no two workers edit the same file at once. W-01, W-02 and W-05 all touch `AppStateContext.tsx`, so they run in sequence.

## 7. Owner decisions (2026-12-03)

1. **Sync scope:** local-only first. The web version says "stored in this browser". Phase 3 sync must land before any public launch.
2. **Diary density:** dense table with Totals / Goal / Remaining rows.
3. **Hosting:** Cloudflare Pages, as a separate project from the `mike-beta` landing page. Config only; no deploy without go-ahead.

---

## 8. Addendum (owner, 2026-12-03, second turn): unified icons, trend lines, sync for account holders

**Owner direction:** MacroFactor's UI (screenshot `docs/research/web-version/screens/macrofactor/03-trends-three-panel-site.png`) is highly unified. Use it as **visual inspiration only**: draw our own icons and trend charts in the same spirit, and never trace or copy its glyphs, charts, copy or layout. Apply this to **both the web version and the iPhone app**. Then continue the local build. Diaries **sync between web and iPhone when the user has an account**. Guests stay local-only, as decided in §7.

### 8.1 What we take from the reference (pattern level)
- **One icon language everywhere:** one stroke weight, rounded caps and joins, one optical size, the same glyph for the same idea on every screen. Row actions are circular `+` buttons on a sunken fill. Add modes are icon + label tabs. A small flame-style energy glyph sits inline beside kcal numbers.
- **Trend charts:** a smoothed trend line with point markers over a faint raw series, a soft range band, dashed horizontal gridlines with the axis labels on the right, sparse date ticks, an **Average / Difference** stat pair above the chart with the date range, a pill segmented range control, a legend row, and an "Insights & data" card listing changes over 3/7/14/30 days with mini sparklines and direction glyphs.

### 8.2 Mike's own specification (orchestrator design decisions)
**Icon system (`src/components/ui/Icon.tsx`, it replaces ad-hoc SVGs, emoji and `FieldIcon` and `MealIcon` call sites):**
- 24-unit viewBox, `stroke="currentColor"`, stroke-width 1.75, `stroke-linecap` and `stroke-linejoin` round, no fills except small dots.
- Sizes 16 / 20 / 24 by prop; default colour inherits ink.
- All glyphs are drawn new for Mike, about 40 of them: nav (today, trends, mike, you), add, search, barcode, camera/photo, mic/voice, quick-log, custom/label, library/saved, recent/clock, energy (flame-like but our own drop-flame shape), protein/carbs/fat letters stay text, meals (breakfast, lunch, dinner, snacks), edit, copy, delete, more, close, back, chevrons, check, info, warning, sync states (synced, syncing, offline, error), lock/account, settings rows (reminders, rhythm, timing, education, help, export, appearance), trend-up / trend-down / steady, calendar, weight, water, sleep.
- An inline icon button is a 32 px circle on `--mike-sunken` with a 16 px glyph for a fine pointer, and a 44 px hit area for a coarse pointer.
- No icon libraries and no new dependencies.

**Trend chart (`src/components/charts/TrendChart.tsx`, hand-built SVG, shared by phone and web):**
- **Header:** "Average" and "Difference" labels at 13/500 `--mike-ink-2`. Values 28/700 tabular with the unit at 13/500 `--mike-ink-2`. Date range caption 13/500 `--mike-ink-3`.
- **Trend line:** 2 px `--mike-accent`, monotone-cubic smoothing (the trend is a 7-day exponential moving average where that makes sense, e.g. kcal and weight). Point markers are 5 px circles filled `--mike-surface` with a 1.5 px accent stroke, shown only when there are ≤ 45 points.
- **Raw daily series:** 1.5 px `--mike-ink-3` at 45% opacity.
- **Range band:** `--mike-accent` at 12% opacity, only where a range is meaningful.
- **Target line:** 1 px dashed `--mike-ink-2` with a "Target" label, for nutrients.
- **Grid:** horizontal only, 1 px `--mike-rule`, dash `2 4`, 4–5 lines; axis labels right-aligned on the right edge, 12/500 `--mike-ink-3` tabular. X axis has 5–6 date ticks at 12/500 `--mike-ink-3`.
- **Range control:** pill segmented 1W · 1M · 3M · 6M · 1Y · All. Active is `--mike-cta` fill with `--mike-on-cta` text; inactive is transparent on `--mike-sunken` track. Ranges longer than the stored history are disabled with a tooltip ("Only N days logged").
- **Legend:** chips under the chart (line sample + label) at 13/500.
- **"Insights & data" card:** rows 3-day / 7-day / 14-day / 30-day, each with a 64×16 sparkline, a signed tabular change with unit, and a direction glyph with the word Up / Down / Steady. Neutral ink only: no red/green judgement (Mike's voice is non-judgemental).
- **Interaction:** pointer hover or keyboard focus on the chart shows a crosshair and a value tooltip (date, raw, trend). Touch uses press-and-drag. Reduced motion means no draw-in animation; otherwise the line draws in over 400 ms with `cubic-bezier(.2,.8,.2,1)`.
- **Accessibility:** a visually hidden data table follows each chart. Empty or short history shows an honest message. Unknown values make gaps in the line and are never drawn as zeros.
- **Used on:** Trends (energy, macros, every nutrient, weight), Nutrient detail, the phone Trends screen and the phone weight card.

### 8.3 Sync for account holders (supersedes §4 Phase 3 gating; §7.1 still holds for guests)
- **Signed-in only.** Guests are unchanged and local-only. Sync uses the existing Supabase schema (`diary_days`, `diary_entries` with `client_entry_id` idempotency, `edit_version`, soft delete; `custom_foods`; `guest_migrations`) through the existing plain-`fetch` client style (no `@supabase/supabase-js`).
- **Push:** a localStorage outbox that is replayed with backoff, upserting by `(owner_id, client_entry_id)`. Edits increment `edit_version`; deletes set `deleted_at`.
- **Pull:** on sign-in, app focus or visibility change, every 8 s while visible (30 s while the live Realtime connection is joined), and when Supabase Realtime announces a change on one of the synced tables. There is no manual "Sync now" (owner decision 2026-12-04). It fetches entries with `updated_at > cursor`. Merge is per entry: higher `edit_version` wins, then later `updated_at`; soft deletes apply; food is never dropped silently.
- **First sign-in with a local diary:** the local diary and the account diary are unioned, and one `guest_migrations` row is recorded.
- **Status is always truthful:** You page and web rail show Synced · time / Syncing / Offline – will sync / Error + retry. Copy changes from "Stored in this browser only" to "Synced to your account" only after a successful round trip.
- **Cross-tab:** the W-02 guard still applies; the outbox has a single writer (a localStorage lock or BroadcastChannel leader).
- **Remote schema:** checking migration state is read-only. If any diary migration is not applied remotely, **stop and ask the owner** before any `supabase db push`. The Supabase project needs the web origin (`http://localhost:5173` for the local build) in its auth redirect allow-list. Report this to the owner, who changes it, never a worker.

### 8.4 Delivery in two milestones
- **M1 (now):**
  - Phase 0 baseline and Phase 1 foundations (W-01 to W-04).
  - The icon system and TrendChart (W-13, W-14), applied on web *and* phone (W-15).
  - Phase 2 screens (W-05 to W-12).
  - The sync core module `src/lib/sync/` with unit tests, not wired into the UI yet (S-01), plus the read-only remote schema check (S-00).
  - Testers and fixers, and local `npm run build` / `npm test` / `npm run e2e` green.
- **M2 (after orchestrator review of M1):** wire sync into state and UI (S-02, S-03), then an iOS simulator build with the new icons and charts, and a web ↔ simulator sync round trip with an owner-provided test account (S-04). Full QA.
