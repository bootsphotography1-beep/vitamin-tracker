"""Find a buddy face (warm orange or alpha disc) in an image: bounding box and centre, in pixels.
usage: facebox.py <image> [x0 y0 x1 y1 search region] [--alpha]"""
import subprocess, sys, json, numpy as np
path = sys.argv[1]
alpha = "--alpha" in sys.argv
args = [a for a in sys.argv[2:] if a != "--alpha"]
w, h = map(int, subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", path], capture_output=True, text=True).stdout.strip().split(","))
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], capture_output=True).stdout
im = np.frombuffer(raw, np.uint8).reshape(h, w, 4).astype(int)
x0, y0, x1, y1 = (map(int, args) if len(args) == 4 else (0, 0, w, h))
sub = im[y0:y1, x0:x1]
if alpha:
    m = sub[..., 3] > 128
else:
    r, g, b = sub[..., 0], sub[..., 1], sub[..., 2]
    m = (r > 220) & (g > 100) & (g < 200) & (b < 110)
ys, xs = np.nonzero(m)
bb = [int(xs.min()) + x0, int(ys.min()) + y0, int(xs.max()) + x0, int(ys.max()) + y0]
print(json.dumps({"size": [w, h], "bbox": bb, "center": [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2], "diam": [bb[2] - bb[0] + 1, bb[3] - bb[1] + 1], "bg": im[y0 + 2, x0 + 2, :3].tolist()}))
