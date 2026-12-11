"""Voiceover for the v2 films: VO tracks, music duck lanes and a masking check, all from the files in v2/audio/.

  python3 tools/vo.py            # VO tracks + the music duck lanes and VO tags in both index.html files, then the report
  python3 tools/vo.py --solve    # per-cue SFX gains, tails and shifts -> v2/audio/sfx_vo_gain.json -> tools/cues.py tags
  python3 tools/vo.py --report   # only the analysis
Run the plain pass first (it writes the music lanes), then --solve (it writes the SFX tags).

What it does, per film:
 1. VO track -> hf/<film>/assets/audio/vo.wav (48 kHz mono). The GLP-1 track is the delivered glp1-vo.mp3 unchanged.
    GLP-1 beat 2 ("Make every bite count.") starts 5 frames earlier so "count." ends before the "28" pop (4.22 s, picture-locked).
    The v7 track is v7-ui-vo.mp3 with beat 4 ("Today, redesigned, and it moves.") moved 3 frames (0.1 s) earlier:
    its speech ran to 10.126 s, past the 10.072 s cut; it now ends at about 10.03 s.
    A nudge moves that line's own segment of the full track (level unchanged); the per-beat clips in beats/ are about
    8 dB quieter than the full tracks, so they are not used.
 2. Speech intervals measured on that track (silencedetect -40 dB, 0.12 s) -> v2/audio/speech.json.
 3. Music duck: a HyperFrames volume lane on <audio id="music"> (data-volume 1, absolute levels in the lane):
    MUSIC v1 level 0.55 in the gaps, DUCK[film] dB under each phrase, 0.12 s down before a phrase and 0.30 s back up after it;
    phrases closer than 0.45 s share one duck. The v1 0.65 s tail fade is kept (16.35 -> 17.0 s).
 4. <audio id="vo"> from t = 0, between the VO:BEGIN/END markers.
 5. Masking check: every SFX tag (from tools/cues.py) is mixed offline with its data-volume; in each 40 ms window inside
    a phrase, the SFX level must stay at least MASK_MARGIN dB under the voice. Offending cues are listed.
"""
import json, os, re, subprocess, sys
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
V2 = os.path.join(HERE, "v2", "audio")
SR = 48000
DUCK = {"glp1": -10.0, "v7ui": -10.0}  # dB under each phrase (measured on HyperFrames music-only stems: -9.8 and about -8.7)
DUCK_DB = -9.0
MUSIC = 0.55            # the v1 music level (data-volume) in the gaps
VO_GAIN = 1.0
MASK_MARGIN = 6.0
FILMS = {"glp1": "glp1-vo.mp3", "v7ui": "v7-ui-vo.mp3"}
NUDGE = {"glp1": {2: -5 / 30}, "v7ui": {4: -3 / 30}}          # beat -> seconds (negative = earlier): v7 beat 4 ended past its cut and on the drop whoosh
TIMING = json.load(open(os.path.join(V2, "timing.json")))


def decode(path, start=0.0):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def write_wav(path, x):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-c:a", "pcm_s24le", path],
                   input=x.astype(np.float32).tobytes(), check=True)


def speech(x, floor_db=-40.0, min_sil=0.12):
    """Phrases where the 10 ms envelope is above floor_db, joined across gaps shorter than min_sil."""
    hop = SR // 100
    env = np.array([np.sqrt(np.mean(x[i:i + hop] ** 2) + 1e-12) for i in range(0, len(x) - hop, hop)])
    on = 20 * np.log10(env) > floor_db
    out, start = [], None
    for i, v in enumerate(on):
        t = i / 100
        if v and start is None: start = t
        if not v and start is not None:
            out.append([start, t]); start = None
    if start is not None: out.append([start, len(on) / 100])
    merged = []
    for a, b in out:
        if merged and a - merged[-1][1] < min_sil: merged[-1][1] = b
        else: merged.append([a, b])
    return [[round(a, 3), round(b, 3)] for a, b in merged if b - a > 0.05]


