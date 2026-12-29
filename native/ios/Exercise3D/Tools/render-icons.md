# Exercise icons

The round exercise pictures in Mike are stills of the 3D lifter: the tutorial's own body, shader and lights in the lift's Best view, with only the hardest working muscles in green. They are drawn once on a Mac and shipped as WebP files. The app never loads 3D for them.

`icons.json` says which movement stands for which Mike exercise:

| Field | Meaning |
| --- | --- |
| `lift` | The upstream exercise |
| `match` | `exact`, or `close` when the stance or the equipment differs a little |
| `yaw`, `pitch` | The camera in degrees, 0 faces the chest. Without them, the lift's own Best view |
| `at` | Moment of the rep, from 0 to 1. Without it, the pose farthest from the start |
| `prop` | Other equipment in the hands, or `none` |

An exercise with no honest match is left out, and Mike keeps its old picture or its initial.

## Drawing them again

1. Get an upstream checkout with the clips that `icons.json` names (male only) and pack them:
   `node pack.mjs <upstream> <job>/lifts icons.json`, and copy `icons.json` to `<job>/icons.json`.
2. On the Mac, run the renderer in a booted Simulator, from `native/ios/Exercise3D`:

   ```sh
   TEST_RUNNER_MIKE_ICON_JOB=<job> xcodebuild test -scheme MikeExercise3D -configuration Release \
     ENABLE_TESTABILITY=YES IPHONEOS_DEPLOYMENT_TARGET=18.0 \
     -only-testing:MikeExercise3DTests/IconRenderer -destination "platform=iOS Simulator,id=<udid>"
   ```

   Add `TEST_RUNNER_MIKE_ICON_DRAFT=1` for a quick light-only pass that also prints which side shows the muscles best.
3. `node shrink-icons.mjs <job>/out` writes `public/exercises/icons` and `src/lib/train/exerciseIcons.ts`.
