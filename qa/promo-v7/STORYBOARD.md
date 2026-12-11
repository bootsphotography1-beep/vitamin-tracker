# Promo v7: storyboard

Two vertical films for Mike, 1080 × 1920, 30 fps, 17.0 s each, no voiceover. Figma: file `qiuJYDqhPFgJT9stRGG80N`, page **Promo v7** (node `84:3`), one card per beat with its still, caption, picture and sound notes. The stills are snapshots of the HyperFrames compositions in `hf/`.

Look: the v7 white and black, Satoshi captions (600–650, −0.025em, one accent word per beat, house word reveal), a frameless phone with an 8 px black edge, and the buddies as the only colour. Motion: house curves only (MOVE, EXIT, STAGE, EASY), whips with a 6-frame overlap so no frame is empty, a push or float on every hold, HyperFrames page motion blur at a 180° shutter, and EEVEE motion blur on the Blender renders.

## A · GLP-1 mode: "Make every bite count"

One true thing: on a GLP-1 people eat less, so each meal has to count, and Mike's buddy helps with that while the answer stays on the phone.

| # | Time (s) | Picture | Caption | Sound |
|---|---|---|---|---|
| 1 | 0.00–2.32 | The phone rises. Onboarding clip 01: Cap's art flies from Choose your buddy to "Are you on any GLP-1 medications?", nothing selected. | Smaller meals / on a **GLP-1?** | swish, pop |
| 2 | 2.32–5.23 | Whip to Welcome (clip 03, after the answer has left): the ring counts 0 to 28. | Make every / bite **count** | whoosh, 17 rising clicks, pop on 28 |
| 3 | 5.23–7.55 | Whip to Today (run 8, clean): score 63, 18 of 28 covered, Cap's face in the header. At 6.97 s the face lifts off as a 3D face; the flat face is cleared under it. The phone drops away. | See what your / day **covers** | whoosh, swish and pop, a whoosh on the turn |
| 4 | 7.55–11.03 | The 3D face settles over a soft shadow. A notification slides in: Cap, "Start with protein and one micronutrient-rich food." / "Open Mike to log breakfast when you're ready." The face pulses as it lands. | Reminders in your / buddy's **voice** | chime, click |
| 5 | 11.03–13.93 | More › GLP-1 with no answer stored. "It stays on this device." is underlined, with a push in. | Your answer stays / on your **phone** | swish, two clicks, a riser that ends on the hit |
| 6 | 13.93–17.00 | White end card: Sprig and Ringo land, then Cap on the track's section hit (13.93 s). "Mike", "Make every bite **count.**", "Link below ↓". | | pops, a thud on the hit, nothing tonal under the link |

Music: HeyGen library track `090ac12a2c99462e86bbfe08a52dabb1` ("upbeat warm instrumental, acoustic light folk-pop, hand claps, guitar"), 103.4 bpm, from 3.843 s, so every cut is on a beat and its strong low onset at 17.76 s lands on the end card.

## B · The new v7 look: "Meet the new Mike"

One true thing: the redesign feels alive from the first frame: the buddy opens the app, every step hands off smoothly, and the buddy's face reacts without getting in the way.

| # | Time (s) | Picture | Caption | Sound |
|---|---|---|---|---|
| 1 | 0.00–2.39 | The launch splash, Sprig light (run 6): hold, buddy swap, wordmark, iris to Today. Cut before the header buddy fades in. | Meet the / new **Mike** | swish, pop, swish |
| 2 | 2.39–4.31 | Whip to Choose your buddy (clip 01): Continue, and Cap's art flies to the next page. | Pick your / **buddy** | whoosh, click, pop |
| 3 | 4.31–7.19 | The dark closes in as a circle (no white flash). Building your day, dark (clip 09): the ring fills to 100 %. | Every step / **flows** | whoosh, 14 rising clicks, pop |
| 4 | 7.19–10.07 | The light closes back in. Today (run 8): the top, then a fling down. The face rides with the content. | Today, / **redesigned** | whoosh, swish, pop |
| 5 | 10.07–13.43 | Close-up card (run 7): eyes open, a happy pulse, the gold-ring moment. At 12.59 s the grinning face lifts off in 3D and turns once. | A face that / **reacts** | whoosh, three clicks, a soft chime, swish and pop |
| 6 | 13.43–17.00 | Black closes in around the face. Cap lands on the section hit (13.92 s); Sprig and Ringo pop in on the next beats. "Mike", "Pick your buddy.", "Link below ↓". | | riser, a thud on the hit, pops |

