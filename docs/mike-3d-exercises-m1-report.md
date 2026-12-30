# Mike 3D exercises: milestone 1 report

2026-12-28. Branch `feat/mike-3d-exercise-prototype-2026-12-28`, cut from `origin/staging` at `f9883159`. Local commit only.

## Update, 2026-12-30: human movement

The movements of all 153 exercises were made again, with timing and posture from open motion recordings where they exist. What is recorded, what is keyed by hand, and every licence: [`Tools/motion/SOURCES.md`](../native/ios/Exercise3D/Tools/motion/SOURCES.md). The eight-lift bundle grew from 10.5 to 11.4 MB, because every frame now has its own pose. The live player also stopped flashing a mid-rep pose at the end of each loop (`Skinner.swift`).

## In Mike: the fullscreen tutorial

- Tapping an exercise opens its detail sheet. If the exercise has a 3D model, the sheet shows a **Fullscreen tutorial** button, and only that button opens the 3D player. The workout screen and the exercise lists never show or preload it.
- `src/lib/nativeTutorial.ts` lists the eight exercises and calls `MikeTutorialPlugin.swift`, which presents `LiftTutorial` over the web view. The workout and rest timer keep running underneath.
- The button needs iOS 18. Mike still supports iOS 15: RealityKit is weak-linked and the plugin is not registered below iOS 18, so the button does not appear there, on Android or on the web.
- The package now declares iOS 15 so the app can link it. Run its tests with `IPHONEOS_DEPLOYMENT_TARGET=18.0` on the `xcodebuild` command line.

### Memory (Release build, iOS 27 Simulator)

| Moment | Mike's memory |
| --- | ---: |
| Exercise detail, before the first tutorial | 35 MB |
| Tutorial open | 101–117 MB |
| After closing, rounds 1 to 4 | 93–95 MB |

Closing frees the stage, model, textures and light: a heap listing shows none of them left, and a test checks it. Memory does not grow with repeats, but it does not fall back to 35 MB. The rest is RealityKit's own engine, which stays loaded until the app quits. In a separate control, opening and closing a bare RealityKit view with one box left 15–20 MB behind, loading and dropping a shader brought that to 35 MB, and four lifts in a row then stayed at 79–81 MB from a start of 27 MB.

## Result

- Eight lifts play in 3D in Mike's own look, in dark and light, with a male and a female body.
- The 3D code is in `native/ios/Exercise3D/`. Milestone 1 left Mike's app alone. The app now links it for the fullscreen tutorial (see above).
- Its lifts, bodies and textures add about **10.5 MB** to the app (the target was 20–25 MB).
- It holds 60 fps in the Simulator. **No physical iPhone has been measured yet.**

## What is in the folder

| Path | What it is |
| --- | --- |
| `Package.swift`, `Sources/` | The `MikeExercise3D` Swift package: runs on iOS 18+, Swift 6 language mode |
| `Lab/MikeLiftLab.xcodeproj` | A small separate app to try the lifts |
| `Tests/`, `Lab/UITests/` | 20 package tests and 2 UI tests |
| `Tools/pack.mjs` | Builds the eight-lift bundle from an upstream checkout |

Lifts: barbell squat, barbell bench press, barbell overhead press, barbell deadlift, machine leg press, lat pulldown, barbell row, dumbbell curl.

To run it, open the lab project and press Run. For a fixed state, launch with for example `-lift barbell-squat -body female -angle side -seek 0.5 -theme dark`.

## The look

- Flat Mike canvas (`#100F0E` dark, `#FBFBFA` light), with no background gradient and a dot-matrix floor that fades out.
- Satin clay body with muscle-fibre relief, drawn by our own shader graph (`Materials/MikeBody.usda`).
- Worked muscles run from yellow (helping) through lime to Mike green (main). The chips below use the same colours, and tapping a chip or a muscle shows only that muscle.
- Our own light rig and softbox reflections. The lights follow the camera, so the body reads well from every side.
- Best, Front, Side and Back views, moved with `cubic-bezier(0.65, 0, 0.35, 1)`. Drag turns, pinch zooms, and a touch interrupts a move.

Problems found in the source data and fixed in `pack.mjs`:

