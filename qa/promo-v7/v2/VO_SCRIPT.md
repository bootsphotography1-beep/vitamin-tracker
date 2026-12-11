# Promo v7 v2: voiceover script

Voice: ElevenLabs **Liam** (premade, `TX3LPaxmHKxFdv7VOQHJ`), model `eleven_v4`, stability 0.5, similarity 0.8, style 0.25, seed 7. Warm, confident, young-adult American. Generated on the box; the API key is never stored in the repo.

Rules held: no dosing advice, no drug brand names, never the word "deficient", no medical claims, sentence case. "GLP-1" is spoken "G L P one" (TTS text only; on screen it stays GLP-1).

Audio drops in `qa/promo-v7/v2/audio/`: full 17 s tracks `glp1-vo.mp3` and `v7-ui-vo.mp3` (beats already placed at their start times, about -16 LUFS integrated), plus per-beat files in `audio/beats/` and `audio/timing.json`. Each beat's speech was tempo-fitted to its window.

Mix target: music ducked 8-10 dB under the voice, SFX kept, final about -14 LUFS integrated, true peak at most -1.5 dBTP.

## A · GLP-1 mode: "Make every bite count"

File: `audio/glp1-vo.mp3`. 30 words.

| Beat | VO starts (s) | Speech ends (s) | Picture beat ends (s) | Line |
|---|---|---|---|---|
| 1 | 0.20 | 2.17 | 2.45 | Smaller meals on a GLP-1? |
| 2 | 2.60 | 4.42 | 5.10 | Make every bite count. |
| 3 | 5.35 | 6.83 | 7.40 | See what your day covers. |
| 4 | 7.75 | 9.87 | 10.90 | Reminders, in your buddy's voice. |
| 5 | 11.15 | 13.04 | 13.80 | Your answer stays on your phone. |
| 6 | 14.20 | 16.63 | 16.90 | Mike. Make every bite count. |

Full read: Smaller meals on a GLP-1? Make every bite count. See what your day covers. Reminders, in your buddy's voice. Your answer stays on your phone. Mike. Make every bite count.

## B · The new v7 look: "Meet the new Mike"

File: `audio/v7-ui-vo.mp3`. 27 words.

| Beat | VO starts (s) | Speech ends (s) | Picture beat ends (s) | Line |
|---|---|---|---|---|
| 1 | 0.30 | 1.44 | 2.30 | Meet the new Mike. |
| 2 | 2.60 | 3.38 | 4.20 | Pick your buddy. |
| 3 | 4.55 | 6.59 | 7.10 | Every step flows smoothly. |
| 4 | 7.30 | 10.11 | 9.95 | Today, redesigned, and it moves. |
| 5 | 10.25 | 11.98 | 13.30 | A face that reacts to you. |
| 6 | 14.05 | 15.61 | 16.90 | Pick your buddy. Link below. |

Full read: Meet the new Mike. Pick your buddy. Every step flows smoothly. Today, redesigned, and it moves. A face that reacts to you. Pick your buddy. Link below.

## As mixed (2026-12-11)

The words are unchanged. Two lines were moved by a few frames against the picture (`tools/vo.py` NUDGE). Each moves its own segment of the full track, so its level is unchanged:

| Film | Beat | Move | Why | Speech now (s) |
|---|---|---|---|---|
| A | 2 · "Make every bite count." | 5 frames earlier (−0.167 s) | "count." ran into the "28" pop, which is locked to the ring reaching 28 at 4.22 s | 2.46–4.25 |
| B | 4 · "Today, redesigned, and it moves." | 3 frames earlier (−0.10 s) | it ran to 10.126 s, past the 10.072 s cut | 7.26–10.01 |

The per-beat files in `audio/beats/` are about 8 dB quieter than the same lines in the full tracks, so they were not used. All other lines sit at the start times above. Measured speech intervals are in `audio/speech.json`.
