# Sound effect credits

Mike's onboarding sound kit. Sourced on 2026-12-01 through the `media-use` skill, then trimmed, faded, peak-normalised to −1 dBFS and encoded to 96 kbps mono MP3. The haptic timings in `src/lib/sfxKit.ts` come from an onset analysis of these finished files.

| File | Source | Catalogue id | Description |
| --- | --- | --- | --- |
| `tap.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `19bd1766de8cc714` | A very brief, soft, and muted percussive tap with no lingering resonance. |
| `select.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `cf8c57bb210753f6` | A very brief, sharp click. |
| `advance.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `00caa739b2b0a74c` | A very brief, airy whoosh sweeps past quickly. |
| `pop.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `d9b59db7ed5ee90a` | A short, airy whoosh quickly transitions into a soft, hollow pop. |
| `success.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `ef870618d9dc92a1` | A quick, bright, two-note electronic chime that ascends in pitch. |
| `night.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `f36cf186798d8d4c` | A low, resonant rumbling drone slowly swells in volume and then fades away. |
| `hello.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `631105f68f07b6c8` | A bright, synthesized chime plays a pleasant, bell-like chord that rings out and gradually fades. |
| `dawn.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `7a8855780e5aa978` | A bright, synthetic sequence of bell-like chimes rapidly ascends in pitch, leaving a shimmering, resonant tail. |
| `begin.mp3` | HeyGen sound catalog (owner-approved for this app, 2026-12-01) | `bfc1eb395fc8ef8d` | A quick, sweeping whoosh that ends with a deep, muffled bass thud. |
| `tick.mp3` | media-use bundled library — Pixabay Content License (commercial use, no attribution required) | `key-press` | Single key press. |
| `warning.mp3` | media-use bundled library — Pixabay Content License (commercial use, no attribution required) | `error` | Soft negative tone, low-passed at 3.5 kHz. |
| `rest-chime.mp3` | Original, synthesized for Mike on 2026-12-23 (one 0.8 s bell ding on G6, additive partials 1 / 2 / 2.76 / 5.4 with exponential decay, 4 ms attack, faded to zero, −3 dBFS peak; Python standard library, encoded with ffmpeg). No third-party audio; owned by the app. The iOS app bundles the same recording as `native/ios/App/App/Sounds/rest-chime.wav`. | — | Rest timer end: a clean single ding. |
| `rest-soft-chime.mp3`, `rest-double-tap.mp3`, `rest-crisp-ping.mp3`, `rest-warm-gong.mp3`, `rest-bright-marimba.mp3`, `rest-airy-ding.mp3`, `rest-digital-beep.mp3`, `rest-glass-tone.mp3`, `rest-deep-pulse.mp3` | Original, synthesized for Mike on 2026-12-23 by `scripts/rest-sounds.mjs`. No third-party audio; owned by the app. The iOS app bundles the same recordings as `native/ios/App/App/Sounds/rest-*.wav`. | — | The other nine rest timer sounds a person can pick in Train settings. |

The Train rest countdown reuses `tick.mp3` (Pixabay Content License, above) at a slightly higher rate for the 3-2-1 ticks.
