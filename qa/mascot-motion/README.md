# Mascot motion QA

The [Figma exports](figma/) are the 402 × 874 reference frames from Mascot v1. Frames 01–07 cover walking, perching, peeking, the small reaction, a group moment, a full moment and the upper-limit message. The two `items` files show the wardrobe reference.

Run the live keep-out checks with `npx playwright test tests/e2e/mascot-motion.spec.ts`. The tests sample 30 seconds of WebKit motion at 375, 393 and 430 px. The same file covers Reduce Motion, the app's sheet and the future splash handoff. Run the path geometry and analytics checks with `npx vitest run tests/mascot-platforms.test.ts tests/mascot-rewards.test.ts`.

The Simulator evidence build uses `npx vite build --config qa/mascot-motion/vite.qa.config.ts --base=./ --outDir native/web --emptyOutDir`. Copy its output into a separate Simulator app bundle. The **Run mascot capture** button drives the production controller and switches the local diary through the fixture scenes. The fixture makes niacin comparable and supplies a fluoride reference for the synthetic full-score day. Production reference data currently prevents a natural 28-of-28 score. The fixture changes apply only to the QA bundle.

The Debug iOS build ran on the separate iPhone 18 Pro simulator and showed the home perch. Both device- and app-scope recording requests timed out at the device daemon before dispatch. The recordings and Figma-versus-Simulator pairs are pending.