def build_vo(film):
    x = decode(os.path.join(V2, FILMS[film]))[: 17 * SR]   # the delivered track; NUDGE beats are moved below
    x = np.pad(x, (0, max(0, 17 * SR - len(x))))
    key = "glp1" if film == "glp1" else "v7ui"
    beats = {b["beat"]: b for b in TIMING[key]}
    for beat, dt in NUDGE[film].items():
        b = beats[beat]
        prev_end = beats[beat - 1]["speech_end"] if beat - 1 in beats else 0
        next_start = beats[beat + 1]["start"] if beat + 1 in beats else 17
        # Move the line's own segment of the full track (the per-beat clips are about 8 dB quieter than the
        # level-matched full track, so they are not used): cut from just after the previous line to just before the next.
        a, z = int((prev_end + 0.12) * SR), int((next_start - 0.02) * SR)
        seg = x[a:z].copy()
        x[a:z] = 0
        s = a + int(round(dt * SR))
        x[s:s + len(seg)] += seg
    out = os.path.join(HERE, "hf", film, "assets", "audio", "vo.wav")
    write_wav(out, x * VO_GAIN)
    return x * VO_GAIN, out


def duck_lane(phrases, duck_db=DUCK_DB):
    g = MUSIC * 10 ** (duck_db / 20)
    groups = []
    for a, b in phrases:
        if groups and a - groups[-1][1] < 0.45: groups[-1][1] = b
        else: groups.append([a, b])
    pts = [(0.0, MUSIC)]
    for a, b in groups:
        d0, d1, u0, u1 = max(0.0, a - 0.12), a, b, min(16.3, b + 0.30)
        if d0 <= pts[-1][0]: d0 = pts[-1][0] + 0.001
        pts += [(d0, MUSIC), (d1, g), (u0, g), (u1, MUSIC)]
    if pts[-1][1] != MUSIC and pts[-1][0] < 16.35: pts.append((16.35, pts[-1][1]))
    pts += [(16.35, pts[-1][1] if pts[-1][0] >= 16.35 else MUSIC), (17.0, 0.0)]
    clean = []
    for t, v in pts:
        if clean and t <= clean[-1][0]: t = clean[-1][0] + 0.001
        clean.append((round(t, 3), round(v, 4)))
    return groups, clean


def lane_gain(points, n):
    t = np.arange(n) / SR
    return np.interp(t, [p[0] for p in points], [p[1] for p in points])


def sfx_tags(html):
    tags = re.findall(r'<audio id="(sfx\d\d-[a-z]+)" src="([^"]+)" data-start="([\d.]+)" data-duration="([\d.]+)"[^>]*data-volume="([\d.]+)"', html)
    return [(i, src, float(s), float(d), float(v)) for i, src, s, d, v in tags]


def cue_lanes(html):
    """Volume lanes on SFX tags (absolute levels), as {id: [(t, v), ...]}."""
    out = {}
    for i, js in re.findall(r'<audio id="(sfx\d\d-[a-z]+)"[^>]*data-automation=\'([^\']+)\'', html):
        out[i] = [(p["t"], p["v"]) for p in json.loads(js)["lanes"][0]["points"]]
    return out


def cue_signal(proj, src, du, vol, lane=None):
    y = decode(os.path.join(proj, src))[: int(du * SR)]
    if lane:
        t = np.arange(len(y)) / SR
        return y * np.interp(t, [p[0] for p in lane], [p[1] for p in lane])
    return y * vol


