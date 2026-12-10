# Mike v7 build: changelog and QA notes

Figma v7 (`qiuJYDqhPFgJT9stRGG80N`, node 34:2449) is the visual source of truth. Platform: React + TypeScript in a Capacitor shell; there is no SwiftUI screen layer, so every screen is built in `src/`. Native parts (app icon, build number) are in `native/ios/`.

## Deliberate differences from the v7 PNGs (owner decisions, 2026-12-10)
1. Group and field labels are sentence case, same small grey size, no letter-spacing (Serving, Weight, Volume, Connect, Connected agents, Permissions, MCP server URL). v7 draws them in caps.
2. All numbers use the system sans (`-apple-system`) with tabular figures, not the serif: the amount "28", kcal, %, micros counts, times, 4-digit values. Newsreader is only for titles, headers, buddy names and the words Yes / No.
3. Barcode scanning stays. The Log food tabs are Barcode · Search · Quick Add (Figma draws Scan). Only AI photo recognition is removed.
4. Gold, blue and green % text on light surfaces is darkened so it reaches 4.5:1 (Figma's #E09400 is 2.3:1 on #F6F6F6). Dots and bars keep the Figma colours. Revoke text is #C8372B (outline keeps #E5483B).
5. "Connect an agent" title is Inter Semi Bold 24, as drawn in Figma (the brief said serif).
6. The dropdown scrolls inside the space above the Log Foods bar on short phones (iPhone SE).

## Connect an agent: what is real
The Mike MCP server authenticates agents with OAuth and exposes only list-grants and revoke (`services/mike-mcp`). It has no connection token, no regenerate, and no per-permission toggle endpoint, and no server endpoints were added. So the screen shows: the real server URL (`<VITE_AGENT_MCP_URL>/mcp`) with copy and a QR code that encodes it; real connected agents with last-active time; Permissions rows driven by the grant's scopes (`diary:write` = Log food, `diary:read` = Read today's micros) as read-only switches; and a real Revoke with confirmation. The "Connection token" row and "Regenerate token" are built in the component (`ConnectionCard token=`) and shown in the dev gallery, but are not shown in the app.

## GLP-1 follow-up (proposed content)
When Yes is picked: "How often do you take it?" Weekly / Daily / Not sure, in compact cards styled like Yes/No. Stored on the device only (`mike.v7.buddy`). No drug names anywhere.

## File by file
New
- `src/components/v7/*` FoodRow, FoodTile, FavoriteTile, HeadPills, AmountCard (+ serving dropdown), MicroList, BuddyAvatar, BuddyCard, BuddyPicker, Glp1Choice (ChoiceList), ConnectCards, Qr, V7Intro, MikePillMark, DevGallery (dev only: `#/dev/gallery`).
- `src/styles/v7/*` tokens, components, intro, log-food, portion, connect, today (light + dark, Reduce Motion crossfade).
- `src/lib/spring.ts` SwiftUI-style springs as CSS `linear()`; dropdown response 0.35 / damping 0.85, selection 0.3 / 0.8.
- `src/lib/qr.ts` QR encoder (byte mode, ECC M), checked against Apple's Vision scanner.
- `src/lib/v7Micros.ts`, `src/lib/agentsRequest.ts`, `src/state/buddyStore.ts`.
- `scripts/make-app-icons.mjs` pill icon generator (opaque RGB PNG, light/dark/tinted).
- Tests: qr, spring, v7-micros, buddy-store, v7-intro, v7-components.

Changed
- `QuickLogScreen.tsx`, `StickyActions.tsx`, `AddFoodSheet.tsx`: Log food (frame 05). MacroFactor-style list rhythm, no coloured rings around foods, favorites row, "<Meal> picks", Latest, "Log with your agent" row, bottom search + Log Foods. Answers: MacroFactor-like log food with no coloured rings; AI scan removed (barcode kept).
- `PortionScreen.tsx`: serving screen (06). Amount card, unit pill, dropdown with Serving / Weight / Volume and grams, "Micronutrients in this entry" with "% daily value", Log Foods. Gram number is the smaller size (Figma 50 pt, glyph about 35 pt). Answers: smaller gram number; serving dropdown with grams and grouped categories.
- `v7/V7Intro.tsx`, `App.tsx`: buddy select as onboarding step 1, then the GLP-1 Yes/No with inline follow-up. Answers: buddy select as step 1; GLP-1 Yes/No with follow-up.
- `DiaryScreen.tsx`, `AppShell.tsx`, `PreferencesScreen.tsx`: buddy avatar (46) top-left on Today with the date and "Good morning"; third tab shows the buddy name; More › Buddy switches it. Answers: buddy top-left on Today.
- `ConnectedAgentsScreen.tsx`, `agentGrants.ts`: Connect an agent (13). Also fixes the grant parser, which dropped every row because the server sends snake_case. Answers: Connect an agent.
- `native/ios/.../AppIcon.appiconset/*`: capsule icon, light/dark/tinted 1024. Build number 147. Answers: pill app icon.
- `SearchScreen.tsx`, `DesktopAddFood.tsx`, `FirstMealAddFood.tsx`, `BarcodeScan.tsx`, `AiConsentSheet.tsx`: AI photo recognition hidden or removed (see below). Answers: AI scan removed.

## AI scan: what was hidden
Removed from the UI: "Snap a food photo" in Search; the desktop "Photo" mode; "Snap your meal" in onboarding; "Take photo of nutrition label" in the barcode not-found page; the photo / label wording in the AI consent sheet. Not deleted (other code and tests still import them): `FoodPhotoEstimator`, `PhotoMealReview`, `geminiVision`, `labelOcr`, `nativeFoodVision`, `MikeFoodVisionPlugin`, `MikeBarcodePlugin` (barcode is kept). Barcode scan and the MCP pairing QR are untouched.

## Contrast (4.5:1)
Dark, all pass: blue #4DA3FF 7.4, gold #F2B13B 10.3, green #2BC48F 8.7, grey #A8A8A8 8.2, red #FF6B5E 7.0 (on #0D0D0D). Figma's own #1E7FE8 is 4.36:1 on a #1A1A1A pill, which is why the dark blue is lighter. Light, Figma values under 4.5: gold 2.31, green 2.89, blue 3.70, red 3.65 (on #F6F6F6); darkened as in difference 4.

## Known gaps
- Motion is tuned by CSS springs, not yet checked by eye on a device.
- Dynamic Type: no native text-size bridge in this layer; large-text QA uses 1.35x page zoom as a stand-in.
- Today (04): only the header avatar and tab name are built (the micros card, buddy bubble, meal cards and "via Dots" tag in frame 04 are not).
- The Figma "Per 0.5 g" caption is shown as the real basis ("Per 50 g").
- The phone amount field commits on change, not on blur.
