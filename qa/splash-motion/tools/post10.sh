#!/bin/zsh
# usage: post.sh <buddy> <light|dark> <lag_s> -> run8 clip (+0.25x), stills at the storyboard beats, iris strip, from the accepted visual take (raw/<tag>.visual8).
# t0 (the first visible swap) = the iris beacon (or the land beacon minus the storyboard gap) minus the compositor lag (the beacon is painted by the main thread,
# the iris runs on the compositor and starts earlier) minus the storyboard's iris start. The beacon square is painted over with the canvas colour.
B=$1; S=$2; LAG=${3:-0.05}; TAG=$B-$S
SP=${SPLASH_QA_WORK}; REPO=${REPO}; O=$REPO/qa/splash-motion/${OUT:-run10}; mkdir -p $O/stills
N=$(cat $SP/raw/$TAG.visual8); SRC=$SP/raw/$N.mp4
case $B in cap) IS=340; DUR=0.36; LA=0.58; BEATS="1-hold:150 2-squash:340 3-iris:440 4-flight:640 5-land:920 6-home:1100";;
           sprig) IS=500; DUR=0.46; LA=0.58; BEATS="1-hold:200 2-squash:500 3-iris:700 4-flight:900 5-land:1080 6-home:1200";;
           ringo) IS=330; DUR=0.32; LA=0.53; BEATS="1-hold:150 2-squash:330 3-iris:450 4-flight:650 5-land:860 6-home:990";; esac
case $S in light) BG=white;; dark) BG=black;; esac
MASK="drawbox=x=12:y=186:w=54:h=54:color=${BG}:t=fill"
TI=$(python3 -I -c "
import json; a=json.load(open('$SP/raw/$N.beacon.json'))
t=a.get('iris') or (a['land']-$LA)
print(round(t-$LAG,3))")
T0=$(python3 -c "print(round($TI - $IS/1000.0, 3))")
echo "$TAG: take $N iris_vis=$TI t0=$T0"
ENC="-c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart -an"
S0=$(python3 -c "print(round(max(0,$T0-0.6),3))"); E0=$(python3 -c "print(round($T0+2.0,3))")
ffmpeg -v error -y -i $SRC -vf "$MASK,trim=start=${S0}:end=${E0},setpts=PTS-STARTPTS,fps=60,scale=590:-2:flags=lanczos" ${=ENC} $O/$TAG.mov
ffmpeg -v error -y -i $SRC -vf "$MASK,trim=start=${S0}:end=${E0},setpts=4*(PTS-STARTPTS),fps=60,scale=590:-2:flags=lanczos" ${=ENC} $O/$TAG-0.25x.mov
for b in ${=BEATS}; do
  name=${b%%:*}; ms=${b##*:}
  # the home beat is taken after the face has faded in (the splash's mascot fade runs about 250 ms past the landing beat)
  case $name in 6-home) ms=$((ms + 250));; esac
  t=$(python3 -c "print(round($T0 + $ms/1000.0, 3))")
  ffmpeg -v error -y -i $SRC -vf "$MASK,select='gte(t,$t)',scale=786:-2:flags=lanczos" -frames:v 1 $O/stills/$TAG-$name-${ms}ms.png
done
S1=$(python3 -c "print(round($TI-0.06,3))"); E1=$(python3 -c "print(round($TI+$DUR+0.14,3))")
ffmpeg -v error -y -i $SRC -vf "$MASK,trim=start=${S1}:end=${E1},setpts=PTS-STARTPTS,fps=30,scale=150:-1,tile=7x3" -frames:v 1 $O/iris-strip-$TAG.png