def write_tags(film, lane):
    p = os.path.join(HERE, "hf", film, "index.html")
    s = open(p).read()
    lane_json = json.dumps({"version": 1, "lanes": [{"target": "volume", "points": [{"t": t, "v": v} for t, v in lane]}]}, separators=(",", ":"))
    s, n = re.subn(r'<audio id="music"[^>]*></audio>',
                   f'<audio id="music" src="assets/audio/music.wav" data-start="0" data-duration="17" data-track-index="20" data-volume="1" '
                   f"data-automation='{lane_json}'></audio>", s, count=1)
    assert n == 1, "music tag"
    vo = ('      <!-- VO:BEGIN (tools/vo.py: ElevenLabs Liam, v2/VO_SCRIPT.md) -->\n'
          '      <audio id="vo" src="assets/audio/vo.wav" data-start="0" data-duration="17" data-track-index="21" data-volume="1"></audio>\n'
          '      <!-- VO:END -->')
    if "<!-- VO:BEGIN" in s:
        s = re.sub(r"      <!-- VO:BEGIN.*?<!-- VO:END -->", vo, s, flags=re.S)
    else:
        s = re.sub(r'(<audio id="music"[^>]*></audio>)', lambda m: m.group(1) + "\n" + vo, s, count=1)
    open(p, "w").write(s)
    return s


def report_levels(film, vo, phrases, lane):
    music = music_stem(film, lane)
    db = lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)
    inside = np.concatenate([music[int(a * SR):int(b * SR)] for a, b in phrases])
    gaps = [(phrases[i][1] + 0.35, phrases[i + 1][0] - 0.15) for i in range(len(phrases) - 1)]
    outside = np.concatenate([music[int(a * SR):int(b * SR)] for a, b in gaps if b - a > 0.2])
    vo_in = np.concatenate([vo[int(a * SR):int(b * SR)] for a, b in phrases])
    lane_db = DUCK[film]
    print(f"{film}: duck lane {lane_db:.0f} dB; measured music under voice {db(inside) - db(outside):+.1f} dB vs the gaps;"
          f" voice over ducked music {db(vo_in) - db(inside):+.1f} dB")
    return db(inside) - db(outside)


def report(film, vo, html, phrases, lane):
    n = 17 * SR
    sfx = np.zeros(n, np.float32)
    proj = os.path.join(HERE, "hf", film)
    for i, src, st, du, vol in sfx_tags(html):
        y = decode(os.path.join(proj, src))[: int(du * SR)] * vol
        a = int(st * SR); sfx[a:a + len(y)] += y[: n - a]
    m = decode(os.path.join(proj, "assets", "audio", "music.wav"))[:n]
    music = np.pad(m, (0, n - len(m))) * lane_gain(lane, n)
    w = int(0.04 * SR)
    db = lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)
    flags = []
    for a, b in phrases:
        for k in range(int(a * SR), int(b * SR) - w, w):
            v, s_ = db(vo[k:k + w]), db(sfx[k:k + w])
            if v > -40 and s_ > v - MASK_MARGIN:
                t = k / SR
                cues = [i for i, src, st, du, vol in sfx_tags(html) if st <= t <= st + du]
                flags.append((round(t, 2), round(v, 1), round(s_, 1), cues))
    inside = np.concatenate([music[int(a * SR):int(b * SR)] for a, b in phrases])
    gaps = [(phrases[i][1] + 0.35, phrases[i + 1][0] - 0.15) for i in range(len(phrases) - 1)]
    outside = np.concatenate([music[int(a * SR):int(b * SR)] for a, b in gaps if b - a > 0.2])
    vo_in = np.concatenate([vo[int(a * SR):int(b * SR)] for a, b in phrases])
    print(f"{film}: {len(phrases)} phrases; music under voice {db(inside) - db(outside):+.1f} dB vs the gaps;"
          f" voice {db(vo_in):.1f} dBFS rms vs ducked music {db(inside):.1f} dBFS rms ({db(vo_in) - db(inside):+.1f} dB)")
    print(f"  masking windows (SFX within {MASK_MARGIN:.0f} dB of the voice): {len(flags)}")
    for f in flags[:20]: print("   ", f)
    return flags


BASE = {}   # film -> base SFX tags (v1 levels, no VO gain), read once before any gain is written


PEAK_MARGIN, BED_MARGIN = 4.0, 3.0
TAILS = {}   # film -> {cue id: {t: seconds into the cue where the ramp ends, db: tail gain}}
# v2 only: the v7 drop whoosh (U4 - 0.1 s) peaked on the end of "...and it moves" and would have lost ~18 dB; moving the
# line either way lands another whip whoosh on a word, so this one cue moves 4 frames later, still inside the phone's drop.
SHIFT = {"glp1": {}, "v7ui": {"sfx25-whoosh": 4 / 30}}   # dB: a cue's peak under the voice; all SFX together under the voice (300 ms windows)


