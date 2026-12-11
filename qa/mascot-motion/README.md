# Mascot motion QA

## Run 8: greeting stays on screen when the header returns

In run 7 the "Good evening" greeting vanished for 1 to 3 frames when the page bounced back to the top (frames 471-473 and 1143-1145 of `run7/scroll-up-down-reaction-60fps.mp4`). Root cause: the large title's hand-over to the compact title (`DiaryScreen.tsx`) ran from an IntersectionObserver, then a React state update, then a 180 ms opacity fade-in. The title could be back in view while the hide was still in force and then faded in. This was not mascot code. The page's scroll offset also reaches script a frame behind what is on screen, and a fast fling covers about 150 pt a frame. Fix: the hand-over now runs in the scroll event and sets the attribute on the DOM at once; the reveal has no transition (the hide still fades); and the title comes back 150 pt early on the way up. Regression test: `tests/e2e/mascot-motion.spec.ts` ("the greeting is visible on the first frame the header is back in view"), which failed before the fix with opacity 0 and 0.33 at scroll position 0.

`run8/scroll-clean-60fps.mp4` is a clean fling clip. The frame-by-frame check (a face-and-greeting detector over every frame) found 0 frames with the header in view and the greeting missing, out of 549 header-visible frames in the delivered clip (the same detector flags 6 frames in the run 7 clip, at the frames Fin reported).

The scroll-drift on-screen banner exists only in the QA fixtures (never in `src/`), and now shows only when `localStorage["mascot-qa-banner"] === "1"`. The result is always written to `document.documentElement.dataset.mascotQaReport` and the console.

## Run 7: face-only buddy anchored in the scroll content (current)

Fin saw the roaming buddy lag and trail when the page scrolled. The roaming buddy is gone. The buddy is now only its face, drawn inside Today's header slot (`[data-mascot-home]`), which is part of the scroll content, so the page moves it and nothing else does. There is no position tween, no animation-frame follow, no scroll listener and no transform that catches up. Reactions are an expression swap plus a small scale pulse on the face (tap 1.12, giggle three pulses of 1.08, tier 2 two pulses of 1.12 with a group-colour ring, tier 3 three pulses of 1.14 with a gold ring that stays faint once settled). Reduce Motion is a static expression swap with no scale. Messages (bubble, toast, actions) live in a fixed lane above the tab pill and never on the content. Hats, scarves and hand items show on the earned items page; the face wears face items only.

Evidence in [run7/](run7/):
- `scroll-up-down-reaction-60fps.mp4`: real finger flings (agent-device swipes) up and down while a reaction fires about every 1.2 s, then the group moment. The in-app probe reported face drift 0.000 px and face travel 0.000 px over 780 frames, largest scroll step 146 px per frame.
- `face-reaction-closeup-60fps.mp4`: the header cropped and enlarged: wake from sleep, tap, giggle, dizzy, small moment, group moment, full score.
- `sim/` stills and `figma/` frames for 01 to 07 and the earned items page, light and dark, and `figma-vs-sim-*.png` pairs. Figma frames (file `qiuJYDqhPFgJT9stRGG80N`, page "Mascot v1", the 14 Today frames) were updated first.
- The source recordings were variable frame rate (about 70 fps average with some 118 ms gaps while the machine was under load); the delivered clips are re-encoded to a constant 60 fps.

Checks: `E2E_PORT=5291 npx playwright test tests/e2e/mascot-motion.spec.ts` flings the scroller at 375, 393 and 430 px, samples the face every frame (drift must stay under 0.01 px, face transform must stay scale-only), fires a reaction mid-fling, and covers Reduce Motion and the splash hand-off. `npx vitest run tests/mascot-renderer.test.ts tests/mascot-rewards.test.ts tests/today-v7-surface.test.ts` covers the face renderer, analytics allowlist and copy checks.

The Simulator build is the same as before: `npx vite build --config qa/mascot-motion/vite.qa.config.ts --base=./ --outDir /tmp/mike-mascot-qa-bundle-r7 --emptyOutDir`, copied over `public/` of a Simulator `Mike.app` (`com.bootsphotography.Mike.MascotMotionQA`). The fixtures in `sim-fixtures.ts` drive the production controller; the fixture makes niacin comparable and supplies a fluoride reference for the synthetic full-score day, in the QA bundle only. After 21:30 the buddy dozes as in production, so the fixtures tap once to wake it.

## Earlier run (superseded)

The files directly in this folder (`walk.mov`, `dodge.mov`, `peek.mov`, `tap.mov`, `micro-complete.mov`, `full-score.mov`, `reduce-motion.mov`, `sim/`, `figma/` and `figma-vs-sim-*`) show the roaming full-body buddy that run 7 removed. They are kept only as history.

The [Figma exports](figma/) are the 402 × 874 reference frames from Mascot v1. Frames 01–07 cover walking, perching, peeking, the small reaction, a group moment, a full moment and the upper-limit message. The two `items` files show the wardrobe reference.

Run the live keep-out checks with `npx playwright test tests/e2e/mascot-motion.spec.ts`. The tests sample 30 seconds of WebKit motion at 375, 393 and 430 px. The same file covers Reduce Motion, the app's sheet and the future splash handoff. Run the path geometry, renderer and analytics checks with `npx vitest run tests/mascot-platforms.test.ts tests/mascot-rewards.test.ts tests/mascot-renderer.test.ts tests/today-v7-surface.test.ts`.

The Simulator evidence build uses `npx vite build --config qa/mascot-motion/vite.qa.config.ts --base=./ --outDir /tmp/mike-mascot-qa-bundle --emptyOutDir` copied into a standalone Simulator `.app` bundle (`com.bootsphotography.Mike.MascotMotionQA`). The QA fixtures drive the production controller and switch the local diary through the fixture scenes. The fixture makes niacin comparable and supplies a fluoride reference for the synthetic full-score day; production reference data currently prevents a natural 28-of-28 score. The fixture changes apply only to the QA bundle.

Captured iOS Simulator (`Mike M2 QA iPhone 18 Pro`, iOS 27.0) evidence:
- Motion recordings (`.mov`, 804 × 1748 @ 30 fps): `walk.mov`, `dodge.mov`, `peek.mov`, `tap.mov`, `micro-complete.mov`, `full-score.mov`, `reduce-motion.mov`.
- Stills in [sim/](sim/): `01-light.png`–`07-light.png`, `items-light.png`, `01-dark.png`–`07-dark.png`, `items-dark.png`.
- Side-by-side pairs: `figma-vs-sim-01-light.png`–`figma-vs-sim-07-light.png`, `figma-vs-sim-items-light.png`, `figma-vs-sim-01-dark.png`–`figma-vs-sim-07-dark.png`, `figma-vs-sim-items-dark.png`.
