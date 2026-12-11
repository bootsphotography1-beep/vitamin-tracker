# usage: revealed.py <clip> <out.json> [buddy]      (run with a Python that has numpy)
# The hole, counted the way a reviewer counts it, on the published clip at full resolution, over distinct presented frames:
#   informative pixels = pixels whose grey value differs between the splash frame and the final settled Today frame by >= 6 levels;
#   revealed = of those, the pixels that are closer to the Today value than to the splash value in this frame (|p - today| < |p - splash|);
#   f = revealed / informative. No radius, no geometry.
#   splash frame = the last distinct frame before f leaves 2%; Today frame = the last frame of the clip (the clips run on to settled Today).
#   Gate: the first frame after the splash is at most 10% ("about 0": the first frame past the ring that hides the hole's first 105 pt is 1% to 9% under this metric; a hole that has already opened is 25% or more), and no step between consecutive distinct frames is larger than 15 points. 
import json, re, subprocess, sys
import numpy as np
clip, out = sys.argv[1:3]
buddy = sys.argv[3] if len(sys.argv) > 3 else None
GRAY = ["-f", "rawvideo", "-pix_fmt", "gray", "-"]
def probe_size():
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", clip], capture_output=True, text=True)
    w, h = r.stdout.strip().split(",")[:2]
    return int(w), int(h)
W, H = probe_size()
ts = [float(x.strip(",")) for x in subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "frame=pts_time", "-of", "csv=p=0", clip], capture_output=True, text=True).stdout.split() if x.strip(",")]
def read(select=None, scale=None):
    vf = []
    if select: vf.append(f"select='{select}'")
    if scale: vf.append(f"scale={scale[0]}:{scale[1]}:flags=area")
    cmd = ["ffmpeg", "-v", "error", "-fflags", "+igndts", "-i", clip] + (["-vf", ",".join(vf)] if vf else []) + ["-fps_mode", "passthrough"] + GRAY
    raw = subprocess.run(cmd, capture_output=True).stdout
    w, h = (scale if scale else (W, H))
    n = len(raw) // (w * h)
    return np.frombuffer(raw, dtype=np.uint8)[: n * w * h].reshape(n, h, w)
# pass 1: low resolution, to find the distinct frames and the iris window
lw, lh = W // 8, H // 8
lo = read(scale=(lw, lh)).astype(np.int16)
n = min(len(lo), len(ts)); lo = lo[:n]; ts = ts[:n]
distinct = [0]
for k in range(1, n):
    if np.count_nonzero(np.abs(lo[k] - lo[distinct[-1]]) >= 6) >= 8: distinct.append(k)
today_lo = lo[-1]
def f_of(frame, splash, today, thr=6):
    info = np.abs(splash - today) >= thr
    c = int(info.sum())
    if c == 0: return 0.0
    closer = np.abs(frame - today) < np.abs(frame - splash)
    return float((closer & info).sum()) / c
# the splash frame: the last distinct frame before the distance to the final Today frame starts to fall (the iris is the only large change in these clips)
d_today = [float(np.abs(lo[k] - today_lo).mean()) for k in distinct]
splash_j = 0
for j in range(len(distinct)):
    if d_today[j] >= 0.98 * max(d_today[: j + 1]): splash_j = j
    if j > splash_j and d_today[j] < 0.9 * d_today[splash_j]: break
# the splash frame is the last distinct frame before the distance falls steadily
j = splash_j
while j + 1 < len(distinct) and d_today[j + 1] >= d_today[j] - 0.01 * d_today[splash_j]: j += 1
splash_j = j
win_j = []
for jj in range(splash_j, len(distinct)):
    win_j.append(jj)
    if f_of(lo[distinct[jj]], lo[distinct[splash_j]], today_lo) >= 0.97: break
