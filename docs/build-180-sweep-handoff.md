# Mike Build 180 sweeping fix pass: handoff (2026-12-23)

Branch `fix/build-180-sweeping-pass-2026-12-23`, cut from `main` at 06ee0cbb (Build 180). Local commits only: nothing is pushed,
deployed, or shipped to TestFlight. Remote Supabase, Cloudflare and the prod DB were not changed.
Lead: Claude Opus 5.5 (high). Workers: Claude Sonnet 5.6, 8 slices at low/medium/high effort.

## Test results

| Check | Base (06ee0cbb) | Branch |
|---|---|---|
| `npx vitest run` (root) | 9,025 tests: 9,013 pass, 12 skipped, 0 fail | 9,113 tests: 9,101 pass, 12 skipped, 0 fail |
| `npx tsc --noEmit -p tsconfig.json` | clean | clean |
| `node scripts/i18n/extract.mjs --check` | clean | clean (6 new strings translated in all 9 locales, 10 dead ones removed) |
| `services/mike-mcp`: `npx vitest run` + tsc | 260 pass | 262 pass, tsc clean |

Per-file test counts were compared against the base. No file lost tests. Two files grew (`train-exercise-detail` 5→11,
`workout-live-native` 15→20) and 11 test files are new.
The keypad worker also ran 8 Playwright e2e cases in `tests/e2e/mike-workout-live.spec.ts` against installed Chrome; all passed.

Nothing was run on an iPhone or simulator, and the screen recorder was not used. Every "needs a device" note below is still open.

## Group A

| # | Item | Status | Notes |
|---|---|---|---|
| 1 | Log Food opens scrolled down | Fixed | **Root cause:** the keyboard reported while the sheet was still sliding up, so `App.tsx`'s "keep the focused field visible" scrolled the list down to a field it measured far below the keyboard. **Fix:** no reveal scrolling during the sheet's entrance or exit, every open starts at `scrollTop` 0, and the native app focuses with `preventScroll` after the rise. Capacitor 8.6.2 sets `keyboardShouldRequireUserInteraction(false)`, so the deferred focus still raises the keyboard (checked in its source). |
| 2 | Food search latency | Done | Device results show on the keystroke itself. Online debounce is 150 ms (was 250). Shorter-prefix answers come from an LRU cache instantly. Stale requests are aborted and ignored, sources render as they arrive, and unchanged rows don't re-render. With simulated sources, the first online row arrives in about 450 ms instead of 1,150 ms; the online merge costs 4.8 ms instead of 25.4 ms. Details: `docs/perf/food-search-latency-build-180.md`. |
| 3 | "Mike's call" → Notes on cards | Done | Removed the whistle row, its info panel and the unused `call()` helper. The recommendation engine is untouched. The note shows directly under the exercise header, animated on the S-curve; it takes no space when empty and opens the editor when tapped. The bottom Notes button stays. |
| 4 | Rest timer audio | Done, needs device | The ding plays with `.playback` + `[.mixWithOthers, .duckOthers]`, then releases the session with `.notifyOthersOnDeactivation`. **Real gap fixed:** dictation left the session in `.playAndRecord`; it now returns to `.ambient`, and the app launches in `.ambient`. The new ding is synthesized: 0.8 s, G6 bell, 4 ms attack, faded tail, -3 dBFS. File names are unchanged, so `project.pbxproj` needs no edit. |
| 5 | Exercise detail sheet | Done | The scrubber, time readout and pause button are removed; tapping the demo pauses or plays it, and Reduce Motion starts it still. "Previous sessions" is now an SVG dot graph with a metric switcher (Volume, Top weight, Est. 1RM, Sets, Reps; bodyweight lifts get Sets and Reps only). Dots glide on the S-curve, and tap, drag or arrow keys select a session and show its sets. It shows the newest 16 sessions. |
| 6 | Keypad spawn glitch | Fixed | **Root cause:** the only scroll adjustment kept the field above the keypad edge but ignored the rest-timer bar above it, and the list got no extra bottom room, so the bar covered the Pin row. The pad also grew by animating its height (280 ms, reflowing every frame) while the bar moved on 240 ms. **Fix:** the pad overlays the list and slides by transform on the same curve and timing as the bar. The list gets bottom padding from the measured pad + bar height, and the row, with its pin or plate line, glides above both. The padding is removed after the exit, switching fields doesn't replay the entrance, and Reduce Motion fades. |
| 7 | MCP on ChatGPT iOS + 403 | Repo fixed; Fin to act | See "Item 7" below. Full audit with sources: `docs/backend/mike-mcp-chatgpt-mobile-audit.md`. |
| 8 | Wearable motion data | Designed; TS hooks only | Research and capability matrix: `docs/research/wearable-motion-logging.md`. Added `src/lib/train/motion/` (types, a rep/set segmenter, and `useMotionSetAssist`, which does nothing without a native `MikeMotion` plugin), none of it wired into a screen. **Apple Watch is the only wearable worth building now** (live accelerometer/gyro inside the HKWorkoutSession MikeWatch already runs); Polar's BLE SDK is a possible later option. WHOOP, Oura, Garmin (without Connect IQ) and Google expose no live motion to us. No Swift was written: new files need `project.pbxproj` entries and couldn't be compiled here. |

