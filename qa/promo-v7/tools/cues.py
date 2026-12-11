"""SFX cue sheets for both films -> static <audio> tags between the SFX markers in each index.html.

Each cue is (sound, film time of its peak, volume). The tag's data-start is that time minus the sound's measured peak
offset, so the transient lands on the frame (onsets measured with numpy, 10 ms windows). Sounds come from the HeyGen
library through media-use (hf/<film>/.media/manifest.jsonl has the ids). Run: python3 tools/cues.py
"""
import json, os, re

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SND = {  # file, peak offset in s, duration in s, what it is
    "whoosh": ("sfx_001", 0.51, 1.58, "fast synthetic sweeping whoosh"),
    "pop": ("sfx_002", 0.55, 1.31, "airy whoosh into a soft hollow pop"),
    "click": ("sfx_003", 0.07, 0.24, "very brief sharp click"),
    "chime": ("sfx_004", 0.03, 0.72, "bright short notification chime"),
    "riser": ("sfx_005", 1.97, 1.97, "short stuttering riser that cuts off (placed so the cut-off is the hit)"),
    "thud": ("sfx_006", 0.28, 0.70, "airy whoosh into a muted thud"),
    "swish": ("sfx_007", 0.13, 0.46, "very quick high whoosh of air"),
}

b = 0.5805
T1, T2, T3, T4, T5, L = 4 * b, 9 * b, 13 * b, 19 * b, 24 * b, 12 * b
GLP1 = [
    ("swish", 0.13, 0.45),                      # phone rises
    ("pop", 1.12, 0.32),                        # Cap's art lands on the GLP-1 question (in the clip)
    ("whoosh", T1 - 0.02, 0.6),                 # whip to Welcome
    *[("click", 2.62 + 0.1 * i, 1.4 + 0.07 * i) for i in range(17)],   # the ring counts 0 -> 28
    ("pop", 4.22, 0.3),                         # 28
    ("whoosh", T2 - 0.02, 0.6),                 # whip to Today
    ("swish", L + 0.06, 0.5),                   # the face lifts
    ("pop", L + 0.1, 0.32),
    ("whoosh", L + 0.62, 0.32),                 # the turn
    ("chime", T3 + 0.42, 0.32),                 # the reminder lands
    ("click", T3 + 0.25 + 16 / 30, 2.2),        # the face reacts
    ("whoosh", T4 - 0.25, 0.55),                # reminders and face leave
    ("swish", T4 - 0.17, 0.42),                 # settings phone rises
    ("click", T4 + 1.0, 2.4), ("click", T4 + 1.0 + 7 / 30, 2.4),   # underline
    ("riser", T5, 0.42),                        # builds into the end card
    ("swish", T5 - 0.72, 0.35),                 # settings phone drops
    ("pop", T5 + b / 2, 0.28), ("pop", T5 + b, 0.28),             # Sprig, Ringo land on the half beats after the hit
    ("thud", T5, 0.62), ("pop", T5, 0.34),      # Cap lands on the track's section hit
    ("swish", T5 + 0.62, 0.22),                 # link pill
]

