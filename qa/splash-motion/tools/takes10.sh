#!/bin/zsh
# usage: [TAKES=n] [MAXLOAD=n] takes10.sh <outdir e.g. run10 or run10/debug> <label: "" or d> -> n (default 3) consecutive unfiltered takes of each of the 6 buddy and theme combinations.
# One recording per take, nothing re-taken, filtered or dropped; each is published at full resolution (the recording's own 1178 x 2556) at 120 fps constant frame rate,
# every one 3.4 s long: 1.0 s of splash before the iris, the iris, and settled Today (the last frame is held if the recording ends sooner). A frame of the file is a frame the
# simulator showed (each presented frame lands in the slot nearest its time, within 4 ms). -60fps and -0.25x are viewing copies at 590 px wide.
OUT=$1; LABEL=${2:-}
SP=${SPLASH_QA_WORK}; REPO=${REPO}; T=$REPO/qa/splash-motion/tools; O=$REPO/qa/splash-motion/$OUT
PY=${PYNP:-$SP/venv/bin/python}
mkdir -p $O/data
COMBOS=("cap light" "cap dark" "sprig light" "sprig dark" "ringo light" "ringo dark")
[ -n "$ONLY" ] && COMBOS=("$ONLY")
for c in "${COMBOS[@]}"; do
  set -- ${=c}; B=$1; S=$2
  [ -n "$SKIPDONE" ] && [ -f $O/data/$B-$S-take1.json ] && continue
  for a in $(seq 1 ${TAKES:-3}); do
    N=${LABEL}r10-$B-$S-$a
    MAXLOAD=${MAXLOAD:-10} $T/record.sh $N $B $S cold 24 >/dev/null 2>&1
    python3 -I $T/clipfrac.py $SP/raw/$N.mp4 $B $S $SP/raw/$N.raw.json >/dev/null 2>&1
    T0=$(python3 -I -c "import json; d=json.load(open('$SP/raw/$N.raw.json')); print(d.get('t0',''))")
    [ -z "$T0" ] && { echo "$B-$S take $a: iris not found in the recording (published unmeasured from the end of the recording)" | tee -a $O/data/takes.log; T0=$(python3 -I -c "
import subprocess
p=subprocess.run(['ffprobe','-v','error','-select_streams','v','-show_entries','frame=pts_time','-of','csv=p=0','$SP/raw/$N.mp4'],capture_output=True,text=True)
t=[float(x.strip(',')) for x in p.stdout.split() if x.strip(',')]
print(t[-1]-4 if t else 0)"); }
    S0=$(python3 -c "print(round(max(0,$T0-1.0),3))"); E0=$(python3 -c "print(round($T0+2.4,3))")
    F=$O/$B-$S-take$a
    ENC="-c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart -an"
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,fps=120:round=near,tpad=stop_mode=clone:stop_duration=3" -t 3.4 ${=ENC} $F.mov
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,fps=60,tpad=stop_mode=clone:stop_duration=3,scale=590:-2:flags=lanczos" -t 3.4 ${=ENC} $F-60fps.mov
    ffmpeg -v error -y -fflags +igndts -i $SP/raw/$N.mp4 -vf "trim=start=${S0}:end=${E0},setpts=4*(PTS-STARTPTS),fps=120:round=near,tpad=stop_mode=clone:stop_duration=12,scale=590:-2:flags=lanczos" -t 13.6 ${=ENC} $F-0.25x.mov
    $PY $T/revealed.py $F.mov $O/data/$B-$S-take$a.json $B | tee -a $O/data/takes.log
    echo "   load at start: $(cat $SP/raw/$N.load)" >> $O/data/takes.log
  done
done
