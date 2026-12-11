#!/bin/zsh
# usage: stills.sh <tag> <buddy> <outdir>: beat stills at the storyboard times (t0 = wordmark exit minus the storyboard iris start) and the iris strip
TAG=$1; B=$2; OUT=$3
SP=${SPLASH_QA_WORK}
N=$(cat $SP/raw/$TAG.best); SRC=$SP/raw/$N.mp4; mkdir -p $OUT/stills
TI=$(grep -o "t_exit=[0-9.]*" $SP/raw/$N.wm2 | cut -d= -f2); case $B in cap) IS=340;; sprig) IS=500;; ringo) IS=330;; esac; TO=$(python3 -c "print(round($TI - $IS/1000.0, 3))"); A="t_exit(iris start)=$TI t0=$TO"
case $B in
  cap)   BEATS="1-hold:150 2-squash:340 3-iris:440 4-flight:640 5-land:920 6-home:1100"; D=0.36;;
  sprig) BEATS="1-hold:200 2-squash:500 3-iris:700 4-flight:900 5-land:1080 6-home:1200"; D=0.46;;
  ringo) BEATS="1-hold:150 2-squash:330 3-iris:450 4-flight:650 5-land:860 6-home:990"; D=0.32;;
esac
for b in ${=BEATS}; do
  name=${b%%:*}; ms=${b##*:}
  t=$(python3 -c "print(round($TO + $ms/1000.0, 3))")
  ffmpeg -v error -y -i $SRC -vf "select='gte(t,$t)',scale=786:-2:flags=lanczos" -frames:v 1 $OUT/stills/$TAG-$name-${ms}ms.png
done
S=$(python3 -c "print(round($TI-0.06,3))"); E=$(python3 -c "print(round($TI+$D+0.14,3))")
ffmpeg -v error -y -i $SRC -vf "trim=start=${S}:end=${E},setpts=PTS-STARTPTS,fps=30,scale=150:-1,tile=7x3" -frames:v 1 $OUT/iris-strip-$TAG.png
echo "$TAG: $A"
