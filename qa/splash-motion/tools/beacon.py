# usage: beacon.py <recording.mp4> -> JSON {phase: first time seen (s)}. Reads the phase beacon (a coloured square in the top-left corner,
# QA flag mike:qa:splash-beacon or mike:qa:iris-probe), which carries the splash's JS clock into the recording.
import json, re, subprocess, sys
PAL = {"hold": (255, 0, 0), "squash": (0, 255, 0), "iris": (0, 0, 255), "flight": (255, 0, 255), "land": (255, 255, 0), "fading": (0, 255, 255), "handoff": (255, 128, 0)}
bp = subprocess.run(["ffmpeg", "-v", "info", "-nostats", "-i", sys.argv[1], "-vf", "showinfo,crop=24:24:24:198,scale=1:1:flags=area,format=rgb24", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], capture_output=True)
bt = [float(m) for m in re.findall(r"n:\s*\d+ pts:\s*-?\d+ pts_time:\s*([0-9.]+)", bp.stderr.decode("utf-8", "ignore"))]
at = {}
for k in range(min(len(bt), len(bp.stdout) // 3)):
    rgb = tuple(bp.stdout[3 * k:3 * k + 3])
    name = min(PAL, key=lambda n: sum((a - b) ** 2 for a, b in zip(PAL[n], rgb)))
    if sum((a - b) ** 2 for a, b in zip(PAL[name], rgb)) < 60 ** 2 and name not in at:
        at[name] = bt[k]
print(json.dumps(at))