- Its camera bounds leave out machines and bar ends, which cropped the leg press and the deadlift.
- The body meshes have pinholes, visible as dark specks on a foot. Loops of up to six open edges are now closed. Larger open loops, mostly on the female mesh, are left as they were.

## Licences

Source: `github.com/cihataykas/talktofit-3d-exercises`, commit `61230a8`.

- `THIRD-PARTY-NOTICES.txt` ships in the bundle with both MIT notices: the player, bodies and exercises, and the `gym3d` equipment. The lab app shows it under Licences.
- The upstream name and logo are not covered by the licence, so they are not used. A test fails if upstream branding turns up in the bundle.
- Upstream's `PROVENANCE.md` says the bodies were generated with Tripo on the owner's paid plan. That is the owner's statement; we have not verified it. Check it before a public release.

## Build and tests

Mac: Apple M4, 16 GB, macOS 27.0, Xcode 27.3. Simulator: iPhone 17 Pro, iOS 27.0.

| Check | Result |
| --- | --- |
| Lab app, Release, Simulator | `BUILD SUCCEEDED`, no compiler warnings |
| Lab app, Release, device (arm64, unsigned) | `BUILD SUCCEEDED` |
| Package tests, Release | 15 of 15 passed |
| Lab UI tests | 2 of 2 passed |

The skinning test compares 32 poses with the unmodified upstream web skinner. The device build was made just before the bar-framing fix, which only changed the asset files and one test.

## Size

| Part | Bytes |
| --- | ---: |
| Movements (16 clips) | 1,030,588 |
| Equipment | 3,037,868 |
| Body rigs (4) | 5,034,860 |
| Body textures (2) | 1,427,867 |
| Catalogue and notices | 6,004 |
| **Asset bundle** | **10,537,187** |

The whole unsigned device lab app is 11.6 MB, or 8.1 MB zipped. The full upstream `data/` is 300.9 MB.

## Performance

Release build, Simulator on the M4, 8-second runs of continuous playback. An iPhone will differ, so these are not device numbers.

| Lift, target rate | fps | Late frames | Skinning mean / p95 | Main thread mean / p95 | CPU (100% = 1 core) | Memory now / peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Squat, 60 | 60.0 | 0 | 0.95 / 1.44 ms | 0.34 / 0.58 ms | 31% | 70 / 73 MB |
| Lat pulldown, 60 | 60.0 | 0 | 0.86 / 1.26 ms | 0.30 / 0.57 ms | 31% | 70 / 73 MB |
| Leg press, 60, run 1 | 57.2 | 2 | 0.86 / 1.36 ms | 0.39 / 0.69 ms | 30% | 89 / 89 MB |
| Leg press, 60, run 2 | 60.1 | 0 | 0.90 / 1.33 ms | 0.35 / 0.64 ms | 33% | 88 / 88 MB |
| Leg press, 60, run 3 | 60.0 | 0 | 1.01 / 1.46 ms | 0.36 / 0.60 ms | 34% | 69 / 72 MB |
| Leg press, 60, run 4 | 60.0 | 0 | 1.00 / 1.42 ms | 0.34 / 0.60 ms | 35% | 69 / 73 MB |
| Squat, 30 | 30.0 | 0 | 1.18 / 1.67 ms | 0.58 / 0.80 ms | 33% | 68 / 71 MB |

- fps counts display-link callbacks with a new pose. It does not measure GPU time.
- Leg press run 1 had one hiccup (12 ms on the main thread). Three repeats did not show it, and the cause is not known.
- 30 fps used no less CPU than 60 here. Do not assume it saves battery until a phone says so.
- First lift after launch: 1.6 s in six of seven runs, 0.7 s in one. Loading the shader graph takes most of it (1.0–1.3 s in the tests), and it is kept for later lifts. The very first launch after install took over 6 s. Load the material before the screen opens.

### Compared with upstream

Upstream skins on the CPU from a `CADisplayLink` on the main run loop, at the clip's 30 fps. Both versions were run in a tight loop in Release on the same Simulator:

| | Time per pose (median) | Thread | Rate |
| --- | ---: | --- | ---: |
| Upstream | 1.34–1.36 ms | main | 30 fps |
| Mike | 0.34–0.42 ms | background | 60 fps |

