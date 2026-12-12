# Mike catalog cold-start timing

Baseline source was `4e98e605` on `t3/search-intent-ranking`. Instrumentation was added in `19257295` on `perf/catalog-startup-marks`.

## Setup

- Dedicated `mike-perf` iPhone 17 simulator, iOS 27.0 (24A434), on a 10-core MacBook Air. Xcode did not list a connected physical iPhone.
- Minified Vite production assets (`npm run build -- --base=./ --outDir native/web`), copied with Capacitor 8 `cap sync ios`. Native build used Xcode **Release**, the iOS Simulator SDK, and a scratch DerivedData directory. `VITE_MIKE_PERF_MARKS=1` enabled marks for this build.
- Instrumentation records navigation start to the same two-animation-frame `onReady` callback for both the welcome shell and the returning shell. The entry and bootstrap marks use the same navigation-relative clock. The preload interval covers `preloadCatalogFor` including its dynamic import, evaluation and catalog construction. It also captures the no-catalog path's promise overhead.
- A scratch-only WKWebView harness captured the `MIKE_PERF` line to a file in the isolated app container. The benchmark used synthetic local state, with analytics and backend credentials absent from the measurement build.
- Scenario A (fresh install) was used only in the earlier loaded run. The quiet rerun measured B and C only. Because B and C share one bundle ID, each sample reinstalled the app and seeded it in localStorage under `bloom:v1` through the scratch harness, then ran one seed launch before the measured launch. The seed launch was not measured. Measured returning launches had no seed script writing data. B used 50 diary entries referencing 50 synthetic custom food IDs. C used 50 diary entries referencing 50 real expanded SR Legacy IDs, excluding starter foods. No account was signed in.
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

- **Catalog work is real but small.** `catalogPreloadMs`, measured inside the app and the least load-sensitive figure, is 48–134 ms (median 78) when 50 usda- ids are saved, against about 1 ms with none. Even under load of 100–570 it never exceeded 134 ms.
- **The delta in time-to-ready is not attributable to the catalog.** C minus B per round was −985, +173, −65, +959, +867 ms. The sign flips, and C3 (801) beat B3 (866) at the quietest load. Load noise (entry and bootstrap marks alone vary 60 ms to 1.7 s) swamps a 50–130 ms catalog cost.
- **600 ms is exceeded in every scenario, including fresh install with no catalog work**, in the loaded samples and in the two quiet fresh-install samples (878, 646). The overrun is therefore not catalog-driven, and a catalog fix would not bring time-to-ready under 600 ms.
- **Decision: the fix (resolved-food cache and per-id materialisation) was not built.** The evidence that the catalog is the cause is not clear, and the possible saving is at most about 50–130 ms on the returning-with-USDA path. A clean re-run on a quiet host (load of 10 or less) would settle it. The harness is scratch-only and not committed.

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

Two points for interpretation. First, readyMs medians are within 40 ms of each other, and the 600 ms benchmark threshold is exceeded in every sample, so the time-to-ready overrun is not caused by the catalog. Second, the catalog cost is a steady 30–50 ms here, which is a small but consistent part of the C−B gap. Five rounds are enough to show that sign and rough size, not a precise effect size.

Raw samples: `quiet_samples.jsonl` and `driver.log` in the scratch harness directory. Those files are not committed.
