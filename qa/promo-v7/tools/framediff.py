"""Mean absolute luma difference between consecutive frames (0 = a repeated frame). usage: framediff.py clip start end [w]"""
import subprocess, sys, numpy as np
path, ss, to = sys.argv[1], sys.argv[2], sys.argv[3]
w = int(sys.argv[4]) if len(sys.argv) > 4 else 200
h = None
probe = subprocess.run(["ffprobe","-v","error","-select_streams","v","-show_entries","stream=width,height","-of","csv=p=0",path],capture_output=True,text=True).stdout.strip().split(",")
W, H = int(probe[0]), int(probe[1]); h = int(round(H * w / W / 2) * 2)
raw = subprocess.run(["ffmpeg","-v","error","-ss",ss,"-to",to,"-i",path,"-vf",f"scale={w}:{h}","-f","rawvideo","-pix_fmt","gray","-"],capture_output=True).stdout
fr = np.frombuffer(raw, np.uint8).reshape(-1, h, w).astype(np.int16)
d = np.abs(np.diff(fr, axis=0)).mean(axis=(1, 2))
print(" ".join(f"{x:.1f}" for x in d))
print("repeats:", int((d < 0.05).sum()), "of", len(d))
