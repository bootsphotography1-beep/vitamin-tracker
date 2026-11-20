# Mike · Calm mascot and page refresh

[Editable Figma board](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=110-2717)

| State | Light | Dark |
| --- | --- | --- |
| First launch | `110:2718` | `110:3387` |
| Welcome | `110:2805` | `110:3474` |
| Meal saved | `110:2870` | `110:3539` |
| Diary at rest | `110:3015` | `110:3684` |
| Diary pulled | `110:3139` | `110:3809` |
| Refresh complete | `110:3263` | `110:3934` |

## Mascot

Use the owner's mint, lime and coral artwork directly on the canvas. Keep navy face details in both themes and use the existing secondary text color for the exposed arms and legs in dark mode. The iOS launch screen and the web view's initial background use the same adaptive canvas color as the web launch.

The mark reveals the full character from 80 to 190 ms. One whole-figure hop starts at 200 ms, reaches 12 px at 320 ms and lands at 500 ms. Welcome opens at 600 ms and shows the resting pose. A saved meal gets an 8 px whole-figure hop over 360 ms. Keep the character's proportions at every point. The header holds its resting pose during regular navigation and hops 6 px once after a successful refresh settles. Honor Reduce Motion for all automatic animation.

## Mobile pull

The header and active page move together during a downward pull that starts at the top. The glass dock and sticky actions stay anchored. Damp the pull to 40% of finger travel, cap it at 48 px and arm refresh at 28 px. Show **Pull to refresh** once there is 20 px of room and **Release to refresh** at the threshold. Show **Refreshing…** for any actual wait. Return the page over 220 ms with an ease-out. Announce completion through a polite status region. A short or canceled pull settles on release.

Refresh the local diary from readable persisted state while retaining the selected day and active tab. Keep normal scroll, horizontal chart and dock gestures, and text input. In-app save and undo affordances and Apple Health permissions remain controlled by their existing entry points.
