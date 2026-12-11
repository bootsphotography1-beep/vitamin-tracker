# Promo v7: two vertical Mike promos

| File | What |
|---|---|
| `glp1-promo.mp4` | (A) GLP-1 mode: Mike as the nutrition companion on a GLP-1. 1080 × 1920, 30 fps, 17.0 s |
| `v7-ui-promo.mp4` | (B) The v7 look: splash, onboarding transitions, Today, the face-reaction buddy. 1080 × 1920, 30 fps, 17.0 s |
| `glp1-promo-4x5.mp4`, `v7-ui-promo-4x5.mp4` | 1080 × 1350 cuts: a centre crop (y 290–1640) of each master; the layout keeps every caption and the end card inside it |
| `v2/*-vo*.mp4` | The same four films with the ElevenLabs voiceover (see "Voiceover") |

H.264 CRF 14, yuv420p, AAC 256k 48 kHz, no metadata. No voiceover. The beats, captions, sound cues and claims check are in [STORYBOARD.md](STORYBOARD.md); the storyboard stills are in Figma (file `qiuJYDqhPFgJT9stRGG80N`, page **Promo v7**). Nothing was posted, no PR, no TestFlight.

## Tool split (VIDEOCREATOR §2: one tool per part)

| Part | Tool | Where |
|---|---|---|
| 3D buddy faces (Cap lift ×2, Cap/Sprig/Ringo pops) | **Blender 5.2, headless bpy**, EEVEE, RGBA, 180° motion blur | `blender/faces.py`, `blender/render_all.sh`, `blender/encode.sh` → `hf/*/assets/3d/*.webm` (VP9 with alpha) |
| Assembly: phones, clips, captions, wipes, end cards, motion blur | **HyperFrames 0.10.4** (GSAP timeline, `data-motion-blur="on"`, 180° shutter) | `hf/glp1/index.html`, `hf/v7ui/index.html`, shared `hf/shared/film.js` (house curves and the word reveal) |
| SFX timeline | **HyperFrames** `<audio>` cues, generated from one cue sheet per film | `tools/cues.py` writes the tags between the `SFX:BEGIN/END` markers |
| Music and SFX sourcing | **HyperFrames media-use** skill (`media-use resolve --type bgm/sfx`, HeyGen library) | `hf/*/.media/manifest.jsonl` (ids, prompts, track ids); music edit `tools/music.sh` |
| Loudness, mux, 4:5 crop | ffmpeg | `tools/finish.sh` |
| Remotion | **Not used.** HyperFrames' own page motion blur covers the house shutter, so Remotion was not clearly better | |

The 3D rule: every 3D face is cut from a real screen capture and built into a model, never redrawn. `capture/faces.mjs` and `capture/expr.mjs` take 6× Playwright WebKit captures of the real face renderer (`t3/mascot-motion` @ 440ea9f9, seeded day, fixed clock, network blocked). `faces.py` maps each capture onto the front of a puffy disc by planar projection; the rim and back take the colour sampled from the capture's edge. Each lift uses the expression the screen face shows on the lift frame (a smile on run 8's header, a grin on run 7's close-up), and the flat face is covered on that frame, so nothing pops or doubles.

## Inputs

| Input | Source | Used |
|---|---|---|
| Onboarding | `t3/onboarding-motion` @ 36df4b47, `qa/onboarding-motion/` clips 01, 03, 09 | GLP-1 question (nothing selected), Welcome ring to 28, buddy pick, Building your day (dark) |
| Splash | `t3/splash-motion` @ c0e82905 (run 6), `sprig-light.mov` | 0–1.0 s only: Sprig's iris, cut before the header buddy fades in. No Cap light iris |
| Today + face | `t3/mascot-motion` @ 440ea9f9, `run8/scroll-clean-60fps.mp4` | 0.3–2.3 s (top, fling down) and 5.45–7.75 s (top, score 63): both are free of the "QA label fixture" rows |
| Face close-up | same branch, `run7/face-reaction-closeup-60fps.mp4` | 7.9–11.4 s (open eyes, happy pulse, the gold-ring moment) |
| More › GLP-1 | Playwright WebKit, 3×, the v7 build @ 089a0613, no answer stored | `capture/glp1.mjs` → `capture/v7-glp1-settings-light@3x.png` |
| App icon | `native/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` | Notification banner |

No simulator was booted: the extra captures came from Playwright on the web builds.

Clip treatment (`tools/prep_clips.sh`): the onboarding clips are a steady 60 fps, so they go to 30 fps by averaging two adjacent frames (a 180° shutter). The run 7, run 8 and splash recordings repeat about one frame in three during fast motion (the recorder presents 40–60 distinct frames a second; `tools/framediff.py` measures it), which reads as judder at 30 fps. They are de-duplicated with each frame's own timestamp kept, then sampled sharp at 30 fps. Blending or motion-interpolating those flings produced doubled and stacked ghost copies, so recorded UI motion stays sharp.

