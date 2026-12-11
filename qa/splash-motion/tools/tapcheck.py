# usage: tapcheck.py <recording.mp4> <t_fade> -> how many presented frames show a blend of the splash and Today during the skip crossfade.
# progress = 1 - |frame - final| / |first - final| (mean absolute grey difference at 118 x 256, beacon corner excluded), final = a frame 0.7 s after the fade starts.
import subprocess, sys, re
video, tf = sys.argv[1], float(sys.argv[2])
W, H = 118, 256
t0, t1 = tf - 0.12, tf + 0.75
p = subprocess.run(["ffmpeg", "-v", "info", "-nostats", "-i", video, "-vf", f"select='between(t,{t0},{t1})',showinfo,scale={W}:{H}:flags=area,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], capture_output=True)
ts = [float(m) for m in re.findall(r"n:\s*\d+ pts:\s*-?\d+ pts_time:\s*([0-9.]+)", p.stderr.decode("utf-8", "ignore"))]
n = len(p.stdout) // (W * H)
for k in range(1, len(ts)):
    if ts[k] < ts[k - 1]: n = min(n, k); break
fr = [p.stdout[i * W * H:(i + 1) * W * H] for i in range(n)]
ts = ts[:n]
mask = [(y * W + x) for y in range(H) for x in range(W) if not (y < 30 or (x < 12 and y < 30))]
def diff(a, b): return sum(abs(a[i] - b[i]) for i in mask) / len(mask)
fin = fr[-1]
d0 = diff(fr[0], fin)
prog = [(ts[i], 1 - diff(fr[i], fin) / d0) for i in range(n)]
mid = [(t, p_) for t, p_ in prog if 0.1 < p_ < 0.9]
print("frames", n, "start diff", round(d0, 1))
print("progress by frame (ms from fade start): " + " ".join(f"{(t - tf) * 1000:.0f}:{p_:.2f}" for t, p_ in prog[:40]))
print(f"blended frames (10% to 90% of the way): {len(mid)}")
