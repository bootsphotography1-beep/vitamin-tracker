#!/bin/zsh
# usage: an.sh <name> <buddy>  -> raw/<name>.res (key=value) + one-line summary. Whole-clip analysis:
#   t_origin  = splash t = 0, the end of the veiled M-frame plateau in the figure crop (M -> buddy swap starts)
#   t_iris    = first change of the Today crop after t_origin (the iris reaches Today)
#   gaps      = presented-frame gaps (true timestamps, md5 of 196 px frames, duplicates collapsed) from t0 to storyboard end - 150 ms
N=$1; B=${2:-cap}; SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
case $N in *dark*) NAVCROP="crop=600:200:300:1500"; THR=8;; *) NAVCROP="crop=300:100:100:2250"; THR=4;; esac
V=$SP/raw/$N.mp4
ffmpeg -v error -y -i $V -vf "crop=120:120:529:1137,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=$SP/raw/$N.figfull.txt" -f null - 2>/dev/null &
case $N in *dark*) VISTHR=3;; *) VISTHR=1.5;; esac
ffmpeg -v error -y -i $V -vf "crop=90:90:18:1185,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=$SP/raw/$N.visfull.txt" -f null - 2>/dev/null &
ffmpeg -v error -y -i $V -vf "$NAVCROP,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=$SP/raw/$N.navfull.txt" -f null - 2>/dev/null &
ffmpeg -v error -y -i $V -vf "scale=196:-1" -fps_mode passthrough -f framehash -hash md5 $SP/raw/$N.fh2 2>/dev/null &
wait
python3 -I - $N $SP $THR $B $VISTHR <<'PY' | tee $SP/raw/$N.res
import sys
n,sp,thr,b,vthr=sys.argv[1],sys.argv[2],float(sys.argv[3]),sys.argv[4],float(sys.argv[5])
def series(f):
    rows=[];t=None
    for l in open(f"{sp}/raw/{n}.{f}.txt"):
        if "pts_time:" in l: t=float(l.split("pts_time:")[1])
        elif "YAVG" in l: rows.append((t,float(l.split("=")[1])))
    return rows
fig=series("figfull"); nav=series("navfull")
def plateaus(rows,minlen,tol):
    out=[];i=0
    while i<len(rows):
        j=i
        while j+1<len(rows) and abs(rows[j+1][1]-rows[i][1])<=tol: j+=1
        if rows[j][0]-rows[i][0]>=minlen: out.append((rows[i][0],rows[j][0]))
        i=j+1
    return out
P=plateaus(fig,0.8,0.5)
origin=P[-2][1] if len(P)>=2 else None
ti=None
if origin:
    base=([y for t,y in nav if t<=origin] or [nav[0][1]])[-1]
    ti=next((t for t,y in nav if t>origin and abs(y-base)>thr),None)
# presented frames: framehash timebase tb, unique md5 runs
tb=None; uq=[]; last=None
for l in open(f"{sp}/raw/{n}.fh2"):
    if l.startswith("#tb"): a,c=l.split(":")[1].split("/"); tb=int(a)/int(c)
    elif not l.startswith("#"):
        f=[x.strip() for x in l.split(",")]
        if f[-1]!=last: uq.append(int(f[2])*tb); last=f[-1]
END={"cap":1100,"sprig":1200,"ringo":990}[b]
vis=series("visfull")
tv=None
if origin:
    vb=([y for t,y in vis if t<=origin] or [vis[0][1]])[-1]
    tv=next((t for t,y in vis if t>origin and abs(y-vb)>vthr),None)
print(f"t_irisvis={tv if tv is None else round(tv,3)}")
print(f"irisvis_ms_after_origin={None if not (tv and origin) else round((tv-origin)*1000)}")
print(f"t_origin={origin if origin is None else round(origin,3)}")
print(f"t_iris={ti if ti is None else round(ti,3)}")
print(f"iris_ms_after_origin={None if not (ti and origin) else round((ti-origin)*1000)}")
if origin:
    w=[t for t in uq if origin-0.02<=t<=origin+(END-150)/1000]
    g=[y-x for x,y in zip(w,w[1:])]
    mg=max(g)*1000 if g else 9999
    if len(w)<int((END-150)/1000*20): mg=9999
    print(f"frames={len(w)} max_gap_ms={mg:.0f} stalls_over_45ms={[(round((x-origin)*1000),round((y-x)*1000)) for x,y in zip(w,w[1:]) if y-x>0.045]}")
PY
