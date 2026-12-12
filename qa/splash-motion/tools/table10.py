# usage: table10.py <run dir> [takes] -> markdown table of every take measured on its published clip with revealed.py
import json, os, sys
run = sys.argv[1]; takes = int(sys.argv[2]) if len(sys.argv) > 2 else 3
combos = ["cap-light", "cap-dark", "sprig-light", "sprig-dark", "ringo-light", "ringo-dark"]
print("| Take | Gate (first frame, no step over 15 pts) | First frame | Biggest step (its frame gap) | Ideal ramp at 60 Hz | Steps over the ideal for their gap | Clip |\n|---|---|---|---|---|---|---|")
n = ok = adj = 0
for c in combos:
    for a in range(1, takes + 1):
        f = f"{run}/data/{c}-take{a}.json"
        if not os.path.exists(f): continue
        d = json.load(open(f)); n += 1
        steps = [d["frames"][i + 1]["f"] - d["frames"][i]["f"] for i in range(len(d["frames"]) - 1)]
        gaps = [1000 * (d["frames"][i + 1]["t"] - d["frames"][i]["t"]) for i in range(len(d["frames"]) - 1)]
        j = max(range(len(steps)), key=lambda i: steps[i]) if steps else 0
        ok += bool(d["pass"]); adj += bool(d.get("pass_vs_ideal"))
        over = len(d.get("steps_over_ideal", []))
        print(f'| {c.replace("-", ", ")} {a} | {"pass" if d["pass"] else "**fail**"} | {100*d["first_f"]:.1f}% | {100*d["max_step"]:.1f} pts ({gaps[j]:.0f} ms) | {100*d.get("ideal_step_17ms",0):.1f} pts | {over} | {d["duration_s"]:.2f} s |')
print(f"\nLiteral gate: {ok} of {n} pass. No step beyond what the ideal ramp gives for its frame gap (the recorder's timestamps are good to about 8 ms), and a first frame under 10%: {adj} of {n}.")
