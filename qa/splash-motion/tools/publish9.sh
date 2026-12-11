#!/bin/zsh
# usage: publish9.sh <outdir e.g. run9 or run9/debug> <label: "" or d> <takes> -> publishes every take from its raw recording and measures the published file.
# (the recorder's mp4 has unusable dts: -fflags +igndts makes ffmpeg use the container pts, which is right)
#  <combo>-take<n>.mov        120 fps constant frame rate: each presented frame of the recording lands in the slot nearest its time (within 4 ms), so a frame of the
#                             file is a frame the simulator showed and a step between frames is a step between presented frames (a 60 fps file merges or repeats frames
#                             when the recorder presents at 40 to 60 fps, which inflates steps)
#  <combo>-take<n>-60fps.mov  the same trim at 60 fps for viewing
#  <combo>-take<n>-0.25x.mov  the slow-down of the published file (120 fps, 4x longer)
OUT=$1; LABEL=${2:-}; TAKES=${3:-3}
SP=${SPLASH_QA_WORK}; REPO=${REPO}; T=$REPO/qa/splash-motion/tools; O=$REPO/qa/splash-motion/$OUT
mkdir -p $O/data; rm -f $O/data/publish.log
for c in "cap light" "cap dark" "sprig light" "sprig dark" "ringo light" "ringo dark"; do
  set -- ${=c}; B=$1; S=$2
  for a in $(seq 1 $TAKES); do
    N=${LABEL}r9-$B-$S-$a
    python3 -I $T/clipfrac.py $SP/raw/$N.mp4 $B $S $SP/raw/$N.raw.json > /dev/null 2>&1
    T0=$(python3 -I -c "import json; d=json.load(open('$SP/raw/$N.raw.json')); print(d.get('t0',''))")
    [ -z "$T0" ] && T0=$(python3 -I -c "
import subprocess
p=subprocess.run(['ffprobe','-v','error','-select_streams','v','-show_entries','frame=pts_time','-of','csv=p=0','$SP/raw/$N.mp4'],capture_output=True,text=True)
t=[float(x.strip(',')) for x in p.stdout.split() if x.strip(',')]
print(t[-1]-4 if t else 0)")
    S0=$(python3 -c "print(round(max(0,$T0-1.0),3))"); E0=$(python3 -c "print(round($T0+2.4,3))")
    F=$O/$B-$S-take$a
    ENC="-c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart -an"
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,fps=120:round=near,scale=590:-2:flags=lanczos" ${=ENC} $F.mov
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,fps=60,scale=590:-2:flags=lanczos" ${=ENC} $F-60fps.mov
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=4*(PTS-STARTPTS),fps=120:round=near,scale=590:-2:flags=lanczos" ${=ENC} $F-0.25x.mov
    python3 -I $T/clipfrac.py $F.mov $B $S $O/data/$B-$S-take$a.json | tee -a $O/data/takes.log
    echo "   load at start: $(cat $SP/raw/$N.load)" >> $O/data/takes.log
  done
done
