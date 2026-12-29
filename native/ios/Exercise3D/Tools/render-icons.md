# Exercise icons and loops

Every exercise in Mike has two things drawn from the 3D lifter, one per theme each:

- an **icon**, a round still in the lift's Best view, for lists and rows (`public/exercises/icons`, WebP)
- a **loop**, the whole rep on repeat, for the exercise page (`public/exercises/loops`, MP4, 640 × 360, 30 fps, no sound)

They share the tutorial's body, shader and lights, with only the hardest working muscles in green. They are drawn once and shipped as plain files. The app never runs 3D for them. The live 3D player opens only from "Fullscreen tutorial".

`icons.json` says which movement stands for which Mike exercise:

| Field | Meaning |
| --- | --- |
| `lift` | The movement: an upstream exercise, or one from `made-lifts.mjs` |
| `match` | `exact`; `close` when the stance or the equipment differs a little; `made` when upstream has no true movement and we posed it |
| `from` | For `made`: the upstream movements it is built from |
| `yaw`, `pitch` | The camera in degrees, 0 faces the chest. Without them, the lift's own Best view |
| `at` | Moment of the rep for the icon, from 0 to 1. Without it, the pose farthest from the start |
| `loopYaw`, `loopPitch` | Another camera for the loop, where the icon's hides the movement |
| `prop` | Other equipment in the hands, or `none` |

A close lift has to show the same movement when it plays, not only in a still. Where it did not, the lift is made.

## Files

| File | What it does |
| --- | --- |
| `pack.mjs` | Packs movements, bodies and equipment from an upstream checkout |
| `poser.mjs`, `made-lifts.mjs` | Pose the 18 lifts that upstream does not have |
| `draw.mjs`, `page/` | Draw icons and loops on a PC, in Chrome with the GPU (three.js), then ffmpeg |
| `ship.mjs` | Puts the drawings into `public/exercises` and writes `src/lib/train/exerciseIcons.ts` |

## Drawing them again

1. Get an upstream checkout with the clips that `icons.json` names, including those under `from` (male only), and pack them:
   `node pack.mjs <upstream> <job>/lifts icons.json`, and copy `icons.json` to `<job>/icons.json`.
2. Look before you draw. This makes one strip of moments per exercise in `<job>/sheet`:
   `node draw.mjs <job> sheet [exercise ...]`
3. Draw. All 306 loops take about 6 minutes:
   `CRF=29 PAGES=10 node draw.mjs <job> loops [exercise ...]` and `node draw.mjs <job> icons [exercise ...]`
4. `node ship.mjs <job>`. It takes what was drawn and leaves the other files alone.

The icons of the 135 lifts that upstream has were drawn on a Mac by `Tests/MikeExercise3DTests/IconRenderer.swift`, before `draw.mjs` existed. The two renderers match closely, so either can replace a picture.
