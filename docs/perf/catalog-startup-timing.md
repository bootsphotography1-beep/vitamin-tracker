# Mike catalog cold-start timing

Baseline source was `4e98e605` on `t3/search-intent-ranking`. Instrumentation was added in `19257295` on `perf/catalog-startup-marks`.

## Setup

- Dedicated `mike-perf` iPhone 17 simulator, iOS 27.0 (24A434), on a 10-core MacBook Air. Xcode did not list a connected physical iPhone.
- Minified Vite production assets (`npm run build -- --base=./ --outDir native/web`), copied with Capacitor 8 `cap sync ios`. Native build used Xcode **Release**, the iOS Simulator SDK, and a scratch DerivedData directory. `VITE_MIKE_PERF_MARKS=1` enabled marks for this build.
- Instrumentation records navigation start to the same two-animation-frame `onReady` callback for both the welcome shell and the returning shell. The entry and bootstrap marks use the same navigation-relative clock. The preload interval covers `preloadCatalogFor` including its dynamic import, evaluation and catalog construction. It also captures the no-catalog path's promise overhead.
- A scratch-only WKWebView harness captured the `MIKE_PERF` line to a file in the isolated app container. The benchmark used synthetic local state, with analytics and backend credentials absent from the measurement build.
- Scenario A (fresh install) was in the loaded run and, with the splash-exit mark, in the quiet fresh-install run below. The quiet B/C rerun did not measure A. Because B and C share one bundle ID, each sample reinstalled the app and seeded it in localStorage under `bloom:v1` through the scratch harness, then ran one seed launch before the measured launch. The seed launch was not measured. Measured returning launches had no seed script writing data. B used 50 diary entries referencing 50 synthetic custom food IDs. C used 50 diary entries referencing 50 real expanded SR Legacy IDs, excluding starter foods. No account was signed in.
- Each measured run relaunched the app process on the same booted simulator. Returning launches retained WebKit's persistent data and caches. The earlier results in this file (the loaded run and the provisional A samples) were **not** gated on load: they were taken while the 1-minute load was between roughly 8 and 600, and only the two scenario-A samples happened to fall at 8.8–10.0. The quiet rerun below was gated: it started only after the 1-minute load had been 10 or below for 5 minutes, checked `uptime` before and after every measured launch, and dropped any sample where either reading exceeded 10.

## Decision threshold

The requested comparison is `max(600 ms, readyMs)`. The 600 ms constant is a legacy splash export and serves as the benchmark threshold. The active splash uses the schedule in `src/lib/splashTimeline.ts`, with variant-specific holds and a separate first-launch handoff. The benchmark comparison therefore does not report actual splash exit time. Navigation timing also excludes native process launch and pre-navigation work. Simulator numbers describe this host and WKWebView runtime.

## Results (provisional, all samples loaded)

The shared host never reached a 1-minute load average of 10 or below during the window (5:02–5:30 PM CT). Load ranged from about 90 to 600 throughout, so **no sample met the acceptance rule**, and every number below is labelled loaded. Two earlier samples from the first harness run (fresh install, load 8–10, `readyMs` 878 and 646) are the only near-quiet data and cover scenario A only.

Scenarios ran interleaved (A, B, C, A, B, C, …), 5 rounds, so load hit them roughly equally. "Load" is the 1-minute average before / after the launch. Round 1 A has two rows because the first harness attempt was aborted and rerun.

| Run | Load | entryMs | bootstrapMs | readyMs | catalogPreloadMs | Unique / USDA saved foods |
|---|---|---|---|---|---|---|
| A1 (aborted run) | 335 / 525 | 193 | 1180 | 2432 | 0 | 0 / 0 |
| A1 | 468 / 298 | 1555 | 2509 | 4054 | 0 | 0 / 0 |
| B1 | 268 / 266 | 1668 | 2864 | 4798 | 1 | 50 / 0 |
| C1 | 187 / 181 | 1601 | 2781 | 3813 | 134 | 50 / 50 |
| A2 | 232 / 174 | 1208 | 2078 | 3289 | 1 | 0 / 0 |
| B2 | 230 / 190 | 86 | 486 | 1832 | 1 | 50 / 0 |
| C2 | 179 / 159 | 423 | 1157 | 2005 | 82 | 50 / 50 |
| A3 | 136 / 126 | 73 | 440 | 1512 | 0 | 0 / 0 |
| B3 | 105 / 98 | 68 | 333 | 866 | 1 | 50 / 0 |
| C3 | 100 / 94 | 66 | 333 | 801 | 48 | 50 / 50 |
| A4 | 117 / 118 | 90 | 421 | 988 | 0 | 0 / 0 |
| B4 | 173 / 182 | 64 | 296 | 733 | 1 | 50 / 0 |
| C4 | 228 / 181 | 468 | 1033 | 1692 | 67 | 50 / 50 |
| A5 | 92 / 90 | 68 | 407 | 958 | 0 | 0 / 0 |
| B5 | 228 / 323 | 66 | 306 | 880 | 1 | 50 / 0 |
| C5 | 571 / 566 | 643 | 1147 | 1747 | 78 | 50 / 50 |

