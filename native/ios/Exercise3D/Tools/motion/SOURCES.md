# How the lifts move, and where that comes from

The lifter's body, the equipment and the places a lift goes through come from an MIT-licensed set whose movements were written as code. `pack.mjs` used to ship those movements as they were. Now it sends every one through `rep.mjs`, which keeps the places and makes the movement again.

## What is recorded and what is not

No free recording exists of a person benching, pressing, rowing or deadlifting a barbell that may also be used in an app you can buy. So this is a mix, and this table says which part is which. The numbers are Mike exercises, 153 in all.

| Movement | Exercises | Timing on the way down | Timing on the way up |
| --- | ---: | --- | --- |
| Squats and leg presses | 11 | recorded (one lifter with a dumbbell, two without) | recorded, three lifters with a dumbbell |
| Lunges and split squats | 5 | recorded | recorded |
| Side lunges | 2 | recorded | recorded |
| Hinges and bridges: Romanian deadlift, hip thrust, good morning, step-up | 18 | recorded from a single-leg deadlift without weight | the same |
| Raises, curls, flys, leg curls and extensions, calves | 44 | recorded from a lateral arm raise | the same |
| Crunches | 3 | recorded, one lifter | the same |
| Loaded walks | 5 | recorded steps, two walks with something in the hand | |
| Presses | 27 | borrowed from the arm raise | **keyed by hand**: fast, a slow sticking point, fast |
| Rows, pulldowns, pushdowns | 27 | borrowed from the arm raise | **keyed by hand**: fast start, dies out at the squeeze |
| Deadlifts from the floor | 5 | borrowed from the hinge | **keyed by hand**: slow off the floor, fastest past the knee |
| Kettlebell swing, mountain climber | 2 | **keyed by hand** | **keyed by hand** |
| Planks and other holds | 4 | **keyed by hand**: breathing only | |

The push press has a hand-keyed dip and drive too.

How long a rep takes, how long it pauses, and how far the trunk leans in each lift are set in `plan.mjs`. They are coaching norms, not measurements.

## What is made for every lift

- **Bar path.** Vertical over the middle of the foot for squats and floor pulls. A J on the bench press, lower on the chest than over the shoulders, with the way up closer to the rack than the way down. Around the face on the overhead press.
- **Body.** Deadlifts are solved from the lengths of the arms, back and legs: the knees clear the bar first, then the hips come through. Squats lean as the recorded ones do.
- **Tempo.** The way down is slower than the way up, with a pause at the turn and a soft lockout.
- **Small things.** A breath and brace before the hard part, the shoulder blades, a balancing sway, the grip settling, and one hand a moment behind the other with dumbbells.
- **Contact.** Arms and legs are solved again at the end, so hands and feet stay on what they hold or stand on.
- **Loop.** The last frame leads into the first. Nothing jumps.

## Licences

| Source | Used for | Licence |
| --- | --- | --- |
| [Reimer, Kapsecker, Fukushima, Jonas: ARKit against Vicon](https://zenodo.org/records/6527283) | squat, lunge, side squat, hinge, arm raise, crunch | CC BY 4.0 |
| [Michaud and others: dumbbell squats to fatigue](https://zenodo.org/records/23979972) | squat with a weight | CC BY 4.0 |
| [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu), files 123_05 and 123_09, in Bruce Hahne's BVH conversion | walking with a load | Free to use, also in products that are sold. The recordings themselves may not be sold. |
| [talktofit-3d-exercises](https://github.com/cihataykas/talktofit-3d-exercises) at `61230a8` | places, bodies, equipment | MIT |
| [gym3d](https://github.com/devteamdrew/gym3d) by devteamdrew, as packed there | equipment | MIT |

All of it was free. Only curves measured from the recordings are in this repository (`measured.json`, `gait.json`), never the recordings. `CREDITS.txt` goes into the shipped `THIRD-PARTY-NOTICES.txt`, and the app shows the credits under Acknowledgements.

Looked at and left out because their licence forbids commercial use: MotionBank, REHAB24-6 and a Kaggle gym set. UI-PRMD is free for any use, but has nothing the sets above do not.

## Files

| File | What it does |
| --- | --- |
| `plan.mjs` | How each lift is moved: law, seconds, bar line, lean. Start here to tune one |
| `timing.mjs` | Speed curves and the clock of a rep |
| `path.mjs` | The places of a source clip as one smooth path |
| `rep.mjs` | Makes the rep |
| `gait.mjs` | Makes the loaded walks |
| `trim.py`, `mocap.py`, `gait.py` | Measure the recordings again |
| `check.sh`, `check.mjs` | Look for jolts, sliding hands and feet, joints apart and frozen moments in all lifts, in about 7 seconds |

`sh motion/check.sh <upstream>` should end in eight times `all good`.