u = 0.4802
U = lambda k: 6.23 + u * k   # v7 film beat grid
U1, U2, U3, U4, U5, HIT = U(-8), U(-4), U(2), U(8), U(15), 13.92
LB = HIT - 40 / 30
V7 = [
    ("swish", 0.13, 0.4),                       # phone settles
    ("pop", 0.62, 0.28),                        # splash: the buddy swaps in
    ("swish", 1.2, 0.45),                       # the iris opens
    ("whoosh", U1 - 0.02, 0.6),                 # whip to buddy pick
    ("click", U1 - 0.2 + 1.33, 2.2),            # Continue tap (clip held 0.85 s, flight starts 0.53 s into the clip)
    ("pop", U1 - 0.2 + 1.65, 0.32),             # Cap lands on the next page
    ("whoosh", U2 - 0.02, 0.6),                 # whip into the dark
    ("click", U2 - 0.2 + 0.05, 2.0),            # Continue tap (in the clip)
    *[("click", U2 + 0.1 + 0.16 * i, 1.4 + 0.08 * i) for i in range(14)],  # the ring fills
    ("pop", U2 - 0.2 + 2.5, 0.3),               # 100 %
    ("whoosh", U3 - 0.02, 0.6),                 # back to light, Today
    ("swish", U3 - 0.2 + 0.85, 0.42),           # the fling down (held 0.6 s, fling 0.23 s into the clip)
    ("whoosh", U4 - 0.1, 0.5),                  # phone drops, close-up rises
    *[("click", t, 2.0) for t in (U4 + 0.55, U4 + 1.25, U4 + 1.75)],  # face reactions (expression swaps)
    ("chime", U4 + 1.82, 0.22),                 # the gold-ring moment
    ("swish", LB + 0.06, 0.5), ("pop", LB + 0.1, 0.3), ("whoosh", LB + 0.62, 0.32),   # the face lifts and turns
    ("riser", HIT, 0.4),
    ("thud", HIT, 0.62),                        # Cap lands on the section hit
    ("pop", HIT + 2 * u * 0.5, 0.28), ("pop", HIT + 2 * u, 0.28),   # Sprig, Ringo
    ("swish", HIT + 0.7, 0.22),                 # link pill
]

GAIN_FILE = os.path.join(HERE, "v2", "audio", "sfx_vo_gain.json")   # v2: per-cue dB under the voiceover (tools/vo.py)
VO_GAIN = json.load(open(GAIN_FILE)) if os.path.exists(GAIN_FILE) else {}

def tags(cues, film=None):
    out = []
    g = VO_GAIN.get(film, {})
    for i, (name, t, vol) in enumerate(cues):
        f, peak, dur, _ = SND[name]
        cid = f"sfx{i:02d}-{name}"
        vol = vol * 10 ** (g.get("gain_db", {}).get(cid, 0.0) / 20)
        tail = g.get("tails", {}).get(cid)
        t = t + g.get("shift_s", {}).get(cid, 0.0)   # v2: a cue moved off a spoken word (tools/vo.py SHIFT)
        start = max(0.0, t - peak)
        lane = ""
        if tail:   # v2: keep the peak, ramp the tail down 60 ms before the next spoken line (tools/vo.py)
            v1 = vol * 10 ** (tail["db"] / 20)
            pts = [{"t": 0, "v": round(vol, 4)}, {"t": round(max(0.01, tail["t"] - 0.08), 3), "v": round(vol, 4)},
                   {"t": round(tail["t"], 3), "v": round(v1, 4)}, {"t": round(dur, 3), "v": round(v1, 4)}]
            lane = " data-automation='" + json.dumps({"version": 1, "lanes": [{"target": "volume", "points": pts}]}, separators=(",", ":")) + "'"
            vol = 1.0
        out.append(f'      <audio id="sfx{i:02d}-{name}" src="assets/audio/sfx/{f}.mp3" data-start="{start:.3f}" '
                   f'data-duration="{dur:.2f}" data-track-index="{30 + i}" data-volume="{vol:.3f}"{lane}></audio>')
    return "\n".join(out)

for film, cues in (("glp1", GLP1), ("v7ui", V7)):
    p = os.path.join(HERE, "hf", film, "index.html")
    s = open(p).read()
    block = "      <!-- SFX:BEGIN (generated by tools/cues.py) -->\n" + tags(cues, film) + "\n      <!-- SFX:END -->"
    s2, n = re.subn(r"      <!-- SFX:BEGIN.*?<!-- SFX:END -->", block, s, flags=re.S)
    if n == 0:
        s2, n = re.subn(r'(<audio id="music"[^>]*></audio>)', lambda m: m.group(1) + "\n" + block, s, count=1)
        assert n == 1, "no music tag to anchor the SFX block in " + p
    open(p, "w").write(s2)
    print(film, len(cues), "cues")