**Note on item 6:** in the code, tapping a set's **Rest** cell opens the rest sheet, not the number pad, and the video
shows a weight field. The rest sheet was left as it is. If the Rest cell also glitches, send a recording when the pass is
done and it gets the same treatment.

### Item 7: what was found

- **403, confirmed:** Cloudflare's Browser Integrity Check returns `error code: 1010` to default script user agents
  (`Python-urllib`, `libwww-perl`) on `workers.dev`, and it can't be turned off there. ChatGPT-like user agents got normal
  401/200 responses. OAuth discovery, the 401 + `WWW-Authenticate` challenge and CORS were already correct.
- **"Only available on desktop app", likely but not proven:** OpenAI marks a plugin Desktop only because of how it was
  packaged (for example a local bridge or `requires_local_executor`). Adding the server again on chatgpt.com web as a custom
  MCP server is the documented route.
- **Fixed in the repo (not deployed):** the server now sends a title and icons (`icon-512.png`, `favicon.ico`), every tool
  sets all three safety annotations plugin review requires, an OpenAI domain-verification route serves
  `OPENAI_APPS_CHALLENGE` (404 until set), and the outdated "Developer mode / Create app" steps on the setup page and in
  onboarding (`FirstMealConnectAgent`) now read "Plugins, +, Add custom MCP server".
- **Disclosure:** the audit's live checks were read-only Cloudflare API GETs (zone settings, rulesets, routes, DNS names),
  unauthenticated curl GET/HEAD, one unauthenticated `POST /mcp` initialize (refused 401) and two OPTIONS preflights. No
  setting was changed, and nothing was sent to `/register` or `/token`.

## Fin to do / decide

### Item 7 (after you deploy `services/mike-mcp` yourself)
1. **ChatGPT:** on chatgpt.com in a **web browser**, open Plugins, choose **+**, then **Add custom MCP server**. Name it
   `Mike`, URL `https://mike-mcp.bootsphotography1.workers.dev/mcp`, auth OAuth, choose **Create as a plugin** (upload
   `services/mike-mcp/public/icon-512.png` if it asks for a logo). Sign in, then test on the iPhone. Remove the old plugin
   afterwards. Don't rebuild it with a local bridge (`mcp-remote`, stdio) or `requires_local_executor`: those are Desktop only.
2. **If the phone still says Desktop:** the remaining route is public directory submission. It needs a verified identity,
   a privacy policy and a demo login with a password, which Mike's Apple/Google-only sign-in can't provide today.
3. **Cloudflare:** nothing to change on `workers.dev`. Only if you move to a custom domain (e.g. `mcp.bootsphotography.com`):
   turn Bot Fight Mode off (zone-wide on the Free plan), add a Configuration Rule turning Browser Integrity Check off for
   `/mcp`, `/token`, `/register` and `/.well-known/*`, then update `PUBLIC_BASE_URL` and the Supabase redirect URL.
   Everyone connected would have to reconnect. Exact steps are in section 5 of the audit doc.