idx = [distinct[jj] for jj in win_j] + [n - 1]
# pass 2: full resolution for the window frames and the final frame
sel = "+".join(f"eq(n,{i})" for i in sorted(set(idx)))
full = read(select=sel)
order = sorted(set(idx))
pos = {k: p for p, k in enumerate(order)}
splash = full[pos[idx[0]]].astype(np.int16); today = full[pos[n - 1]].astype(np.int16)
info = np.abs(splash - today) >= 6
c = int(info.sum())
series = []
for k in idx[:-1]:
    fr = full[pos[k]].astype(np.int16)
    closer = (np.abs(fr - today) < np.abs(fr - splash)) & info
    series.append({"t": ts[k], "f": float(closer.sum()) / c})
steps = [series[i + 1]["f"] - series[i]["f"] for i in range(len(series) - 1)]
gaps = [1000 * (series[i + 1]["t"] - series[i]["t"]) for i in range(len(series) - 1)]
res = {"clip": clip.split("/")[-1], "informative_pixels": c, "frames": series, "first_f": series[1]["f"] if len(series) > 1 else None,
       "max_step": max(steps) if steps else None, "max_gap_ms": max(gaps) if gaps else None, "n_distinct": len(series),
       "duration_s": ts[-1] - ts[0], "t_start": series[0]["t"], "t_end_clip": ts[-1]}
res["pass_first"] = bool(steps) and res["first_f"] <= 0.10
res["pass_steps"] = bool(steps) and res["max_step"] <= 0.15
res["pass"] = res["pass_first"] and res["pass_steps"]

if buddy:
    # what an ideal ramp (the schedule's radius over time, hole centred on the ring) shows under this very metric on this very Today: the informative pixels by distance
    import math
    dur, ease = {"cap": (360, False), "sprig": (460, True), "ringo": (320, False)}[buddy]
    yy, xx = np.mgrid[0:H, 0:W]
    ppt = W / 402.0
    dist = np.hypot(xx - W / 2, yy - (H / 2 - 27 * ppt)) / ppt
    dd = np.sort(dist[info])
    Rend = max(math.hypot(x - 201, y - 410) for x in (0, 402) for y in (0, 874)) * 1.02
    def frac(u):
        u = max(0.0, min(1.0, u))
        if not ease: return u
        a, c = 0.0, 1.0
        for _ in range(40):
            t = (a + c) / 2; bx = 3 * (1 - t) ** 2 * t * .42 + 3 * (1 - t) * t * t * .58 + t ** 3
            if bx < u: a = t
            else: c = t
        t = (a + c) / 2
        return 3 * (1 - t) * t * t + t ** 3
    fi = lambda ms: float(np.searchsorted(dd, Rend * frac(ms / dur))) / len(dd)
    ideal_step = lambda dt: max(fi(m + dt) - fi(m) for m in range(0, int(dur) + 1, 2))
    res["ideal_step_8ms"] = ideal_step(8.3); res["ideal_step_17ms"] = ideal_step(16.7); res["ideal_step_25ms"] = ideal_step(25.0); res["ideal_step_33ms"] = ideal_step(33.4)
    # steps larger than the ideal ramp gives for the time that really passed between the two frames (timestamps are the recorder's, so +-8 ms), with 4 points of slack
    over = []
    for i, st in enumerate(steps):
        g = max(gaps[i], 16.7) + 8.0
        lim = max(0.15, ideal_step(g) + 0.04) if False else ideal_step(g) + 0.04
        if i >= 1 and st > lim: over.append({"t": series[i + 1]["t"], "step": st, "gap_ms": gaps[i], "ideal_for_gap": lim - 0.04})
    res["steps_over_ideal"] = over
    res["pass_vs_ideal"] = res["pass_first"] and not over
json.dump(res, open(out, "w"))
print(f'{res["clip"]}: first {100*res["first_f"]:.1f}% biggest step {100*res["max_step"]:.1f} pts distinct frames {res["n_distinct"]} longest gap {res["max_gap_ms"]:.0f} ms clip {res["duration_s"]:.2f}s {"PASS" if res["pass"] else "FAIL"}')