Summary, loaded (median / min / max, ms):

| Scenario | n | readyMs | catalogPreloadMs |
|---|---|---|---|
| A fresh install | 6 (incl. aborted) | 1972 / 958 / 4054 | 0 / 0 / 1 |
| B returning, no usda- ids | 5 | 880 / 733 / 4798 | 1 / 1 / 1 |
| C returning, 50 usda- ids | 5 | 1747 / 801 / 3813 | 78 / 48 / 134 |

Lowest-load rounds (3 and 4, load roughly 95–230): A 958–1512, B 733–866, C 801–1692.

## Conclusion (provisional)

- **At quiet load (1-minute load 3–6), readyMs medians are B 386 ms and C 421 ms.** Every sample is under 600 ms (max 510 ms), so the 600 ms threshold is met in the quiet rerun.
- **The catalog adds about 30–50 ms.** `catalogPreloadMs` is 32–48 ms with 50 usda- ids saved and 0 ms without. C minus B readyMs per round was +97, +44, +6, +34, +39 (median +39).
- **The earlier results above 600 ms came from machine load, not the app.** The loaded run (1-minute load 90–600) reached 4798 ms and had a sign-flipping C−B delta. The two scenario-A samples at 646 and 878 ms were taken at load 8.8–10.0, the only pre-rerun samples near quiet. They are not part of the rerun.
- **Decision: the fix (resolved-food cache and per-id materialisation) was not built.** At quiet load the catalog cost is 30–50 ms of a 386–421 ms ready time, so the fix would save at most about 50 ms on the returning-with-USDA path. The harness is scratch-only and not committed.

## Quiet-host rerun (B and C, load gated)

Run by `quiet_driver.py` on the `mike-perf` iPhone 17 (iOS 27.0), using the same build as the loaded run. The driver waited for a 1-minute load of 10 or below for 5 consecutive minutes (passed 17:59:41 CT, 2026-12-11) and then ran interleaved B/C rounds, alternating which scenario went first. Each sample: reinstall, seed, one unmeasured seed launch, then the measured launch. Load was read before and after every measured launch. The simulator was shut down and deleted afterwards.

Five rounds, all 10 samples accepted, none dropped. The 1-minute load at every reading around a measured launch was between 3.2 and 5.9. The 5- and 15-minute averages were still high, about 22–25 and about 105, because the host was recovering from earlier load. The gate used the 1-minute average, as specified.

| Round | B order | B readyMs | B load before / after | C readyMs | C load before / after | C−B readyMs | C catalogPreloadMs |
|---|---|---|---|---|---|---|---|
| 1 | first | 413 | 3.22 / 5.45 | 510 | 5.60 / 5.40 | +97 | 32 |
| 2 | second | 386 | 5.00 / 5.00 | 430 | 5.25 / 5.15 | +44 | 48 |
| 3 | first | 406 | 5.34 / 5.72 | 412 | 5.15 / 5.15 | +6 | 42 |
| 4 | second | 368 | 4.92 / 4.68 | 402 | 5.84 / 5.45 | +34 | 41 |
| 5 | first | 382 | 4.63 / 4.50 | 421 | 4.65 / 4.99 | +39 | 33 |

Round 1 ran B then C, round 2 C then B, and so on. Round 1's C sample came after a gate wait that began at load 18.8 and passed at 5.6.

Stats over the five accepted samples per scenario (median / min / max, ms):

| Scenario | n | readyMs | catalogPreloadMs |
|---|---|---|---|
| B, returning, no usda- ids | 5 | 386 / 368 / 413 | 0 / 0 / 0 |
| C, returning, 50 usda- ids | 5 | 421 / 402 / 510 | 41 / 32 / 48 |

The C−B readyMs delta per round was +97, +44, +6, +34, +39 (median +39). Every round was positive, unlike the loaded run, where the sign flipped. `catalogPreloadMs` was 32–48 ms when the 50 usda- ids were saved and 0 ms without them.

