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

Held by readiness or by a timer? The fresh-install splash is mounted with `ready` as a literal `true` (`src/main.tsx`, `FreshLaunchShell`), so the `ready` prop cannot hold it. The exit is also not a fixed time from navigation start, because it moves with `readyMs`. What the code does on the fresh path, as read: the splash waits for a minimum of 240 ms after reveal, then for `svg[data-wnr-ring]` to exist, then glides for 350 ms and waits 120 ms, or falls back to a 200 ms crossfade after a 3000 ms wait for the target (`src/components/ColdStartSplash.tsx`, `HANDOFF_*` constants). Those constants add up to about 0.7 s after reveal, or about 3.4 s on the 3000 ms fallback path. None of that explains a dependence on `readyMs`. The data says: the exit is a fixed ~3.5 s after readiness, with the same spread as readiness. The mechanism is not identified. The reveal time (`mike:launch-reveal`) is not marked, and the handoff exit reason is not logged, so the next step is to mark those two, not to conclude further from this run.

Breakdown context: `/Users/fin/.t3/audits/mike-startup-breakdown.md` (OO-8, read-only, static) described the returning splash as bound by its hold timer (hold end = nominal hold + 60 ms after reveal, not by readiness), and noted that the fresh-install path had no clean quiet measurement. This run supplies that measurement. Its exit is 3.5 s after `readyMs`, which does not fit a short handoff timer after reveal, so the audit's fresh-install reasoning needs a reveal mark to check.

Raw samples: `fresh_samples.jsonl` and `fresh-driver.log` in the scratch harness directory. Those files are not committed.
