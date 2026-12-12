# usage: clipfrac.py <clip.mov|raw.mp4> <buddy> <light|dark> <out.json>
# How much of the screen the iris has opened, per presented frame, measured on the published clip itself (no probe, no beacon).
#  - Frames are decoded at 118 x 256 grey. Content pixels = pixels outside the splash's own ring/wordmark box and the status bar that are Today content in the
#    last frames (they differ from the canvas colour by >= 3 levels there). In a frame, a content pixel is revealed when it differs from the canvas by >= 3 too.
#  - Hole radius of a frame = the distance from the iris centre to the farthest revealed content pixel (Today's cards, text and tab bar are spread over the whole
#    screen, so this follows the hole to within a few pt). Area = the part of that circle that is on the screen, as a fraction of the screen.
#  - The hole is hidden behind the splash's own ring, buddy and wordmark box below about 105 pt (about 9% of the screen), so the first measurable frame is
#    already a hole of 105 pt or more. The ideal values below are the same measurement applied to the schedule's ramp on this very Today.
#  - Presented frames = frames that differ from the previous one (a CFR clip repeats frames when the recorder presented none).
#  - Pass: the frame before the first measurable one is the splash, the first measurable frame is within what the ideal ramp gives at 30 Hz, and no step
#    between consecutive presented frames is larger than 15% of the screen.
import json, math, re, subprocess, sys
video, buddy, theme, out = sys.argv[1:5]
IS, DUR, EASE = {"cap": (340, 360, "linear"), "sprig": (500, 460, "ease"), "ringo": (330, 320, "linear")}[buddy]
W, H = 118, 256
p = subprocess.run(["ffmpeg", "-v", "info", "-nostats", "-fflags", "+igndts", "-i", video, "-vf", f"showinfo,scale={W}:{H}:flags=area,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], capture_output=True)
# timestamps from the container (ffprobe), in the same order as the decoded frames; showinfo can print a corrupted pts for some recorder files
pr = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "frame=pts_time", "-of", "csv=p=0", video], capture_output=True, text=True)
ts = [float(x.strip(",")) for x in pr.stdout.split() if x.strip(",")]
n = min(len(p.stdout) // (W * H), len(ts))
ts = ts[:n]
fr = [p.stdout[i * W * H:(i + 1) * W * H] for i in range(n)]
PT = 402 / W
cx, cy = W / 2, H / 2 - 27 / PT
def in_zone(x, y):
    return y < 75 / PT or y > H - 40 / PT or (abs(x - cx) <= 118 / PT and cy - 105 / PT <= y <= cy + 150 / PT)  # status bar, home indicator, the splash's own box
idx = [(y * W + x, math.hypot(x - cx, y - cy) * PT) for y in range(H) for x in range(W) if not in_zone(x, y)]
canvas = 255 if theme == "light" else 0
def veil(f):
    c = [f[y * W + x] for x in (6, W - 7) for y in (int(90 / PT), H - 7)]
    return max(c) - min(c) <= 6 and abs(c[0] - canvas) > 8
final_i = None
cont_cache = []
def revealed_count(f):
    return sum(1 for i, _ in idx if abs(f[i] - canvas) >= 3)
cnt = [None if veil(f) else revealed_count(f) for f in fr]
vals = sorted(c for c in cnt if c is not None)
ref = vals[int(0.95 * (len(vals) - 1))]
final = fr[max(k for k in range(n) if cnt[k] is not None and cnt[k] >= 0.97 * ref)]
M = [(i, d) for i, d in idx if abs(final[i] - canvas) >= 3]
Mdist = sorted(d for _, d in M)
def reach(f):
    # the sixth farthest revealed content pixel (a handful of stray pixels, e.g. a fading splash edge, do not count as the hole)
    ds = sorted((d for i, d in M if abs(f[i] - canvas) >= 3), reverse=True)
    return ds[5] if len(ds) > 5 else 0.0
SW, SH = 402, 874
_area_cache = {}
def area(r):
    if r <= 0: return 0.0
    key = round(r)
    if key in _area_cache: return _area_cache[key]
    r = key
    n_ = 120; c = 0
    for i in range(n_):
        for j in range(n_):
            x = (i + .5) * SW / n_; y = (j + .5) * SH / n_
            if (x - 201) ** 2 + (y - 410) ** 2 <= r * r: c += 1
    _area_cache[key] = c / (n_ * n_)
    return _area_cache[key]
def at_canvas(f):
    c = [f[y * W + x] for x in (6, W - 7) for y in (int(90 / PT), H - 7)]
    return max(abs(v - canvas) for v in c) <= 6
zone_idx = [y * W + x for y in range(H) for x in range(W) if in_zone(x, y) and y >= 75 / PT]
def splash_visible(f):  # the ring, M or buddy of the splash is on screen (not the launch frame or the home screen)
    return sum(1 for i in zone_idx if abs(f[i] - canvas) >= 60) >= 40
valid_from = next((k for k in range(n) if cnt[k] == 0 and at_canvas(fr[k]) and splash_visible(fr[k])), 0)  # the splash itself: not the home screen or the launch frame
def changed(a, b):  # a new picture, not a repeat of the same one re-encoded
    return sum(1 for i in range(0, W * H, 3) if abs(a[i] - b[i]) >= 6) >= 12
pres = []
last_k = None
for k in range(valid_from, n):
    if cnt[k] is None: continue
    if last_k is None or changed(fr[k], fr[last_k]):
        pres.append(k); last_k = k
rch = {k: reach(fr[k]) for k in pres}
Rend = max(math.hypot(x - 201, y - 410) for x in (0, 402) for y in (0, 874)) * 1.02
first_up = None
for j, k in enumerate(pres):
    if rch[k] > 0 and any(rch[q] >= 0.9 * Rmax for q in pres[j:j + 80]) if (Rmax := max(rch.values())) else False:
        first_up = j; break
if first_up is None:
    json.dump({"clip": video.split("/")[-1], "buddy": buddy, "theme": theme, "error": "no iris found"}, open(out, "w")); print("no iris found"); sys.exit()
j0 = max(0, first_up - 1)
j1 = next(j for j in range(first_up, len(pres)) if rch[pres[j]] >= 0.9 * Rmax)
win = pres[j0:j1 + 1]
t0 = ts[win[0]]
series = [{"t": ts[k], "r_pt": rch[k], "area": area(rch[k])} for k in win]
steps = [series[i + 1]["area"] - series[i]["area"] for i in range(len(series) - 1)]
gaps = [1000 * (series[i + 1]["t"] - series[i]["t"]) for i in range(len(series) - 1)]
import bisect
def reach_of(r):
    k = bisect.bisect_right(Mdist, r)
    return Mdist[k - 1] if k else 0.0
def frac(u):
    u = max(0, min(1, u))
    if EASE == "linear": return u
    a, c = 0.0, 1.0
    for _ in range(40):
        t = (a + c) / 2; bx = 3 * (1 - t) ** 2 * t * .42 + 3 * (1 - t) * t * t * .58 + t ** 3
        if bx < u: a = t
        else: c = t
    t = (a + c) / 2
    return 3 * (1 - t) * t * t + t ** 3
ideal_area = lambda ms: area(reach_of(Rend * frac(ms / DUR)))
def ideal(dt):
    pts = [(m, ideal_area(m)) for m in range(0, int(DUR) + int(dt) + 1, 3)]
    first = next((a for m, a in pts if a > 0), 0)
    step = max((ideal_area(m + dt) - ideal_area(m)) for m in range(0, int(DUR) + 1, 3) if ideal_area(m) > 0)
    return first, step
i60 = ideal(16.7); i30 = ideal(33.4)
t_cross = next((m for m in range(0, int(DUR) + 1) if ideal_area(m) > 0), 0)
med_gap = sorted(gaps)[len(gaps) // 2] if gaps else 17.0
first_bound = ideal_area(t_cross + max(med_gap, 17.0)) + 0.02   # the first presented frame after the hole leaves the hidden zone is up to one frame later
def ideal_step_for(gap_ms):
    return max((ideal_area(m + gap_ms) - ideal_area(m)) for m in range(0, int(DUR) + 1, 3) if ideal_area(m) > 0)
first_area = series[1]["area"] if len(series) > 1 else 1.0
adj_ok = True
for i, st in enumerate(steps[1:], start=1):
    if st > max(0.15, ideal_step_for(gaps[i]) + 0.03): adj_ok = False
res = {"clip": video.split("/")[-1], "buddy": buddy, "theme": theme, "t0": t0, "frames": series, "first_area": first_area, "first_r_pt": series[1]["r_pt"] if len(series) > 1 else 0,
       "max_step": max(steps) if steps else 1.0, "max_step_after_first": max(steps[1:] or [0]), "max_gap_ms": max(gaps) if gaps else None, "median_gap_ms": med_gap, "n_presented": len(series),
       "ideal_first_bound": first_bound, "ideal_max_step_60hz": i60[1], "ideal_max_step_30hz": i30[1],
       "pass_first": bool(steps) and series[0]["r_pt"] == 0 and first_area <= first_bound,
       "pass_steps": max(steps[1:] or [0]) <= 0.15, "pass_steps_adjusted": adj_ok}
res["ideal_curve"] = [[m, ideal_area(m)] for m in range(0, int(DUR) + 1, 5)]
res["pass"] = bool(res["pass_first"] and res["pass_steps"])
res["pass_adjusted"] = bool(res["pass_first"] and adj_ok)
json.dump(res, open(out, "w"))
print(f'{res["clip"]}: first_area={first_area:.2f} (r {res["first_r_pt"]:.0f}pt; ideal first <= {first_bound:.2f}) max_step_after_first={res["max_step_after_first"]:.2f} (ideal {i60[1]:.2f} at 60 Hz) '
      f'frames={res["n_presented"]} max_gap={res["max_gap_ms"]:.0f}ms {"PASS" if res["pass"] else "FAIL"}{"" if res["pass"] or not res["pass_adjusted"] else " (passes once steps are read against the recorder gap)"}')