def voice_level(vo, t, phrases, half=0.15):
    """The voice's level around t, over speech only: [t - half, t + half] intersected with the phrase that holds t."""
    for a, b in phrases:
        if a <= t <= b:
            lo, hi = max(a, t - half), min(b, t + half)
            if hi - lo < 0.04: lo, hi = max(a, hi - 0.04), min(b, lo + 0.04)
            return st_level(vo, (lo + hi) / 2, (hi - lo) / 2)
    return st_level(vo, t, half)


def st_level(x, t, half=0.15):
    a, b = max(0, int((t - half) * SR)), min(len(x), int((t + half) * SR))
    return 20 * np.log10(np.sqrt(np.mean(x[a:b] ** 2)) + 1e-9)


NOISY = ("whoosh", "swish", "riser", "pop", "thud", "chime")   # broadband or tonal: these can mask words; clicks cannot


def music_stem(film, lane):
    n = 17 * SR
    m = decode(os.path.join(HERE, "hf", film, "assets", "audio", "music.wav"))[:n]
    return np.pad(m, (0, n - len(m))) * lane_gain(lane, n)


def cue_peak(y, st):
    w = int(0.04 * SR)
    lv = [20 * np.log10(np.sqrt(np.mean(y[k:k + w] ** 2)) + 1e-9) for k in range(0, max(1, len(y) - w), w)]
    k = int(np.argmax(lv))
    return st + k * 0.04 + 0.02, lv[k]


