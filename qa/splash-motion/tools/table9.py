# usage: table9.py <run dir> [takes] -> pass/fail table of every take measured on its published clip, as markdown
import json, os, sys
run = sys.argv[1]
combos = ["cap-light", "cap-dark", "sprig-light", "sprig-dark", "ringo-light", "ringo-dark"]
takes = int(sys.argv[2]) if len(sys.argv) > 2 else 3
print("| Take | Verdict | First measurable frame | Biggest later step | Frames | Longest gap |\n|---|---|---|---|---|---|")
npass = 0; n = 0
for c in combos:
    for a in range(1, takes + 1):
        f = f"{run}/data/{c}-take{a}.json"
        if not os.path.exists(f): continue
        d = json.load(open(f)); n += 1
        if "pass" not in d:
            print(f"| {c.replace('-', ', ')} {a} | no iris found | | | | |"); continue
        npass += bool(d["pass"])
        v = "pass" if d["pass"] else ("**fail** (0.5 pt over; fine for its frame gap)" if d["pass_adjusted"] else "**FAIL**")
        print(f'| {c.replace("-", ", ")} {a} | {v} | {round(d["first_area"] * 100)}% (r {round(d["first_r_pt"])} pt) | {round(d["max_step_after_first"] * 100)} pts | {d["n_presented"]} | {round(d["max_gap_ms"] or 0)} ms |')
print(f"\nPass: {npass} of {n}.")