### Device checks (once the pass is on a build)
- Log Food opens at the top, and the keyboard rises after the sheet lands (about 0.5 s later than before).
- The rest ding is heard over Music/podcasts (silent switch on and off), music dips and comes back, and nothing pauses,
  including after dictation. iOS may cache the old notification sound until a reinstall.
- The keypad + rest bar slide as one piece, the row sits above the bar, and swiping the list dismisses the pad cleanly.
- The exercise graph's drag, haptics and VoiceOver work.

### Behaviour calls
- **Search:** the top 3 rows hold still when online results arrive; only an exact name match can go above them, so a better
  branded match can land 4th. OK?
- **Graph:** shows the newest 16 sessions only (it says so when there are more). OK, or add "show all"?
- **Motion assist (item 8):** fund the watch build? Suggested as opt-in "Set assist", off by default, suggestions only,
  never auto-logged.
- **Widgets bug found (not fixed):** the widget's macro colours don't match Today (widget protein blue/carbs amber, app
  protein green/carbs blue).

## Group B: pick one per item (nothing staged into the app)

### 9. Widgets + aesthetic backgrounds: `docs/build-180-variations/widgets/` (open `index.html`)
| Variation | Pitch | PNGs |
|---|---|---|
| v1 Diorama | Original miniature orchard and harbour scenes; closest to the @ozkanhancioglu reference, the most work (about 12 image assets). | `v1-widgets-dark.png`, `v1-widgets-light.png`, `v1-background.png`, `v1-states.png` |
| v2 Atmosphere | Sky and ridgelines; the sun's height is the micro score. Cheapest (no image assets). | `v2-widgets-dark.png`, `v2-widgets-light.png`, `v2-background.png`, `v2-states.png` |
| v3 Paper Light | Cut-paper still life with Today's dash meters; data never sits on the art. Worker's recommendation (6 image assets). | `v3-widgets-dark.png`, `v3-widgets-light.png`, `v3-background.png`, `v3-states.png` |

Notes: Large would be a new widget size (today only small and medium exist). Backgrounds conflict with the
`today-v7-restyle` "no gradients/shadows" rule, so they are proposed as opt-in, and they push content down about 118 pt.
None of it has run in WidgetKit yet.

### 10. Strength levels, per-lift ranks, city boards: `docs/build-180-variations/strength/` (open `index.html`)
The engine is built and tested (`src/lib/train/strength/`, 32 tests) but not wired into any screen:
- **Tiers:** Wood, Stone, Bronze, Silver, Gold, Platinum, Diamond, Titan, each with III/II/I divisions (Titan has none),
  on a 0–1000 score.
- **Per lift:** Epley e1RM, reused from Train, from the best set of 12 reps or fewer in the last 90 days.
- **Overall rank:** provisional until 3 lifts across 2 movement patterns are ranked.
- **City boards:** opt-in, need 10 people, show name, tier and score only, and ignore CSV-imported sessions.

The proposed SQL is in `proposed-schema.sql`; it is not a migration and was tried only in a throwaway PGlite database.

| Variation | Pitch | PNGs |
|---|---|---|
| v1 Crest | Weight-plate badges, calm premium; includes the opt-in sheet. | `v1/overall.png`, `v1/lifts.png`, `v1/leaderboard.png`, `v1/optin.png`, `v1/rankup.png` |
| v2 Ladder | Minimal typographic, one vertical tier ladder. | `v2/overall.png`, `v2/lifts.png`, `v2/leaderboard.png`, `v2/rankup.png` |
| v3 Arena | Bolder, a barbell that gains plates; "closest rank-ups". | `v3/overall.png`, `v3/lifts.png`, `v3/leaderboard.png`, `v3/rankup.png` |

Decisions needed:
1. Direction. The worker suggests Crest plus Arena's "closest rank-ups".
2. Tier names, and "Titan" as the top tier.
3. Ranks and city boards free or Pro. Suggested free; `PAYWALLS_LIVE` stays false either way.
4. Opt-in through a sheet or a settings switch.
5. City picked from a list, with no location permission?
6. 18+ only for boards?

A real board needs server-side scoring, so other people's bodyweights never reach a phone.
