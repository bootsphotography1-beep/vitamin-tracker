# usage: irissteps2.py <name> <t_exit> <iris_ms> -> distinct presented frames during the iris window [t_exit, t_exit + iris_ms + 40 ms] and the longest gap between them
import sys
n,te,ms=sys.argv[1],float(sys.argv[2]),float(sys.argv[3])
tb=None; rows=[]
for l in open(f"raw/{n}.fh2"):
    if l.startswith("#tb"):
        a,b=l.split(":")[1].strip().split("/"); tb=float(a)/float(b)
    if l.startswith("#"): continue
    p=[x.strip() for x in l.split(",")]
    if len(p)<6: continue
    rows.append((int(p[2])*tb, p[5]))
w=[r for r in rows if te-0.0<=r[0]<=te+ms/1000+0.04]
steps=[]; last=None
for t,h in w:
    if h!=last: steps.append(t); last=h
gaps=[b-a for a,b in zip(steps,steps[1:])]
print(f"{n} iris_window_frames={len(steps)} longest_gap_ms={1000*max(gaps) if gaps else 0:.0f} window_ms={ms+40:.0f}")