Two points for interpretation. First, readyMs medians are within 40 ms of each other, and every sample is under the 600 ms benchmark threshold (max 510 ms). Second, the catalog cost is a steady 30–50 ms here, which is a small but consistent part of the C−B gap. Five rounds are enough to show that sign and rough size, not a precise effect size.

Raw samples: `quiet_samples.jsonl` and `driver.log` in the scratch harness directory. Those files are not committed.

## Fresh install (A) and splash exit, quiet host

Build: this worktree with `VITE_MIKE_PERF_MARKS=1` plus a dev-only splash-exit mark (`markSplashExit()` in `src/lib/startupMarks.ts`, called from both splash `onDone` handlers in `src/main.tsx`). The mark records `performance.now()` on the navigation clock, which is the same clock as `readyMs`. Under the perf flag it is re-emitted as a `MIKE_PERF` line carrying `splashExitMs`. The harness keeps the last `MIKE_PERF` line, so each sample is one result.

Method: `fresh_driver.py` on a new `mike-perf` iPhone 17 (iOS 27.0), one reinstall per sample with no seed, then one measured launch. Gate: 1-minute load ≤10 for 5 consecutive minutes, then load read before and after each launch, with any sample over 10 dropped. The 1-minute load was 2.4–9.0 across all samples. Five accepted samples, none dropped. The simulator was shut down and deleted afterwards.

| Sample | entryMs | bootstrapMs | readyMs | splashExitMs | splashExitMs − readyMs | Load before / after |
|---|---|---|---|---|---|---|
| 1 | 216 | 417 | 707 | 4237 | 3530 | 2.42 / 4.82 |
| 2 | 46 | 232 | 461 | 3997 | 3536 | 4.82 / 8.08 |
| 3 | 33 | 178 | 471 | 4012 | 3541 | 8.08 / 8.95 |
| 4 | 34 | 177 | 386 | 3916 | 3530 | 8.95 / 7.88 |
| 5 | 32 | 180 | 433 | 3937 | 3504 | 7.88 / 7.28 |

Stats over the five accepted samples (median / min / max, ms):

| Metric | Median | Min | Max |
|---|---|---|---|
| entryMs | 34 | 32 | 216 |
| bootstrapMs | 180 | 177 | 417 |
| readyMs | 461 | 386 | 707 |
| splashExitMs | 3997 | 3916 | 4237 |
| splashExitMs − readyMs | 3530 | 3504 | 3541 |

Splash exit: the splash exits about 3.5 s after `readyMs`, and about 4.0 s after navigation start. Across samples, `readyMs` moved by 321 ms and `splashExitMs` moved by 321 ms, so the gap is nearly constant (±20 ms).

Held by readiness or by a timer? Both, in a way: the OO-12 marks below show a fixed 3000 ms wait that starts when the app (not the splash) is ready enough to replace the shell. The cause is in the next section.

Breakdown context: `/Users/fin/.t3/audits/mike-startup-breakdown.md` (OO-8, read-only, static) described the returning splash as bound by its hold timer (hold end = nominal hold + 60 ms after reveal, not by readiness), and noted that the fresh-install path had no clean quiet measurement. This run supplies that measurement. Its exit is 3.5 s after `readyMs`, which does not fit a short handoff timer after reveal, so the audit's fresh-install reasoning needs a reveal mark to check.

Raw samples: `fresh_samples.jsonl` and `fresh-driver.log` in the scratch harness directory. Those files are not committed.

## Fresh-install splash exit: cause and fix (OO-12)

Root cause: on a true first run the hydrated app shows the first-run intro (the buddy step) before the Welcome (`src/App.tsx:279`, `showsIntro`; the Welcome handoff is dropped when the intro came first, `src/App.tsx:323`). The first-launch splash glides its ring onto the Welcome's ring (`svg[data-wnr-ring]`), which was in the fast shell only until the app mounted at about `readyMs`. After that there is no Welcome ring until the intro is done. The splash armed about 240 ms after reveal, found no ring, and ran out `HANDOFF_TARGET_WAIT_MS` (3000 ms, `src/components/ColdStartSplash.tsx:105`), then the existing 200 ms fallback crossfade ran. Exit was therefore about reveal end + 3000 + 200 ms, and reveal follows the splash's own first paint, which lands at about `readyMs`. That is why the gap was a constant ~3.5 s. The design note (`qa/splash-v1/motion-handoff.md`: "up to 3 s wait") describes a bound on waiting for the ring, not a designed hold, so this is an unintended delay.

