#!/bin/zsh
# usage: wm2.sh <name> <buddy> -> raw/<name>.wm2: t_wm (wordmark first pixel = JS t0 + ~60 ms), t_exit (wordmark starts to fade = iris start), and the storyboard comparison
N=$1; B=$2; SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
ffmpeg -v error -y -i $SP/raw/$N.mp4 -vf "crop=300:80:439:1530,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=$SP/raw/$N.wmfull.txt" -f null - 2>/dev/null
python3 -I - $N $SP $B > $SP/raw/$N.wm2 <<'PY'
import sys
n,sp,b=sys.argv[1],sys.argv[2],sys.argv[3]
rows=[];t=None
for l in open(f"{sp}/raw/{n}.wmfull.txt"):
    if "pts_time:" in l: t=float(l.split("pts_time:")[1])
    elif "YAVG" in l: rows.append((t,float(l.split("=")[1])))
light=n.split("-")[1].startswith("light")
ground=235.0 if light else 16.0
sgn=-1 if light else 1   # the wordmark makes the crop darker on white, lighter on black
# the veiled plateau just before the wordmark: last stretch of >= 0.3 s at the ground level before the first excursion of >= 3 levels
i0=None
for k in range(len(rows)):
    if abs(rows[k][1]-ground)<=1.0:
        j=k
        while j+1<len(rows) and abs(rows[j+1][1]-ground)<=1.0: j+=1
        if rows[j][0]-rows[k][0]>=0.3 and j+1<len(rows) and sgn*(rows[j+1][1]-ground)>0.4:
            # an excursion that goes on to a clear wordmark level
            if any(sgn*(r[1]-ground)>=10 for r in rows[j+1:j+40]): i0=j+1; break
        k=j
tw=rows[i0][0] if i0 is not None else None
te=None
if tw:
    seg=[r for r in rows if r[0]>=tw and r[0]<=tw+1.3]
    ext=max(seg,key=lambda r:sgn*(r[1]-ground))  # deepest wordmark level
    after=[r for r in seg if r[0]>ext[0]]
    te=next((r[0] for r in after if sgn*(ext[1]-r[1])>=2.0),None)
exp={"cap":340,"sprig":500,"ringo":330}[b]
print(f"t_wm={tw if tw is None else round(tw,3)} t_exit={te if te is None else round(te,3)} exit_after_wm_ms={None if not (tw and te) else round((te-tw)*1000)} storyboard_iris_start_ms={exp}")
PY
cat $SP/raw/$N.wm2
