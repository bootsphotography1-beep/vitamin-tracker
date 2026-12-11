# Mascot motion QA

The [Figma exports](figma/) are the 402 × 874 reference frames from Mascot v1. Frames 01–07 cover walking, perching, peeking, the small reaction, a group moment, a full moment and the upper-limit message. The two `items` files show the wardrobe reference.

Run the live keep-out checks with `npx playwright test tests/e2e/mascot-motion.spec.ts`. The tests sample 30 seconds of WebKit motion at 375, 393 and 430 px. The same file covers Reduce Motion, the app's sheet and the future splash handoff. Run the path geometry, renderer and analytics checks with `npx vitest run tests/mascot-platforms.test.ts tests/mascot-rewards.test.ts tests/mascot-renderer.test.ts tests/today-v7-surface.test.ts`.

The Simulator evidence build uses `npx vite build --config qa/mascot-motion/vite.qa.config.ts --base=./ --outDir /tmp/mike-mascot-qa-bundle --emptyOutDir` copied into a standalone Simulator `.app` bundle (`com.bootsphotography.Mike.MascotMotionQA`). The QA fixtures drive the production controller and switch the local diary through the fixture scenes. The fixture makes niacin comparable and supplies a fluoride reference for the synthetic full-score day; production reference data currently prevents a natural 28-of-28 score. The fixture changes apply only to the QA bundle.

Captured iOS Simulator (`Mike M2 QA iPhone 18 Pro`, iOS 27.0) evidence:
- Motion recordings (`.mov`, 804 × 1748 @ 30 fps): `walk.mov`, `dodge.mov`, `peek.mov`, `tap.mov`, `micro-complete.mov`, `full-score.mov`, `reduce-motion.mov`.
- Stills in [sim/](sim/): `01-light.png`–`07-light.png`, `items-light.png`, `01-dark.png`–`07-dark.png`, `items-dark.png`.
- Side-by-side pairs: `figma-vs-sim-01-light.png`–`figma-vs-sim-07-light.png`, `figma-vs-sim-items-light.png`, `figma-vs-sim-01-dark.png`–`figma-vs-sim-07-dark.png`, `figma-vs-sim-items-dark.png`.
