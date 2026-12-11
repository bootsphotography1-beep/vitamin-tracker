#!/bin/zsh
# usage: publish10.sh <outdir e.g. run10 or run10/debug> <label: "" or d> <takes> -> publishes every take from its raw recording and measures the published file.
# <combo>-take<n>.mov: the recording's own resolution (1178 x 2556), 120 fps constant frame rate, 3.4 s: 1.0 s before the last splash frame, the iris, settled Today
# (the first frame is held back to the start and the last held on if the recording ends sooner). Each presented frame lands in the slot nearest its time (within 4 ms).
# -60fps / -0.25x: viewing copies at 590 px wide. The recorder's mp4 has unusable dts: ffmpeg needs -fflags +igndts to read it.
OUT=$1; LABEL=${2:-}; TAKES=${3:-3}
SP=${SPLASH_QA_WORK}; REPO=${REPO}; T=$REPO/qa/splash-motion/tools; O=$REPO/qa/splash-motion/$OUT
PY=${PYNP:-$SP/venv/bin/python}
mkdir -p $O/data; rm -f $O/data/publish.log
for c in "cap light" "cap dark" "sprig light" "sprig dark" "ringo light" "ringo dark"; do
  set -- ${=c}; B=$1; S=$2
  for a in $(seq 1 $TAKES); do
    N=${LABEL}r10-$B-$S-$a
    python3 -I $T/clipfrac.py $SP/raw/$N.mp4 $B $S $SP/raw/$N.raw.json > /dev/null 2>&1
    T0=$(python3 -I -c "import json; d=json.load(open('$SP/raw/$N.raw.json')); print(d.get('t0',''))")
    S0=$(python3 -c "print(round(max(0,$T0-1.0),3))"); E0=$(python3 -c "print(round($T0+2.4,3))")
    F=$O/$B-$S-take$a
    ENC="-c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart -an"
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-${S0}/TB,fps=120:start_time=0:round=near,tpad=stop_mode=clone:stop_duration=3" -t 3.4 ${=ENC} $F.mov
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-${S0}/TB,fps=60:start_time=0,tpad=stop_mode=clone:stop_duration=3,scale=590:-2:flags=lanczos" -t 3.4 ${=ENC} $F-60fps.mov
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=4*(PTS-${S0}/TB),fps=60:start_time=0,tpad=stop_mode=clone:stop_duration=12,scale=590:-2:flags=lanczos" -t 13.6 ${=ENC} $F-0.25x.mov
    $PY $T/revealed.py $F.mov $O/data/$B-$S-take$a.json $B | tee -a $O/data/takes.log
    echo "   load at start: $(cat $SP/raw/$N.load)" >> $O/data/takes.log
  done
done
