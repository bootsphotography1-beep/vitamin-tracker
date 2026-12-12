#!/bin/zsh
# usage: [TAKES=n] takes9.sh <outdir-name e.g. run9> <label> -> n (default 3) consecutive unfiltered takes of each of the 6 buddy/theme combos, all kept and published.
# Every take is recorded once (record.sh waits for a quiet machine, never retries a result), trimmed around the iris, published at 60 fps with a 0.25x twin, and
# measured on the published file by clipfrac.py. Nothing is filtered, re-taken or dropped.
OUT=$1; LABEL=${2:-}
SP=${SPLASH_QA_WORK}; REPO=${REPO}; T=$REPO/qa/splash-motion/tools; O=$REPO/qa/splash-motion/$OUT
mkdir -p $O/data
for c in "cap light" "cap dark" "sprig light" "sprig dark" "ringo light" "ringo dark"; do
  set -- ${=c}; B=$1; S=$2
  for a in $(seq 1 ${TAKES:-3}); do
    N=${LABEL}r9-$B-$S-$a
    MAXLOAD=${MAXLOAD:-12} $T/record.sh $N $B $S cold 18 >/dev/null 2>&1
    python3 -I $T/clipfrac.py $SP/raw/$N.mp4 $B $S $SP/raw/$N.raw.json >/dev/null 2>&1
    T0=$(python3 -I -c "import json; d=json.load(open('$SP/raw/$N.raw.json')); print(d.get('t0',''))")
    [ -z "$T0" ] && T0=$(python3 -I -c "
import subprocess
p=subprocess.run(['ffprobe','-v','error','-select_streams','v','-show_entries','frame=pts_time','-of','csv=p=0','$SP/raw/$N.mp4'],capture_output=True,text=True)
t=[float(x.strip(',')) for x in p.stdout.split() if x.strip(',')]
print(t[-1]-4 if t else 0)")
    S0=$(python3 -c "print(round(max(0,$T0-1.0),3))"); E0=$(python3 -c "print(round($T0+2.4,3))")
    F=$O/$B-$S-take$a
    # the published file keeps the recorder's presented frames and their times (no resampling: a frame of the file is a frame the simulator showed);
    # the -60fps file is the same trim at a constant 60 fps for viewing, and -0.25x is the slow-down of the published file
    ffmpeg -v error -y -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,scale=590:-2:flags=lanczos" -fps_mode passthrough -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart -an $F.mov
    ffmpeg -v error -y -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,fps=60,scale=590:-2:flags=lanczos" -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart -an $F-60fps.mov
    ffmpeg -v error -y -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=4*(PTS-STARTPTS),scale=590:-2:flags=lanczos" -fps_mode passthrough -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart -an $F-0.25x.mov
    python3 -I $T/clipfrac.py $F.mov $B $S $O/data/$B-$S-take$a.json | tee -a $O/data/takes.log
    echo "   load at start: $(cat $SP/raw/$N.load)" >> $O/data/takes.log
  done
done
