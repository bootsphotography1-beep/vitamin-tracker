# usage: correlate.py <name> <scratch raw dir> [steps>=pts] -> for every large step of the hole in a take, the main thread's own record of the same moment.
# Inputs: raw/<name>.rv.json (revealed.py on the published-format clip), raw/<name>.framelog.json (QA hook: animation frames, timer blocks, phases),
#         raw/<name>.raw.json (clipfrac: t0), the recording (phase beacon).
# The JS clock (ms since the splash mounted) is tied to the recording's clock with the phase beacon: the median of (video time - JS time) over the phases it shows.
import json, subprocess, sys, statistics, os
name, raw = sys.argv[1], sys.argv[2]
thr = float(sys.argv[3]) if len(sys.argv) > 3 else 12.0
rv = json.load(open(f"{raw}/{name}.rv.json")); fl = json.load(open(f"{raw}/{name}.framelog.json"))
T0 = json.load(open(f"{raw}/{name}.raw.json"))["t0"]; S0 = max(0, T0 - 1.0)
beacon = json.loads(subprocess.run([sys.executable, "-I", os.path.join(os.path.dirname(os.path.abspath(__file__)), "beacon.py"), f"{raw}/{name}.mp4"], capture_output=True, text=True).stdout or "{}")
ev = fl["events"]
phases = {e[2]: e[1] for e in ev if e[0] == "phase"}
offs = [1000 * beacon[p] - phases[p] for p in ("squash", "iris", "flight", "land") if p in beacon and p in phases]
off = statistics.median(offs) if offs else None
print(f"{name}: beacon offsets {[round(o) for o in offs]} -> {round(off) if off is not None else None}")
series = rv["frames"]
steps = [(series[i + 1]["f"] - series[i]["f"], i) for i in range(len(series) - 1)]
for st, i in sorted(steps, reverse=True)[:2]:
    if st * 100 < thr: continue
    t_vid = series[i + 1]["t"] + S0          # recording time of the frame after the step
    t_prev = series[i]["t"] + S0
    js = 1000 * t_vid - off if off is not None else None
    jp = 1000 * t_prev - off if off is not None else None
    print(f"  step {st*100:.1f} pts at video {t_prev:.3f} -> {t_vid:.3f} (gap {1000*(t_vid-t_prev):.0f} ms); in JS time {jp:.0f} -> {js:.0f}")
    lo, hi = jp - 150, js + 30
    for e in ev:
        if e[0] == "f" and lo <= e[1] <= hi and (e[2] > 24 or e[3] >= 0):
            print(f"    frame @{e[1]:.0f} gap {e[2]:.0f} hole anim {e[3]} ms")
        elif e[0] == "block" and lo - 100 <= e[1] <= hi:
            print(f"    BLOCK @{e[1]:.0f} for {e[2]:.0f} ms")
        elif e[0] == "phase" and lo - 50 <= e[1] <= hi:
            print(f"    phase {e[2]} @{e[1]:.0f}")
big = [e for e in ev if e[0] == "block"]
print("  blocks during the splash:", [(round(b[1]), round(b[2])) for b in big][:12])