Music: HeyGen library track `8f6fb10bf5cf4302849c7d4b4101a6a3` ("upbeat, glitchy modern pop electronic instrumental, playful and trendy, 125 BPM"), from 4.08 s, so its 18.00 s section hit lands on Cap's landing.

## Real vs illustrative

| Element | Source |
|---|---|
| Onboarding screens and transitions | Captured: `t3/onboarding-motion` @ 36df4b47, simulator clips 01, 03 and 09 |
| Launch splash | Captured: `t3/splash-motion` @ c0e82905 (run 6), `sprig-light.mov` |
| Today and the face buddy | Captured: `t3/mascot-motion` @ 440ea9f9, run 8 `scroll-clean-60fps.mp4`; the close-up is run 7 `face-reaction-closeup-60fps.mp4` |
| More › GLP-1 | Captured: Playwright WebKit at 3×, the v7 build @ 089a0613, no GLP-1 answer stored (`capture/glp1.mjs`) |
| 3D buddy faces | Modelled in Blender from real pixels: 6× Playwright captures of the face renderer @ 440ea9f9 (`capture/faces.mjs`, `capture/expr.mjs`), mapped onto a puffy disc. Nothing redrawn |
| Notification banner | Drawn (DOM). Every word is a real string from `src/lib/glp1Copy.ts` (Cap's breakfast line); the icon is the build's `AppIcon-512@2x.png` |
| Captions, end card, phone edge, shadows, wipes | Drawn (DOM) |

## Claims check

- No user health data: every screen uses the QA seeds and fixtures (synthetic meals), and the GLP-1 question is shown with nothing selected. The film never shows an answer.
- "Your answer stays on your phone": `src/lib/glp1Profile.ts` (stored in `mike.v7.buddy` on this device only; never sent to analytics, Superwall, the AI services or the account; `tests/glp1-privacy.test.tsx`), and the app's own line "It stays on this device." (`glp1SettingsIntro` in `src/lib/glp1Copy.ts`).
- "Reminders in your buddy's voice": `glp1MealCopy` in `src/lib/glp1Copy.ts` (Yes tailors the copy, as the buddy). **That file marks every string as a placeholder until Fin sends his edits**, so the banner line may change.
- "Make every bite count", "28": the app tracks 28 vitamins and minerals (Welcome screen; `SCORE_NUTRIENT_IDS`).
- No dosing advice, no drug brand names, never "deficient", no weight-loss or medical claims, and no all-caps labels.

## As built (2026-12-11)

- **A, beat 4:** one reminder banner, not two. The second line could not be read in its 1.8 s. The face settles at y 690 (340 px), the banner at y 930, and both drift slightly through the hold.
- **A, beat 5 → 6:** the settings phone and the last caption leave at T5 − 0.85 s, so the stage is clear. Cap drops in from 420 px above and lands on the track's hit (13.93 s); Sprig and Ringo land half a beat and a beat later (14.22 s, 14.51 s).
- **B, beat 1:** the splash clip runs to 1.07 s, ending on Today's clean greeting with the empty perch. The cut at 1.00 s held a frame where the iris edge clipped the "G".
- **B, beat 2:** the buddy chooser holds 0.85 s before Continue, so the caption and the chooser are on screen together; the flight lands at 3.84 s.
- **B, beat 4:** run 8 0.3–2.3 s (the top of Today, then a fling down), not the fling back up: that one passes the "QA label fixture" row.
- **Both end cards:** "Mike" at y 820, the tag at 1020, the link pill at 1140, out of the Reels and TikTok bottom zone; a slow push in (1 → 1.08) runs past the last frame.
- **Both:** recorder-sourced clips are de-duplicated and sampled sharp; onboarding clips get the 180° two-frame blend (README, "Clip treatment").