## Re-render

```sh
cd qa/promo-v7
tools/prep_clips.sh                       # clips from the three QA folders (paths at the top of the script)
FRAMES=/abs/frames blender/render_all.sh  # 5 Blender sequences, 3-5 min each on this Mac under load
FRAMES=/abs/frames blender/encode.sh      # -> hf/*/assets/3d/*.webm
tools/music.sh                            # bar-aligned music edits -> hf/*/assets/audio/music.wav
python3 tools/cues.py                     # SFX tags into both index.html files
WORKERS=2 tools/finish.sh                 # render both films, loudness, mux, 4:5 crops (about 1 min a film at 2 workers)
```

Preview or snapshot a film: `cd hf/glp1 && npx hyperframes@0.10.4 preview` or `npx hyperframes@0.10.4 snapshot --at 3.6,9.6`. The Blender PNG frames are not committed (`blender/frames/` or any `FRAMES` path); the encoded WebMs are.

## Sound

- Music (HeyGen library via media-use; licence per the HeyGen terms, not independently checked):
  - A: track `090ac12a2c99462e86bbfe08a52dabb1`, "upbeat warm instrumental, acoustic light folk-pop, hand claps, guitar", 103.4 bpm, from 3.843 s. Every cut sits on its beat grid and its strong low onset at 17.76 s lands on the end card (13.93 s).
  - B: track `8f6fb10bf5cf4302849c7d4b4101a6a3`, "upbeat, glitchy modern pop electronic instrumental, playful and trendy, 125 BPM", from 4.08 s. Its 18.00 s section hit lands Cap on the end card (13.92 s).
- SFX (HeyGen library via media-use): whoosh, pop, click, chime, riser, thud, swish (ids in `.media/manifest.jsonl`). Each cue is placed so the sound's measured peak lands on its frame. The style follows the Paywall Receipt (§15.6): physical sounds, rising clicks on the ring counts, a riser ending on the hit, and nothing tonal under the link.
- Mix: music bed at 0.55, SFX at 0.22–0.62 (clicks boosted, they are quiet), then two-pass linear loudnorm to −15 LUFS, true peak −1.5 dBTP.

## Voiceover (v2, 2026-12-11)

`v2/` holds the voiced films: `glp1-promo-vo.mp4`, `v7-ui-promo-vo.mp4` (1080 × 1920) and `glp1-promo-vo-4x5.mp4`, `v7-ui-promo-vo-4x5.mp4` (1080 × 1350), all 17.0 s, 30 fps, AAC 256k. The v1 files above are untouched.

- **Inputs:** `v2/VO_SCRIPT.md` (ElevenLabs Liam, eleven_v4; the lines and their times) and `v2/audio/glp1-vo.mp3`, `v7-ui-vo.mp3` (full 17 s tracks), generated elsewhere. No key is used or stored here.
- **VO:** one `<audio id="vo">` track from t = 0 in each HyperFrames timeline (`hf/*/assets/audio/vo.wav`, built by `tools/vo.py`). Two lines are moved a few frames (A beat 2 −5 f, B beat 4 −3 f); see "As mixed" in `v2/VO_SCRIPT.md`.
- **Music:** a HyperFrames volume lane on the music track, from the measured speech: −10 dB under each phrase (0.12 s down, 0.30 s back up). Measured on HyperFrames music-only stems: the music sits **9.8 dB** (A) and **8.7 dB** (B) lower under the voice than in the gaps.
- **SFX:** same sounds, same timeline. Only cues that land on words are lowered (`tools/vo.py --solve` → `v2/audio/sfx_vo_gain.json`, applied by `tools/cues.py`). Each lowered cue sits at least 4 dB under the voice. A whoosh whose tail runs into a line keeps its peak and ramps down 60 ms before the first word (a per-cue volume lane). Cues in the gaps keep their v1 level. Clicks on words stay above the music under them. One v2-only timing change: the v7 drop whoosh is 4 frames later, because both ways of moving that line put a whip whoosh on a word. Ringo's landing pop and the link-pill swish sit under "Mike." in A and are held 4 dB under the word, so they read softly.
- **Loudness:** HyperFrames mix → light limiter at −2.5 dBFS (at most 1.5 dB on a few peaks) → two-pass linear loudnorm (−14 LUFS, true peak target −2.0) → AAC.

| File | Integrated | True peak |
|---|---|---|
| `v2/glp1-promo-vo.mp4` | −14.0 LUFS | −2.0 dBTP |
| `v2/glp1-promo-vo-4x5.mp4` | −14.0 LUFS | −2.0 dBTP |
| `v2/v7-ui-promo-vo.mp4` | −14.2 LUFS | −1.9 dBTP |
| `v2/v7-ui-promo-vo-4x5.mp4` | −14.2 LUFS | −1.9 dBTP |