Dev-only marks (same `VITE_MIKE_PERF_MARKS` gate, no effect on production): `splashEvents` (mounted, paint-posted, reveal-event, reveal-start, reveal-end, armed, target-found, target-wait-timeout, intro-up, handoff-start, finish), `splashExitReason`, and `splashDetail` (what the ring look-up saw: ring present, size, whether the Welcome or overlay existed, the current `data-step`). A diagnostic launch showed `ring=0 welcome=0 overlay=0 step=buddy` at both the first look and the timeout.

Fix (`src/components/ColdStartSplash.tsx`, `introReplacedWelcome` and the check at line 1028): while looking for the Welcome ring, if the first-run intro is in the DOM, take the existing fallback crossfade at once instead of waiting out the 3000 ms. No hold lengths, reveal or animation timings, constants or visuals changed. A late-appearing ring is still waited for, as before (existing test kept). Test added: `tests/cold-start-splash.test.tsx` ("crossfades at once, without the 3 s wait, when the first-run intro has taken the Welcome's place"); it fails without the fix.

Design follow-up (not done here, for Ui Designer or Fin): on a first run the splash now crossfades onto the buddy intro after the veil dissolve. If the ring should glide onto something on the intro screen instead of crossfading, that is a design call.

Measurement: scenario A, fresh install per sample, same harness, interleaved before/after on one `mike-perf-oo12` iPhone 17 (iOS 27.0) in one quiet window. Gate: 1-minute load ≤10 for 5 minutes (passed 13:26:14 CST), load read before and after each launch, samples over 10 dropped (one dropped: after sample 8, load 6.1 to 11.5, readyMs 4848). Before = this branch with marks only (the cause present). After = marks plus the fix. Five accepted each.

| Metric (ms) | Before median / min / max | After median / min / max |
|---|---|---|
| readyMs | 669 / 434 / 1230 | 473 / 422 / 562 |
| splashExitMs | 4200 / 3969 / 4749 | 977 / 908 / 1119 |
| splashExitMs − readyMs | 3530 / 3489 / 3535 | 486 / 480 / 634 |

The readyMs spread between before and after is run-to-run noise (the fix does not touch readiness); the exit time is what moved, from about 4.2 s to about 1.0 s, and the gap from about 3.5 s to about 0.5 s.

Per sample (1-minute load before / after the launch; marks in ms from navigation start):

| Variant | Sample | Load | readyMs | reveal-start | reveal-end | exit path | splashExitMs |
|---|---|---|---|---|---|---|---|
| Before | 1 | 2.92 / 5.10 | 1111 | 1152 | 1392 | target-wait-timeout, crossfade:handoff-fallback | 4600 |
| Before | 3 | 4.93 / 5.25 | 486 | 528 | 770 | target-wait-timeout, crossfade:handoff-fallback | 4016 |
| Before | 5 | 5.36 / 5.01 | 434 | 483 | 747 | target-wait-timeout, crossfade:handoff-fallback | 3969 |
| Before | 7 | 5.41 / 6.07 | 669 | 737 | 979 | target-wait-timeout, crossfade:handoff-fallback | 4200 |
| Before | 9 | 8.94 / 8.24 | 1230 | 1298 | 1540 | target-wait-timeout, crossfade:handoff-fallback | 4749 |
| After | 2 | 5.10 / 4.93 | 485 | 675 | 918 | intro-up, crossfade:handoff-fallback | 1119 |
| After | 4 | 5.25 / 5.36 | 562 | 597 | 839 | intro-up, crossfade:handoff-fallback | 1042 |
| After | 6 | 5.01 / 5.41 | 473 | 510 | 771 | intro-up, crossfade:handoff-fallback | 977 |
| After | 10 | 8.24 / 8.38 | 422 | 464 | 706 | intro-up, crossfade:handoff-fallback | 908 |
| After | 11 | 8.38 / 8.88 | 447 | 480 | 722 | intro-up, crossfade:handoff-fallback | 930 |

After the fix, exit is reveal end plus the 200 ms crossfade, plus the time to the next frame and the fade, as the returning-user splash is (hold + 60 ms after reveal).

Tests: full vitest suite green after the change (268 files, 5691 passed, 5 skipped). One earlier full run had two failures: a comment of mine that mentioned GLP-1 tripped `tests/glp1-privacy.test.tsx` (fixed by rewording), and `tests/onboarding-connect-agent.test.tsx` (clipboard haptic) failed once and passed in isolation and in two later full runs. It was not compared on base.
