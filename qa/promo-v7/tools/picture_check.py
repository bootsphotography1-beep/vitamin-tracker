"""Proves the v2 picture is the v1 picture. usage: picture_check.py v1.mp4 v2.mp4 [fresh_render.mp4]
1. the video streams' MD5 (packets copied, so they must match exactly);
2. decoded frames at sample times, mean and max absolute difference per frame (0 = identical);
3. optionally the fresh HyperFrames render of the v2 timeline against v1 at the same times (re-encode noise only)."""
import subprocess, sys, numpy as np
T = [0.5, 2.2, 3.6, 6.97, 9.6, 12.6, 13.93, 15.6, 16.9]
def md5(p): return subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-map", "0:v", "-c", "copy", "-f", "md5", "-"], capture_output=True, text=True).stdout.strip()
def frame(p, t):
    w, h = map(int, subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", p], capture_output=True, text=True).stdout.strip().split(","))
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-vf", f"select='eq(n\\,{int(round(t * 30))})'", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3).astype(np.int16)
v1, v2 = sys.argv[1], sys.argv[2]
print(f"{v2}: video stream md5 {'== v1' if md5(v1) == md5(v2) else '!= v1 (DIFFERENT)'}")
for t in T:
    a, b = frame(v1, t), frame(v2, t)
    line = f"  f{int(round(t*30)):3d} ({t:5.2f}s) v2-v1 mean {np.abs(a-b).mean():.3f} max {np.abs(a-b).max()}"
    if len(sys.argv) > 3:
        c = frame(sys.argv[3], t); line += f" | fresh render-v1 mean {np.abs(a-c).mean():.3f} max {np.abs(a-c).max()}"
    print(line)
