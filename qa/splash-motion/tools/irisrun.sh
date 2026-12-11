#!/bin/zsh
# usage: irisrun.sh <name> -> visible steps in the opening: presented frames whose mean luma (118 px frame) moved >= 0.25 levels since the last
# counted step, in the 1.3 s before the last frame that still changes (the opening ends where Today stops changing). A clip where the opening
# is a stall followed by a cut has a handful; a smooth iris, buddy exit and landing has dozens.
N=$1; SP=${SPLASH_QA_WORK}
ffmpeg -v error -y -i $SP/raw/$N.mp4 -vf "scale=118:-1,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=$SP/raw/$N.irisrun.txt" -f null - 2>/dev/null
python3 -I - $N $SP <<'PY' | tee $SP/raw/$N.irisrun
import sys
n,sp=sys.argv[1],sys.argv[2]
rows=[];t=None
for l in open(f"{sp}/raw/{n}.irisrun.txt"):
    if "pts_time:" in l: t=float(l.split("pts_time:")[1])
    elif "YAVG" in l: rows.append((t,float(l.split("=")[1])))
yend=rows[-1][1]
# last time the frame is more than 0.3 levels from its final value = the end of the opening
tF=max((t for t,y in rows if abs(y-yend)>0.3),default=rows[-1][0])
w=[r for r in rows if tF-1.3<=r[0]<=tF+0.05]
steps=[w[0]]
for t,y in w[1:]:
    if abs(y-steps[-1][1])>=0.25: steps.append((t,y))
g=[b[0]-a[0] for a,b in zip(steps,steps[1:])]
print(f"opening_steps={len(steps)} span_ms={1000*(steps[-1][0]-steps[0][0]):.0f} longest_step_gap_ms={1000*max(g) if g else 0:.0f} t_end={tF:.3f}")
PY