The upstream figure includes copying the vertices to the mesh. Ours does not: that copy is in the "main thread" column above. In live playback our skinning takes 0.9–1.2 ms, longer than in the tight loop. If a phone cannot keep up, poses are skipped rather than queued.

## Scaling to all 682 exercises

### What there is

| Upstream part | Files | Size | Typical file |
| --- | ---: | ---: | ---: |
| Movements, both bodies | 1,364 | 220.5 MB | 153 KB |
| of which mistake variants | | 113.6 MB | |
| Equipment | 1,609 | 68.5 MB | p95 214 KB, largest 1.3 MB |
| Body rigs and textures | 18 | 11.5 MB | 1.2 MB |

Without the mistake variants the full set is about 187 MB. That is too much for the app download, but each exercise is small: our clips average 64 KB plus their equipment.

### Recommendation: fetch each exercise when it is opened

1. **In the app:** the shared rigs and textures plus these eight lifts (the 10.5 MB bundle). The full set needs 16 rigs rather than 4, which would make the shared part about 11.5 MB.
2. **On a static host:** one file per clip and per equipment piece, named by content hash, with a small signed or bundled catalogue listing hashes and sizes.
3. **On opening an exercise:** download its clip and missing equipment, check the hashes, move them into the cache folder, then open it. `LiftLibrary(folder:)` already reads any folder, so the player does not change.
4. **Ahead of time:** fetch the lifts in the user's next workout on Wi-Fi. Cap the cache, for example at 60 MB, and drop the least recently used.
5. **Offline or failed:** keep the current still picture and text. The 3D view is an extra and never blocks logging.

### Why not Apple's asset packs first

- [On-Demand Resources](https://developer.apple.com/videos/play/wwdc2025/325/) is legacy and Apple tells developers to move off it.
- Its successor, [Apple-hosted asset packs](https://developer.apple.com/help/app-store-connect/manage-asset-packs/overview-of-apple-hosted-asset-packs), needs iOS 26 and [allows 200 packs per app](https://developer.apple.com/help/app-store-connect/reference/app-uploads/apple-hosted-asset-pack-size-limits/). One pack per exercise would not fit; packs per muscle group would, at several MB each.
- It is a good later option if Mike drops iOS 25 and older, because hosting is included.

### Before the first production use (milestone 2)

1. Measure on a real iPhone: GPU time, heat, battery and memory, including the oldest supported model.
2. Availability is done: weak-linked behind `@available(iOS 18, *)`, with the present pictures below that.
3. Try GPU skinning if the phone numbers call for it. That needs the Metal toolchain, which is not installed on the build Mac.
4. Have someone who knows the lifts review the form and the muscle shares. They come from upstream and have not been checked by us.
5. Trim data: quantise the bind weights, and drop the second body until the user picks it.

## Not checked

- Physical iPhone, and real Metal GPU profiling
- iOS 18 itself: only the iOS 27.0 runtime is installed on the Mac. The code compiles with iOS 18 as its minimum.
- Battery, heat, VoiceOver by ear, and very large text sizes
- Exercise form and muscle shares against a coach or a source

## Exercise icons and loops

Since 2026-12-29 every one of Mike's 153 lifts is drawn from the 3D body, everywhere. The old 2D animations and thumbnails (Open Exercises Dataset) are gone. Only that dataset's step texts remain, with their credit.

- **Icons** (stills, Best view) in every list and row: library, picker, search, workout rows, quick swap, plans, past lifts, trends, import.
- **Loops** (the rep on repeat) on the exercise page. They are clips drawn from the 3D model, not live 3D: the phone only decodes a small video, and only while it is on screen. The live player still opens only from "Fullscreen tutorial", for the 8 lifts in this package.
- 129 lifts use the same upstream movement and equipment.
- 24 lifts are made by us (`made-lifts.mjs`): the shared body in a movement of its own, with equipment modelled in Bob (`Tools/gear/*.pipe`). They replace 14 lifts without any match, 4 whose close match moved wrongly, and 6 that borrowed a close lift. The curtsy lunge has no equipment.
- To redraw them, follow `native/ios/Exercise3D/Tools/render-icons.md`.
