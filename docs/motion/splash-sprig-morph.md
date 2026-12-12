# First-run splash → Sprig morph

Approved by Fin on Dec 12 2026 at 2:42 PM (via Grokius). Design: Figma `qiuJYDqhPFgJT9stRGG80N`, page "Splash → Sprig handoff — Dec 12" (`177:2`), and `/Users/fin/mike-ads-out/splash-sprig-handoff/NOTES.md`, section "Revision Dec 12 2:42 PM".

On a true first run in the iOS app, the buddy intro replaces the Welcome (`src/App.tsx`, `showsIntro`). The splash ring then turns into Sprig on his card: it glides on his 40 pt arc onto his card art, tightens into his body, and pops once while his face and leaf appear. The card art takes over, his arms and feet fade in, and he is preselected. This replaces the 200 ms fallback crossfade that ran on this path before.

## Timeline

t = 0 is `mike:launch-reveal`. Only transform and opacity animate.

| ms | Segment | What moves | Curve |
|---|---|---|---|
| 0 → 240 | Hold | Head sweep and wordmark letters only | — |
| 240 → 440 | M and wordmark out | M opacity 1 → 0 and scale 1 → 0.9 (in place); wordmark opacity 1 → 0; sweep head off at once | cubic-bezier(0.2, 0.8, 0.2, 1) |
| 240 → 590 | Ring glide | Centre from the splash ring to Sprig's body centre, lifted 40 × 4p(1 − p) pt (Sprig's arc, peak 40 pt at p = 0.5); ring scale 1 → 0.30 (166.9 → 50.1 pt) | p = cubic-bezier(0.2, 0.8, 0.2, 1) over 350 ms |
| 240 → 590 | Light ring goes solid | Track opacity 0.12 + 0.88 × min(1, p / 0.5) (solid #1F9254 by half the travel). Dark: already solid white, unchanged | glide progress p |
| 240 → 590 | Ground fades | Splash canvas 1 → 0 (one solid canvas, iris hole closed) | cubic-bezier(0.2, 0.8, 0.2, 1) |
| 590 → 710 | Tighten | Ring and Sprig's body-colour disc shrink together, 50.1 pt → 0.8 × his body; ring opacity 1 → 0, body 0 → 1 | cubic-bezier(0.4, 0, 1, 1) |
| 710 → 1080 | Spring pop | Sprig 0.80 → 1 about his body centre; one overshoot, peak 1.0136 at 934 ms, no second bounce | spring response 0.34, damping fraction 0.65 (stiffness 341.5, damping 24.0, mass 1) |
| 710 → ~798 | Face in | Eyes, blush, mouth, tongue: opacity min(1, x / 0.6) | the pop spring's progress x, clamped |
| 710 → ~873 | Leaf grows | Stem and leaves: scale min(1, x) from the stem base | the pop spring's progress x, clamped |
| 1080 | Hand-off | Splash unmounts; the card art shows his body, face and leaf in the same go; Sprig is preselected | — |
| 1080 → 1220 | Limbs in | Arms, feet and the two sparkles: opacity 0 → 1 | cubic-bezier(0, 0, 0.58, 1), 140 ms |
| 1080 → ~1384 | Outline | Sprig card's rule colour → ink outline | SELECTION_SPRING 0.30 / 0.80 |
| 1080 → 1220 / 1460 | Header | Mike mark → Sprig chip (140 ms host fade), chip avatar pop 0.9 → 1 (380 ms) | the intro's own (intro.css) |

**Limb fade, chosen:** 140 ms, ease-out cubic-bezier(0, 0, 0.58, 1), opacity only, straight after the pop (1080 → 1220 ms). These are the revision's numbers. They match the intro's own host fade (`onb-host-fade`, 140 ms ease-out), so the limbs read as part of the intro and finish before the outline spring settles.

**Reduce Motion** (`prefers-reduced-motion`, `useReducedMotion`): no morph. The splash runs its plain 200 ms crossfade, and Sprig is preselected when it starts, so the intro fades in with him already picked. If Reduce Motion is switched on during the morph, the same crossfade takes over, the card art is handed back and Sprig is preselected.

**Preselect:** `preselectBuddy("sprig")` (`src/state/buddyStore.ts`) writes the same `mike.v7.buddy` choice a tap on his card writes. It only picks when nobody has picked yet, so it never replaces a real choice. `V7Intro` treats a stored pick as its pick in the same render, so the outline, the chip, the GLP-1 copy ("This helps Sprig…") and Continue all behave as if Sprig was tapped. `introDone` stays false until the intro's own final Continue.

## Where it lives

- `src/lib/splashSprigMorph.ts`: every constant above, the curves, the spring and `sprigMorphStateAt(ms)`. Each layer's keyframes are sampled from it at 120 Hz (`buildSprigMorphTracks`), so the arc and the spring live in the samples.
- `src/lib/sprigArtLayers.ts` and `src/components/v7/sprigCoreArt.ts`: Sprig's card art (`src/assets/v7/buddies/sprig-{light,dark}.svg`) split into body, leaf, face, limbs and sparkles. The splash's Sprig and the card's limbless "core" layer come from the same paths, so the swap at 1080 ms is pixel-identical.
- `src/components/ColdStartSplash.tsx`:
  - in the first-run look-up, the intro check (`sprigCardTarget`) comes before the Welcome-ring check
  - phase `morph`
  - the layout effect that starts every Web Animation in one commit
  - `land()` runs on the pop's `finished` (backstop timer 840 + 120 ms)
  - `SELECTED_ART_SCALE` and the `data-sprig-morph` attribute on `<html>`
- `src/styles/cold-start-splash.css`: the "First run with the buddy intro showing" block (M, wordmark and head out, the ground fade, the track group, the Sprig layer, and the no-Web-Animations fallback).
- `src/styles/v7/intro.css` (last block) and `src/styles/v7/v7.css` (`.v7-art-core`): the card art is hidden while the splash owns it (`data-sprig-morph="owned"`). During the limb fade (`"limbs"`), the core shows and the full art fades in over it.
- `src/components/v7/BuddyCard.tsx` (`data-buddy`, `coreLayer`), `BuddyAvatar.tsx` (`BuddyArt` core images) and `V7Intro.tsx` (`pick = tapped ?? prefs.buddy`; Sprig's card gets `coreLayer`).

Reused, unchanged:
- the hold: `handoffHoldMs`, `NATIVE_VEIL_DISSOLVE_MS = 240`
- `HANDOFF_RING_MS = 350` and `--mike-ease-standard`
- Sprig's arc: `BUDDY_SPLASH_SPECS.sprig.flightArcPx = 40`
- Sprig's landing spring: `BUDDY_SPLASH_SPECS.sprig.landSpring`, 0.34 / 0.65
- `SELECTION_SPRING`

The iris and the returning-user splash are not touched.

## Deviations from the Figma frames, on purpose

1. **Sprig lands at his selected size.** When a card is selected, the intro draws its art at 1.04 with a back-out pop (intro.css). If the morph landed at 1.0 and the preselect then popped the art, that would be a second bounce right after the spring's one overshoot. Fin's motion lessons rule that out ("one soft overshoot, no second bounce"; "never a wobble"). So the whole morph targets the art at 1.04 about the slot's centre, and that transition is skipped during the hand-off. Body: 36.7 pt instead of 35.3 pt; disc: 29.4 pt instead of 28.2 pt.
2. **The disc is Sprig's own body shape** (an ellipse, 0.917 aspect), not a circle. The tighten then ends exactly on his body at 0.8, and the pop starts from it without a step.
3. **The card's border width snaps during the hand-off.** Only its colour rides the selection spring. Otherwise the selected padding's 1 px change would slide the just-landed art 1 px and back.
4. **The two sparkles of the card art fade in with the limbs.** They are not in the Figma master.
5. **No S drift.** Following the revision, Sprig's 14 pt S drift is not applied.

## Tests

- `tests/splash-sprig-morph.test.ts`: timings, the arc's 40 pt peak, 0.30 on arrival, solid by half the glide, tighten to 0.8, the pop peak (1.0136 near 934 ms) with no second bounce, face by ~798 and leaf by ~873 ms, and the sampled tracks.
- `tests/cold-start-splash.test.tsx`, "the ring becomes Sprig on the buddy intro": the morph replaces the crossfade, the card art is hidden while it lands, landing at 1080 ms with preselect and the limb fade, an existing pick is kept, the Reduce Motion crossfade still preselects, a non-buddy step keeps the old crossfade, and the Web Animations path.
- `tests/v7-intro.test.tsx`: a preselect is a real pick (outline, chip, Continue, GLP-1 copy), it never replaces a tap, and only Sprig's card carries the core layer.
- `tests/sprig-art-layers.test.tsx`: the art split, dark Sprig and the M keep ink eyes, glasses and pupils, no stylesheet recolours them, and the hand-off CSS stays in sync.
