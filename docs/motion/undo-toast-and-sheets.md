# Undo toast and sheet transitions (v9.1)

Motion for two shared pieces. Code: `src/components/motion/`. Styles: `src/styles/motion-tokens.css`, `undo-toast.css`, `motion-sheet.css`.

Design: Figma `qiuJYDqhPFgJT9stRGG80N`. Logging flow I3 (`211:42` light, `211:176` dark), flow map `202:5`, B1 (`198:2`, `198:360`). Extra meals 07a (`195:1199`, `195:1346`) and 07b (`199:441`, `199:588`).

## Tokens

| Token | Value | Use |
|---|---|---|
| `--mike-motion-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Every enter and open; sheet close |
| `--mike-motion-ease-exit` | `cubic-bezier(0.5, 0, 0.75, 0)` | Toast exit |
| `--mike-motion-toast-enter` | 420 ms | Toast rise (12 px) and fade, as one unit |
| `--mike-motion-toast-exit` | 180 ms | Toast drop (8 px) and fade |
| `--mike-motion-toast-swap-gap` | 90 ms | Empty beat between an old and a new toast |
| `--mike-motion-toast-fade` | 200 ms | Reduced motion: toast fade |
| `--mike-motion-sheet-open` / `-close` | 480 / 320 ms | Sheet slide |
| `--mike-motion-scrim-open` / `-close` | 320 / 240 ms | Backdrop fade |
| `--mike-motion-sheet-fade` | 200 ms | Reduced motion: sheet fade |
| `--mike-motion-sheet-stagger` | 50 ms | Opt-in row stagger in a sheet |

The same numbers live in `motionTokens.ts` for the JS timers. A test keeps the two files equal. `app.css` now points `--mike-ease-sheet` at `--mike-motion-ease-out`, so the Add Food sheet rises on the same curve.

## Undo toast

There is one toast at a time. Deleting, removing or hiding happens at once with no prompt, and the toast is the way back. Logging food shows no toast.

```tsx
<UndoToastProvider>{app}</UndoToastProvider>

const { showUndoToast, dismissUndoToast } = useUndoToast();
const handle = showUndoToast({
  message: "Entry deleted",
  onUndo: () => restore(entry),
  onDismiss: (reason) => {},   // "timeout" | "undo" | "replaced" | "dismissed"
  variant: "compact",          // "compact" Today (I3), "wide" Meals manager (07a/07b)
});
handle.dismiss();
```

**Timing rules** (`undoToastController.ts`):
- The toast auto-dismisses after 5 s (`durationMs`).
- Hover (mouse only), press, keyboard focus and a hidden page each hold the timer. When the last hold lets go, the countdown resumes with the time that was left, never less than 1.5 s.
- Undo works until the toast starts leaving. It runs at most once. Every toast reports exactly one `onDismiss` reason.
- Showing a new toast replaces the current one. The old toast leaves with reason "replaced" (its Undo is gone), and the new one enters after 180 ms + 90 ms. The new toast still gets its full 5 s on screen.
- Rapid replacing keeps at most one toast leaving and one current.

**Motion:** transitions on `data-state` (`pre` → `open` → `closing`), so an exit that starts mid-entrance turns around in place. Only `transform` and `opacity` animate.

**Reduced motion:** fade only (200 ms). The replacement waits for the fade-out. The Undo window does not change. The CSS beats the global `* { transition: none !important }` rule in `app.css` by specificity.

**Accessibility:**
- The region is always mounted, with `role="status"` and `aria-live="polite"`.
- Undo is a real `<button>` with a 44 × 44 pt hit target. In the compact pill the button overhangs the 40 pt pill by 2 pt on each side.
- A leaving toast is `inert` and `aria-hidden`.
- The toast never takes focus.

**Look** (measured in WebKit at 393 × 852 against the PNGs):

| | Figma | Build |
|---|---|---|
| Compact pill | x 107, y 736, 179 × 40, r 20 | x 106.2, y 736, 180.6 × 40, r 20 |
| Wide pill | x 24, y 758, 345 × 44, r 22 | x 24, y 758, 345 × 44, r 22 |
| Compact fill (light / dark) | #111417 / #2A3333 | same |
| Wide fill (light / dark) | #111417 / #FFFFFF | same |
| Undo color, compact (light / dark) | #AFF36A / #AFF36A | same |
| Undo color, wide (light / dark) | #AFF36A / #1F9254 | same |

Text is 13 px (compact) and 14 px (wide); the Figma text widths fit these sizes. The compact pill sits 42 pt above the safe-area inset (76 pt from the bottom of the frame) and the wide pill 16 pt above it (50 pt). Change these with `--mike-undo-toast-bottom-compact` / `--mike-undo-toast-bottom-wide`, or with the provider's `bottomOffset`.

## Sheet

`MotionSheet` (with `useSheetPresence` for sheets that keep their own markup):

```tsx
<MotionSheet open={open} onClose={close} aria-labelledby={titleId} size="auto" stagger>
  ...
</MotionSheet>
```

- Phases: `unmounted → pre → open → closing → unmounted` (`sheetPresence.ts`). Re-opening mid-close goes straight back to `open` on the same element. Closing while still in `pre` unmounts at once.
- Open: the panel slides up from below the screen over 480 ms and the backdrop fades in over 320 ms. Close: 320 ms back down, and the backdrop fades out over 240 ms. Both use the settle curve.
- The sheet unmounts on the panel's own `transitionend`. A fallback fires 80 ms after the close length, in case the WebView never sends the event.
- On iOS WebView: only transform and opacity animate, with no animated blur or height change. The panel is its own layer with `contain: layout paint` and is sized from `--vv-visible`. It is portalled to `<body>`, so the shell scale behind sheets never breaks `position: fixed`.
- Reduced motion: fade only (200 ms).
- Accessibility: `role="dialog"` with `aria-modal`. Focus moves into the panel on open and back to the opener on close. Escape and a backdrop tap call `onClose`.
- Chrome per Figma B1: top radius 28, grabber 36 × 4 placed 8 pt below the top edge (#E4E7E9 / #2A3333), fill #FFFFFF / #101515, scrim black at 35% / 50%. All are CSS variables on `.mike-motion-sheet-root`.
- `stagger`: the first six children rise 10 px and fade in, 50 ms apart, starting 120 ms after the sheet starts to open. This follows the lesson "Open an entry sheet by tilting the source screen back into a blurred ghost, then stagger the new controls in 3 to 5 frames apart". The tilt-back of the screen behind is left to the app shell.

## Not changed

Existing sheets (`.mike-add-sheet`, `.mike-sheet`, the meal menu) keep their own markup. They only pick up the shared curve through `--mike-ease-sheet`. Moving them onto `MotionSheet` is feature-screen work.
