# Home Screen widget redesign: three directions

Experiment only. No app code and no widget Swift code changed. Open `index.html` to compare.

Each `v*-*.html` page is self-contained (fonts, icon and art inline). PNGs beside it: `v*-widgets-dark.png`, `v*-widgets-light.png`, `v*-background.png`, `v*-states.png`.

The data is what the app's own `buildTodayWidgetSnapshot` produced for a demo diary (1,093 of 2,000 kcal, 67 / 138 / 34 g, micro score 41, 8 of 28 on target). The demo profile had no macro targets; the 130 / 220 / 70 g targets shown are illustrative. The "No macro targets" state shows the other case.

## Shared changes any direction needs in Swift

- `MikeTodayWidget.swift`: add `.systemLarge` to `supportedFamilies` (new size). `TodayWidgetView` picks layouts with `medium: Bool` and a 158 pt reference height; both need a large case (364 × 382).
- Add the look as a fourth `TodayWidgetStyle` case. People who already chose Ledger, Orbit or Bands keep theirs.
- No new snapshot fields. Everything shown is already in `TodayWidgetSnapshot`.
- Macro colours: `WidgetTheme` still has protein blue, carbs amber, fat coral. Today uses protein green, carbs blue, fat red. So blue means protein on the widget and carbs in the app. The mocks use the app's colours. This is worth fixing even if no direction is picked.
- Tinted and clear modes: put art in `.containerBackground` (the system removes it) or mark it `.widgetAccentedRenderingMode(.desaturated)` (iOS 18), and mark meters, ring and arc `.widgetAccentable()`.
- Widgets do not animate. A morning and evening scene needs one more timeline entry in `TodayWidgetProvider`.
- The mocks use Inter as a stand-in for SF Pro, so re-check line fits on a device.

## 1 · Diorama (`v1-diorama.html`)

**Pitch.** A tiny original world behind your numbers: an orchard by day, a harbour market in the evening.
The closest to the reference video: rich miniature above, clean controls below, night windows lit in dark mode.
It is the most delightful and the most to maintain.

**Swift.** Pre-render the miniatures to PNGs in `MikeWidgets/Assets.xcassets` (3 families × 2 scenes × 2 appearances = 12 files, at widget pixel size). Draw text, bars and score over them with a `LinearGradient` mask.

**Risks.** Detail gets small on the small widget. Widget memory and image-size limits. Art does not react to data. Any change to the scene means re-exporting every PNG.

## 2 · Atmosphere (`v2-atmosphere.html`)

**Pitch.** Only air: sky, ridgelines and a sun whose height is the micro score.
Large figures in the open, macros on solid ground. Calm, and the art carries data.
The cheapest to build.

**Swift.** A `Canvas` or a few `Shape`s plus `LinearGradient` sky in `.containerBackground`; the arc is a trimmed `Path`. No image assets.

**Risks.** Flattest of the three in tinted mode (the ridges nearly vanish). Ridge contrast in dark mode is low on purpose and should be checked on an OLED screen. The sun arc is a second way to draw progress beside the app's ring.

## 3 · Paper Light (`v3-paper-light.html`)

**Pitch.** Cut paper in shallow relief: an arched window, citrus and a bowl, with data set like a ledger.
Uses the dash meters Today already has, and data never sits on art.
The recommended one: most legible, and closest to Mike as it is now.

**Swift.** Export the still lifes as PNGs (3 families × 2 appearances = 6 files). `segmentMeter` already exists and only needs a colour parameter. The score is a `Text` placed on the sun disc.

**Risks.** Less "scene" than the video. The disc position is tied to each PNG, so score placement needs a per-family constant. The small widget is the densest of the three.

## Optional Today background

- Static SVG or PNG behind the header with a bottom mask. Two scenes per direction, crossfaded with a 900 ms S-curve blur (opacity only under Reduce Motion).
- It moves content down by about 118 pt: the account button and header slide so the scene has room. Off by default is the safe choice.
- `src/styles/v7/today-surface.css` says Today has "no gradients, no shadow, no sheen" (owner brief 2026-12-10). A background breaks that rule, so it should be an opt-in setting.
- The Today screen in these mocks is a close recreation, not the live app.
