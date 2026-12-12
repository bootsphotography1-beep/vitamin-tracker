# usage: holesize.py <probe-recording.mp4> <buddy> <light|dark> <out.json> [window_s]   (t = 0 is read from the beacon)
# Per presented frame hole size of the iris, measured from a recording made with the probe on
# (localStorage mike:qa:iris-probe = "1": an 8 pt ring pattern sits under the splash, so the hole edge is visible whatever Today shows).
#  - Frames are the recorder's presented frames (it presents a new frame only when pixels change), decoded at 295 x 640 grey.
#  - Hole radius = the distance from the iris centre to the farthest pixel that differs strongly from the canvas colour, outside the
#    splash's own ring/wordmark box and the status bar (so it is measurable from about 110 pt up).
#  - Checks inside the growth phase (hole between 25% and 90% of the end radius): monotone, and the longest stretch of presented frames with
#    no growth (less than 1.5% of the end radius, one ring period).
import json, subprocess, sys, math, re
video, buddy, theme, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
win = float(sys.argv[5]) if len(sys.argv) > 5 else 3.0
# The beacon square (next to the Dynamic Island) shows the splash phase as a colour, so the recording carries the JS clock.
PAL = {"hold": (255, 0, 0), "squash": (0, 255, 0), "iris": (0, 0, 255), "flight": (255, 0, 255), "land": (255, 255, 0), "fading": (0, 255, 255), "handoff": (255, 128, 0)}
phase_at = json.loads(subprocess.run([sys.executable, "-I", __file__.replace("holesize.py", "beacon.py"), video], capture_output=True, text=True).stdout or "{}")
if "hold" not in phase_at:
    sys.exit("beacon never seen (probe off?)")
t_origin = phase_at["hold"]
SB = {"cap": (340, 360, "linear"), "sprig": (500, 460, "ease"), "ringo": (330, 320, "linear")}[buddy]
IS, DUR, EASE = SB
W, H = 295, 640
t0, t1 = t_origin - 0.4, t_origin + win  # the window must span a late app: the iris can start seconds after the swap
cmd = ["ffmpeg", "-v", "info", "-nostats", "-i", video, "-vf", f"select='between(t,{t0},{t1})',showinfo,scale={W}:{H}:flags=area,format=gray",
       "-fps_mode", "passthrough", "-f", "rawvideo", "-"]
p = subprocess.run(cmd, capture_output=True)
raw = p.stdout
times = [float(m) for m in re.findall(r"n:\s*\d+ pts:\s*-?\d+ pts_time:\s*([0-9.]+)", p.stderr.decode("utf-8", "ignore"))]
n = len(raw) // (W * H)
for k in range(1, len(times)):
    if times[k] < times[k - 1]:  # the filter graph can emit the window twice: keep the first pass
        n = min(n, k); break
print('decoded', n, 'frames,', len(times), 'timestamps', file=sys.stderr)
times = times[:n]
PT = 402 / W
cx, cy = W / 2, H / 2 - 27 / PT
def in_zone(x, y):
    return y < 100 / PT or (abs(x - cx) <= 118 / PT and cy - 105 / PT <= y <= cy + 150 / PT)
idx = [(y * W + x, math.hypot(x - cx, y - cy) * PT) for y in range(H) for x in range(W) if not in_zone(x, y)]
canvas = 255 if theme == "light" else 0  # the splash canvas (v7 ground)
res = []
for k in range(n):
    fr = raw[k * W * H:(k + 1) * W * H]
    corners = [fr[y * W + x] for x in (10, W - 11) for y in (int(110 / PT), H - 11)]
    if max(corners) - min(corners) <= 6 and abs(corners[0] - canvas) > 8:
        continue  # uniformly gray corners: the native launch veil is still dissolving over the page, this is not the web layer's frame
    far = 0.0
    for i, d in idx:
        if d > far and abs(fr[i] - canvas) >= 100: far = d
    res.append({"t": times[k], "r_pt": far})
# the end radius: the farthest corner from the iris centre (what the animation ramps to)
Rend = max(math.hypot(x - 201, y - (437 - 27)) for x in (0, 402) for y in (0, 874)) * 1.02
cut = next((k for k, r in enumerate(res) if r["r_pt"] >= 0.95 * Rend), None)
if cut is not None:
    res = res[:cut + 1]  # after the hole has passed the screen the probe is gone / Today shows: not the iris any more
mono_viol = 0; prev = 0
for r in res:
    if r["r_pt"] < prev - 0.02 * Rend: mono_viol += 1
    prev = max(prev, r["r_pt"])
grow = [r for r in res if 0.25 * Rend <= r["r_pt"] <= 0.90 * Rend]
plateau = 0.0; run_start = None; last = None
for r in grow:
    if last is not None and abs(r["r_pt"] - last["r_pt"]) < 0.015 * Rend:
        if run_start is None: run_start = last["t"]
        plateau = max(plateau, (r["t"] - run_start) * 1000)
    else:
        run_start = None
    last = r
t25 = next((r["t"] for r in res if r["r_pt"] >= 0.25 * Rend), None)
t90 = next((r["t"] for r in res if r["r_pt"] >= 0.90 * Rend), None)
def frac(tms):  # the ideal ramp
    u = max(0.0, min(1.0, tms / DUR))
    if EASE == "linear": return u
    lo, hi = 0.0, 1.0
    for _ in range(50):
        m = (lo + hi) / 2; a, c = 0.0, 1.0
        for _ in range(40):
            tt = (a + c) / 2; bx = 3 * (1 - tt) ** 2 * tt * .42 + 3 * (1 - tt) * tt * tt * .58 + tt ** 3
            if bx < u: a = tt
            else: c = tt
        tt = (a + c) / 2; y = 3 * (1 - tt) * tt * tt + tt ** 3
        return y
# iris start from the 25% crossing: linear -> 25% of the duration earlier; ease: invert numerically by search
def ideal_t_for(fr_):
    lo, hi = 0.0, float(DUR)
    for _ in range(40):
        m = (lo + hi) / 2
        if frac(m) < fr_: lo = m
        else: hi = m
    return (lo + hi) / 2
iris_start = (t25 - ideal_t_for(0.25) / 1000) if t25 else None
gaps = [1000 * (b["t"] - a["t"]) for a, b in zip(grow, grow[1:])]
json.dump({"phase_at": phase_at, "clip": video.split("/")[-1], "buddy": buddy, "theme": theme, "t_origin": t_origin, "Rend": Rend, "iris_ms": DUR, "iris_start_storyboard_ms": IS, "ease": EASE,
           "iris_start": iris_start,
           "iris_start_after_origin_ms": 1000 * (iris_start - t_origin) if iris_start else None, "growth_frames": len(grow),
           "monotone_violations": mono_viol, "longest_plateau_ms": plateau, "longest_growth_gap_ms": max(gaps) if gaps else None,
           "t25": t25, "t90": t90, "frames": res}, open(out, "w"))
pa = {k: round(1000 * (v - t_origin)) for k, v in phase_at.items()}
print(f"beacon (ms after the hold frame): {pa}")
print(f"{buddy}-{theme}: Rend={Rend:.0f}pt growth_frames={len(grow)} monotone_violations={mono_viol} longest_plateau={plateau:.0f}ms longest_gap={max(gaps) if gaps else 0:.0f}ms "
      f"iris_start_after_beacon_hold={1000*(iris_start-t_origin) if iris_start else float('nan'):.0f}ms 25%->90% in {1000*(t90-t25) if (t25 and t90) else float('nan'):.0f}ms")