def solve_gains(film, vo, phrases, lane, max_cut=-15.0):
    """Per cue, from its own peak (loudest 40 ms):
      in a gap                  -> v1 level;
      noise-like cue on a word  -> peak PEAK_MARGIN dB under the voice's 300 ms level;
      click on a word           -> the same ceiling, but never below the music under it + 2 dB (a click is a ~10 ms
                                   transient: audible over the music, not masking a word).
    Noise-like cues may go down 24 dB, clicks 15. Then the whooshes and the riser also keep all SFX BED_MARGIN dB under the
    voice in 300 ms windows inside phrases. Music levels are 300 ms averages (a 40 ms window catches drum hits)."""
    n = 17 * SR
    proj = os.path.join(HERE, "hf", film)
    cues = BASE[film]
    music = music_stem(film, lane)
    inside = lambda t: any(a <= t <= b for a, b in phrases)
    sig, gains = {}, {}
    for i, src, st, du, vol in cues:
        y = decode(os.path.join(proj, src))[: int(du * SR)] * vol
        sig[i] = (int(st * SR), y, st, du)
        tp, lp = cue_peak(y, st)
        if not inside(tp): continue
        ceiling = voice_level(vo, tp, phrases) - PEAK_MARGIN
        g = min(0.0, ceiling - lp)
        if not i.split("-")[1].startswith(NOISY):
            floor = st_level(music, tp) + 2.0
            g = max(g, min(0.0, floor - lp))
        cap = -24.0 if i.split("-")[1].startswith(NOISY) else max_cut
        if g < 0: gains[i] = float(max(cap, round(float(g), 1)))
    # Tails: a whoosh, swish or riser whose peak is in a gap but whose tail runs into the next phrase keeps its peak and
    # ramps down 60 ms before the first word, to BED_MARGIN dB under the voice (300 ms) at the onset.
    tails = {}
    for i, (a, y, st, du) in sig.items():
        if i.split("-")[1] not in ("whoosh", "swish", "riser"): continue
        g0 = gains.get(i, 0.0)
        for pa, pb in phrases:
            if st < pa < st + du - 0.05 and not (pa <= cue_peak(y, st)[0] <= pb):
                t = pa + 0.15
                k = int((t - st) * SR)
                lvl = 20 * np.log10(np.sqrt(np.mean((y[max(0, k - SR // 7):k + SR // 7] * 10 ** (g0 / 20)) ** 2)) + 1e-9)
                need = (st_level(vo, t) - BED_MARGIN) - lvl
                if need < 0:
                    tails[i] = {"t": round(pa - st - 0.06, 3), "db": float(round(max(-24.0, float(need)), 1))}
                break
    TAILS[film] = tails
    return {i: float(g) for i, g in gains.items() if g < 0}


def peak_report(film, vo, html, phrases, lane):
    """Every cue: where its peak lands, its gain under the voice, its peak vs the voice (on words) and vs the music."""
    proj = os.path.join(HERE, "hf", film)
    music = music_stem(film, lane)
    inside = lambda t: any(a <= t <= b for a, b in phrases)
    rows, bad_mask, bad_aud = [], [], []
    lanes = cue_lanes(html)
    for i, src, st, du, vol in sfx_tags(html):
        y = cue_signal(proj, src, du, vol, lanes.get(i))
        tp, lp = cue_peak(y, st)
        over_music = lp - st_level(music, tp)
        on = inside(tp)
        under_voice = voice_level(vo, tp, phrases) - lp if on else None
        rows.append((i, round(float(tp), 2), bool(on), round(float(under_voice), 1) if on else None, round(float(over_music), 1)))
        if on and i.split("-")[1].startswith(NOISY) and under_voice < PEAK_MARGIN - 0.2: bad_mask.append(rows[-1])
        if over_music < 0: bad_aud.append(rows[-1])
    print(f"  cues: {len(rows)}, peaks on words: {sum(r[2] for r in rows)}; noise-like cue peaks within {PEAK_MARGIN:.0f} dB of the voice: {len(bad_mask)} {bad_mask}")
    print(f"  cue peaks under the music: {len(bad_aud)} {bad_aud}")
    return rows


if __name__ == "__main__":
    if "--solve" in sys.argv:
        gain_file = os.path.join(V2, "sfx_vo_gain.json")
        if os.path.exists(gain_file): os.remove(gain_file)
        json.dump({f: {"shift_s": SHIFT[f]} for f in FILMS}, open(gain_file, "w"))
        subprocess.run([sys.executable, os.path.join(HERE, "tools", "cues.py")], check=True)   # v1 levels (+ the shifts) back in the HTML
        allg = {}
        for film in FILMS:
            BASE[film] = sfx_tags(open(os.path.join(HERE, "hf", film, "index.html")).read())
            vo = decode(os.path.join(HERE, "hf", film, "assets", "audio", "vo.wav"))[: 17 * SR]
            allg[film] = solve_gains(film, vo, speech(vo), duck_lane(speech(vo), DUCK[film])[1])
            print(film, "cues lowered:", {k: v for k, v in allg[film].items()}, "tails:", TAILS[film])
        json.dump({f: {"gain_db": allg[f], "tails": TAILS[f], "shift_s": SHIFT[f]} for f in allg}, open(gain_file, "w"), indent=1)
        subprocess.run([sys.executable, os.path.join(HERE, "tools", "cues.py")], check=True)
        sys.argv.append("--report")

    out = {}
    for film in FILMS:
        if "--report" in sys.argv:
            vo = decode(os.path.join(HERE, "hf", film, "assets", "audio", "vo.wav"))
        else:
            vo, path = build_vo(film)
        phrases = speech(vo)
        groups, lane = duck_lane(phrases, DUCK[film])
        html = open(os.path.join(HERE, "hf", film, "index.html")).read() if "--report" in sys.argv else write_tags(film, lane)
        out[film] = {"phrases": phrases, "duck_groups": groups, "duck_db": DUCK[film], "music_level": MUSIC, "nudge_s": NUDGE[film]}
        rows = peak_report(film, vo[: 17 * SR], html, phrases, lane)
        out[film]["cues"] = [dict(zip(("id", "peak_s", "on_words", "db_under_voice", "db_over_music"), r)) for r in rows]
        lv = report_levels(film, vo[: 17 * SR], phrases, lane)
    json.dump(out, open(os.path.join(V2, "speech.json"), "w"), indent=1)
