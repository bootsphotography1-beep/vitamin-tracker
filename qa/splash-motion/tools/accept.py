# usage: accept.py probe <hole.json> | visual <beacon.json> <recording.mp4> <buddy>
# Prints "PASS score" or "FAIL score" (lower score is better).
#  probe : the hole grows monotonically, no stretch without growth longer than 34 ms (two 60 Hz frames), no gap between presented growth frames
#          over 40 ms, at least 8 growth frames.
#  visual: the app was ready by the hold's end (the hold beacon was visible for at most the nominal hold plus 40 ms before the squash, i.e. the opening was not held
#          up waiting for Today), and the recorder presented a frame at least every 40 ms through the iris.
import json, subprocess, sys
mode = sys.argv[1]
if mode == "probe":
    d = json.load(open(sys.argv[2]))
    ok = d["monotone_violations"] == 0 and d["longest_plateau_ms"] <= 34 and (d["longest_growth_gap_ms"] or 999) <= 40 and d["growth_frames"] >= 8
    score = d["monotone_violations"] * 100 + d["longest_plateau_ms"] + (d["longest_growth_gap_ms"] or 999) + max(0, 8 - d["growth_frames"]) * 20
    print(("PASS" if ok else "FAIL"), round(score))
else:
    at = json.load(open(sys.argv[2])); video = sys.argv[3]; buddy = sys.argv[4]
    DUR = {"cap": 0.36, "sprig": 0.46, "ringo": 0.32}[buddy]
    LAND_AFTER_IRIS = {"cap": 0.58, "sprig": 0.58, "ringo": 0.53}[buddy]  # storyboard land beat minus iris beat
    t_iris = at.get("iris") or (at["land"] - LAND_AFTER_IRIS if "land" in at else None)
    if t_iris is None or "hold" not in at:
        print("FAIL 9999"); sys.exit()
    hold_vis = 1000 * ((at.get("squash") or t_iris) - at["hold"])
    p = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "frame=pts_time", "-of", "csv=p=0", video], capture_output=True, text=True)
    t = [float(x.strip(",")) for x in p.stdout.split() if x.strip(",")]
    w = [x for x in t if t_iris - 0.08 <= x <= t_iris + DUR + 0.1]
    gap = 1000 * max((b - a for a, b in zip(w, w[1:])), default=1)
    NOMINAL = {"cap": 280, "sprig": 420, "ringo": 300}[buddy]  # the storyboard hold plus the visible-swap latency
    print(("PASS" if hold_vis <= NOMINAL + 40 and gap <= 40 else "FAIL"), round(abs(hold_vis - NOMINAL) + gap))
