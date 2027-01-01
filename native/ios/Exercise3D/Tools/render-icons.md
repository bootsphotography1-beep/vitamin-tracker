# Exercise icons and loops

Every exercise in Mike has two things drawn from the 3D lifter, one per theme each:

- an **icon**, a round still in the lift's Best view, for lists and rows (`public/exercises/icons`, WebP)
- a **loop**, the whole rep on repeat, for the exercise page (`public/exercises/loops`, MP4, 640 × 360, 30 fps, no sound)

They share the tutorial's body, shader and lights, with only the hardest working muscles in green. They are drawn once and shipped as plain files. The app never runs 3D for them. The live 3D player opens only from "Fullscreen tutorial".

`icons.json` says which movement stands for which Mike exercise:

| Field | Meaning |
| --- | --- |
| `lift` | The movement: an upstream exercise, or one from `made-lifts.mjs` |
| `match` | `exact`, or `made` when upstream has no true movement or equipment for it and we made them |
| `from` | For `made`: the upstream movements it is built from |
| `yaw`, `pitch` | The camera in degrees, 0 faces the chest. Without them, the lift's own Best view |
| `at` | Moment of the rep for the icon, from 0 to 1. Without it, the pose farthest from the start |
| `loopYaw`, `loopPitch` | Another camera for the loop, where the icon's hides the movement |
| `loopFit` | The loop's framing: `reach` lets a machine make the body smaller, up to that many times; `fill` is the share of the picture used |
| `prop` | Other equipment in the hands, or `none` |

There are 129 exact lifts and 24 made ones. A lift that is only close to an upstream one is made: it needs the right movement and the right equipment, and it has to hold up when it plays.

## Files

| File | What it does |
| --- | --- |
| `pack.mjs` | Packs movements, bodies and equipment from an upstream checkout |
| `body/` | Mike's own body: the upstream mesh with a realistic gym-fit build, rested on every seat and pad. See `body/README.md` |
| `gear/*.pipe` | Our equipment, modelled as closed solids in [Bob](https://github.com/Bndrwe/bob) |
| `bob.mjs` | Builds `gear/` into GLB files and reads them back. `pack.mjs` runs it |
| `poser.mjs`, `made-lifts.mjs` | Pose the 24 lifts that upstream does not have, around that equipment |
| `motion/` | Gives every lift a human rep: bar path, tempo, breath, balance. See `motion/SOURCES.md` for what was recorded and the licences |
| `golden.mjs` | Writes the reference poses that the Swift tests compare with |
| `draw.mjs`, `page/` | Draw icons and loops on a PC, in Chrome with the GPU (three.js), then ffmpeg |
| `ship.mjs` | Puts the drawings into `public/exercises` and writes `src/lib/train/exerciseIcons.ts` |

## The made lifts

The body is the same mesh in all 153 exercises; Bob does not model it. A made lift is that body in a movement of our own, with equipment from `gear/`. The curtsy lunge needs no equipment.

A part in a `.pipe` file is named `gear__finish`. The finish (`steel`, `frame`, `pad` or `rubber`) picks one of the materials that the upstream equipment gets, so both look alike. Lengths are in metres, Z is up and the lifter faces −Y. Look at one script with `node bob.mjs <folder> small-gear`. On Windows, Bob runs through WSL.

## Drawing them again

1. Get an upstream checkout with the clips that `icons.json` names, including those under `from` (male only), and pack them:
   `BODY=<rigs> node pack.mjs <upstream> <job>/lifts icons.json`, and copy `icons.json` to `<job>/icons.json`.
   `<rigs>` is Mike's body from `body/make.sh`. Without it you get the old bodybuilder sculpt.
   Then check the movement: `sh motion/check.sh <upstream>`.
2. Look before you draw. This makes one strip of moments per exercise in `<job>/sheet`:
   `node draw.mjs <job> sheet [exercise ...]`
3. Draw. All 306 loops take about 6 minutes:
   `CRF=29 PAGES=10 node draw.mjs <job> loops [exercise ...]` and `node draw.mjs <job> icons [exercise ...]`
4. `node ship.mjs <job>`. It takes what was drawn and leaves the other files alone.
5. The eight tutorials: `BODY=<rigs> node pack.mjs <upstream> ../Sources/MikeExercise3D/Lifts3D`, then `node golden.mjs <upstream>/web/src/player`.

All icons and loops now come from `draw.mjs`. `Tests/MikeExercise3DTests/IconRenderer.swift` can draw the icons on a Mac and matches it closely.

## Checking the packed poses

Run `node --test motion/anatomy.test.mjs` and then
`node motion/audit.mjs <job>/lifts ../Sources/MikeExercise3D/Lifts3D report.json`
with both packs built from the same body. The audit exits nonzero on a failed check or incomplete catalogue.
It samples every frame with the renderer's joint transforms. Light and dark share one pose track.
The report gives ranges in degrees and the worst frame and excess per violation. Collision distances are in millimetres.

`motion/constrain.mjs` solves the poses during packing. Repack and redraw affected lifts after edits.
The audit uses interior limb probes, gear surfaces, cable shapes and nominal grip radii. Check the rendered
contact points as well, especially on bent handles or padded surfaces.

The rotation pass checks every transition including the last frame back to the first.
`jump/` measures the shortest angular distance between two orientations, in the
world frame and relative to the parent. `twist/` measures axial rotation about
the segment's bind axis. `rollStep/` measures the change in signed axial angle.
The thresholds in `motion/rotation.mjs` assume this library's 30 fps. A single
frame can have several flags. Each flag reports its worst excess in degrees.
To plot the joint traces, set `TRACE` to an existing directory before running the audit.
It writes one JSON file per exercise ID with one row per frame.

`motion/orient.mjs` transports elbow and knee hints through lockout and filters
rotations on the short quaternion arc. It separates swing and twist, distributes
pronation along the forearm, and allocates time across the whole rep including
the equipment. Keep all of that work in the packer so videos and live tutorials
use the same authored motion.