- **Picture unchanged:** each v2 file carries the v1 video stream copied byte for byte (stream MD5s match). Sampled frames differ from v1 by exactly 0. A fresh HyperFrames render of the v2 timeline also matches v1 exactly for the first 12 s; after that it differs slightly (mean ≤ 0.21/255, in the GPU-rasterised settings image and the 3D layers), which is why the shipped picture is the v1 stream itself. See `qa/picture-check-v2.txt`.

Re-render:

```sh
cd qa/promo-v7
python3 tools/vo.py           # VO tracks, music duck lanes, VO tags (run first)
python3 tools/vo.py --solve   # SFX gains, tails, the one shift -> v2/audio/sfx_vo_gain.json -> tools/cues.py
WORKERS=2 tools/finish_vo.sh  # render each timeline, loudness, mux onto the v1 video streams -> v2/*.mp4
python3 tools/picture_check.py glp1-promo.mp4 v2/glp1-promo-vo.mp4   # picture proof
```

The `hf/` projects now carry the voiceover. To rebuild the v1 masters (no VO, −15 LUFS), check out commit `47845d31` and run `tools/finish.sh`.

Not verified for v2: a human listen of the mixes.

## Real vs illustrative

See [STORYBOARD.md](STORYBOARD.md#real-vs-illustrative). In short: every screen is a real simulator clip or Playwright capture with seeded demo data. The 3D faces are built from real captures. The notification banner, captions, phone edge, shadows, wipes and end cards are drawn. The banner's words are real strings from `src/lib/glp1Copy.ts`.

## QA (final masters, 2026-12-11)

| Gate | Method | glp1-promo | v7-ui-promo |
|---|---|---|---|
| Decode | `ffmpeg -v error -xerror -i <mp4> -f null -` (all four files) | clean | clean |
| Streams | `ffprobe` | 1080 × 1920, 510 frames, video and audio 17.000 s; 4:5 1080 × 1350, 510 frames | same |
| Loudness | `ebur128=peak=true` | −15.0 LUFS, LRA 0.6, true peak −1.3 dBTP | −15.2 LUFS, LRA 1.5, true peak −1.3 dBTP |
| Frame-by-frame stutter | `tools/stutter.py`: every frame pair at 270 × 480; repeated frame inside motion, unexplained one-frame jump, dead run ≥ 0.6 s | 0 flags | 0 flags (the largest change, 7.13 s, is the planned light wipe) |
| Identical frames | consecutive frames compared at 540 × 960 | 0 | 0 |
| G0 / G2 | `look.py --expect 17 --expect-audio` (drawtext shim) | PASS / PASS | PASS / PASS |
| Frozen stretches | `look.py` still | none ≥ 0.6 s | none ≥ 0.6 s |
| G3 end hold | `look.py` | FAIL as measured (2.23 s); see below | FAIL as measured (2.27 s); see below |
| End-card life | crop difference over the last 2.2 s vs an empty-corner floor | link pill mean 1.94/255, max 244; faces and wordmark max 110; floor 0–2 | link pill 1.95/255, max 244; faces 104; floor 0 |
| G5 | `motionmaxxing lint.mjs` on both `index.html` | PASS | PASS |
| HyperFrames | `npx hyperframes@0.10.4 check` | passed, 0 findings | passed (1 info: a phone painted off-canvas while it exits) |
| By eye | seam strips ±5 frames around every whip, lift, wipe and end card (`qa/seams/`); contact sheets `qa/look-*/sheet.jpg`, `qa/*-4x5-sheet.jpg` | nothing doubled; the lift swaps the flat face for the 3D face with no visible change | same |

**G3 is the documented look.py limit** (VIDEOCREATOR §9 and §12): it scores the whole frame at low resolution, and an end card on a white or black field with a slow push (1 → 1.08 on EASY, still moving on the last frame), the Blender sway and a bobbing link pill changes too few pixels to register. The crop measurement above shows every end-card frame changing. The end cards are 20 % and 22 % of the runtime. Motion was not padded just to pass the gate.

Fixes made during QA: a parked banner and phone peeking into the frame edge; the GLP-1 end card arriving over the settings phone and last caption (the phone and caption now clear first, Cap drops in from higher on the hit, and Sprig and Ringo land on the half beats); a still 2.3 s reminder hold (the face now floats and the banner drifts); end holds (a push in that runs past the last frame); the splash hold frame showing "ood evening" (the cut now ends on the clean greeting); videos without ids, which HyperFrames 0.10.4 renders frozen.

## Not verified

- A human listen of either mix; the music licence beyond the HeyGen library terms.
- Viewing on a real phone, and the platforms' re-encodes.
- The reminder line is from `src/lib/glp1Copy.ts`, which marks every string as a placeholder until Fin's edits.
- The screens come from QA builds of three feature branches (onboarding, splash, mascot) and the v7 build, not one merged TestFlight build. The mascot branch still uses the serif greeting on Today (it predates the Satoshi change).
