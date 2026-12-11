"""Frame-by-frame stutter scan of a finished film.

For every frame pair it measures the mean absolute luma difference (270 x 480 grey, so grain and encoding noise stay small),
the whole frame and the middle band where the phones and faces live. It flags:
  hold-in-motion  a frame identical to the one before while the frames around it move (a dropped or repeated frame)
  jump            a pair whose change is more than 3x the local median and above 2.5/255, not explained by a planned cut
  dead            a run of identical frames of 0.6 s or more (VIDEOCREATOR 6.3: dead frames read as stutters)
usage: stutter.py film.mp4 [cut_times_comma_separated] [--strips outdir]
"""
import subprocess, sys, os, numpy as np

path = sys.argv[1]
cuts = [float(t) for t in sys.argv[2].split(",")] if len(sys.argv) > 2 and sys.argv[2] and not sys.argv[2].startswith("--") else []
strips = sys.argv[sys.argv.index("--strips") + 1] if "--strips" in sys.argv else None
W, H, FPS = 270, 480, 30
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True).stdout
fr = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.int16)
n = len(fr)
d = np.abs(np.diff(fr, axis=0)).mean(axis=(1, 2))
mid = np.abs(np.diff(fr[:, H // 5: 4 * H // 5], axis=0)).mean(axis=(1, 2))
flags = []
near_cut = lambda t: any(abs(t - c) <= 2.5 / FPS for c in cuts)
for i in range(len(d)):
    t = (i + 1) / FPS
    lo, hi = max(0, i - 3), min(len(d), i + 4)
    local = np.median(np.r_[d[lo:i], d[i + 1:hi]]) if hi - lo > 1 else 0
    if d[i] < 0.03 and i > 0 and i < len(d) - 1 and d[i - 1] > 0.6 and d[i + 1] > 0.6:
        flags.append((t, "hold-in-motion", d[i - 1], d[i], d[i + 1]))
    if d[i] > 2.5 and d[i] > 3 * max(local, 0.3) and not near_cut(t):
        flags.append((t, "jump", local, d[i], mid[i]))
run = 0
for i in range(len(d)):
    run = run + 1 if d[i] < 0.03 else 0
    if run == int(0.6 * FPS):
        flags.append(((i + 2 - run) / FPS, "dead", run / FPS, 0, 0))
print(f"{os.path.basename(path)}: {n} frames, mean change {d.mean():.2f}/255, max {d.max():.2f} at {(np.argmax(d) + 1) / FPS:.2f}s")
for f in flags:
    print(f"  {f[0]:6.2f}s  {f[1]:15s} {f[2]:.2f} {f[3]:.2f} {f[4]:.2f}")
print(f"  {len(flags)} flag(s)")
if strips and flags:
    os.makedirs(strips, exist_ok=True)
    for t, kind, *_ in flags:
        k = int(round(t * FPS))
        sel = "+".join(f"eq(n\\,{j})" for j in range(max(0, k - 3), min(n, k + 3)))
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", path, "-vf", f"select='{sel}',scale=270:-1,tile=6x1", "-frames:v", "1",
                        os.path.join(strips, f"{os.path.basename(path)}-{t:05.2f}-{kind}.jpg")])
