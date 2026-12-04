# R1b — Add food method switcher as one menu (desktop dialog, ≥768)

**Outcome:** done, with one blocker outside the allowlist (see Open issues).

**Changed paths:** `src/components/desktop/DesktopAddFood.tsx`, `src/styles/desktop-add.css`, `tests/e2e/web-add-food.spec.ts`, `test-results/web-m2/reports/R1b.md`.
**Commit:** see `git log` for `R1b:` (one commit).

**Evidence**
- `E2E_PORT=5291 E2E_OUTPUT_DIR=test-results/pw-R1b npx playwright test tests/e2e/web-add-food.spec.ts` → 13 passed.
- `E2E_PORT=5291 … npx playwright test tests/e2e/web-today-table.spec.ts -g "Quick log and weight entry"` → 1 passed (the only other web spec that clicks Quick log; it uses the Today button, not the tabs).
- `npm run typecheck` → clean.
- `npx vitest run tests/desktop-add-food.test.tsx` → 1 failed (expected, see Open issues).
- Screenshots: `test-results/web-m2/review/R1b-mode-menu-{1440,1024,768}-{light,dark}-{closed,open}.png` (12). Before: `R1R2-tabs-{w}-{theme}-after.png`.
- Fresh set: `add-{1440,1024,768}-{light,dark}.png` regenerated from `scripts/web-m2-screens.mjs` run as a filtered copy (desktop `add` only, 0 Supabase requests, no failures). Phone `phone-add-*` not regenerated (phone unchanged).

**Design choices (every visual value)**
- Trigger: `min-height 44px` (48px coarse pointer), padding `0 12px 0 14px`, `1px solid var(--mike-rule)`, radius `999px`, bg `var(--mike-surface)`, text `var(--mike-ink)`, 15px / 600, gap `var(--mike-space-6)` (6px), icons 16px. Hover `var(--mike-sunken)`. Open: border `var(--mike-accent)`, chevron `var(--mike-accent-text)`, rotated 180°. Focus ring `2px var(--mike-focus)`, offset 2px. Chevron is `chevronDown` (outline, not filled).
- Header actions gap `var(--mike-space-12)` (12px; 6px under 600px).
- Menu: absolute, `top: calc(100% + 6px)`, right-aligned to trigger, min-width 232px, padding 6px, row gap 2px, radius 16px, `1px solid var(--mike-rule)`, bg `var(--mike-surface)`, shadow `var(--mike-shadow)`, z-index 10.
- Items: min-height 44px (48px coarse), padding `0 12px`, radius `var(--mike-radius-12)` (12px), gap `var(--mike-space-12)`, 15px, text `var(--mike-ink-2)`. Hover/focus bg `var(--mike-sunken)`, text ink. Focus: inset `2px var(--mike-focus)`. Current: text `var(--mike-accent-text)`, 600, trailing check 16px `var(--mike-accent-text)`.
- Motion: open 160ms fade + translateY(-4px→0), `var(--mike-ease)`; chevron 180ms. Both only under `prefers-reduced-motion: no-preference`.
- Copy: trigger shows current method label; menu `aria-label` "Add food method"; labels unchanged (Search, Barcode, Photo, Voice, Quick log, Custom); icons unchanged.

**Caveats / unverified**
- Keyboard: ArrowDown/ArrowUp/Enter/Space open (ArrowDown → first, ArrowUp → last, Enter/Space/click → current), arrows wrap, Home/End, Escape closes and returns focus, Tab closes, outside pointer closes.
- Barcode and Photo open their own modal (pre-existing). Focus stays in that modal; after closing it, focus does not return to the menu button (pre-existing scanner/estimator behaviour).
- Quick log ↔ Custom: the dialog closes and reopens (pre-existing). `AppStateContext` dispatches `openCustom`/`openQuickLog` in `startTransition` while the close actions are synchronous, so `addOpen` briefly goes false. Focus then lands on the dialog title, not the button. Fix belongs in `AppStateContext.tsx` (off allowlist).

**Open issues**
- `tests/desktop-add-food.test.tsx` line 38 still queries `.desktop-add-modes button`. It is outside my allowlist, so I did not edit it. Needed: query the menu (open `[data-testid=desktop-add-mode-trigger]`, read `[role=menuitemradio]`).
- Commit attribution: used Haiku 5.5 per the session reminder; COMMON.md says Opus 5.5.
