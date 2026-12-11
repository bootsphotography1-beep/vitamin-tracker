#!/bin/zsh
# usage: stills3.sh <tag> <buddy> -> qa/splash-motion/sim/<tag>-<n>-<beat>-<storyboard ms>ms.png
# Stills at the storyboard beat times. t = 0 is derived from the wordmark exit: the wordmark starts to fade exactly when the iris starts (storyboard iris start: Cap 340,
# Sprig 500, Ringo 330 ms), so t0 = t_exit - iris start - 15 ms (the first measurable drop).
TAG=$1; B=$2
SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
R=$REPO/qa/splash-motion/sim
N=$(cat $SP/raw/$TAG.best); SRC=$SP/raw/$N.mp4
TE=$(grep -o "t_exit=[0-9.]*" $SP/raw/$N.wm2 | cut -d= -f2)
case $B in
  cap) IS=340;; sprig) IS=500;; ringo) IS=330;;
esac
TO=$(python3 -c "print(round($TE - $IS/1000.0 - 0.015, 3))")
case $B in
  cap)   BEATS="1-hold:150 2-squash:340 3-iris:440 4-flight:640 5-land:920 6-home:1100";;
  sprig) BEATS="1-hold:200 2-squash:500 3-iris:700 4-flight:900 5-land:1080 6-home:1200";;
  ringo) BEATS="1-hold:150 2-squash:330 3-iris:450 4-flight:650 5-land:860 6-home:990";;
esac
rm -f $R/$TAG-*.png
for b in ${=BEATS}; do
  name=${b%%:*}; ms=${b##*:}
  t=$(python3 -c "print(round($TO + $ms/1000.0, 3))")
  ffmpeg -v error -y -i $SRC -vf "select='gte(t,$t)',scale=786:-2:flags=lanczos" -frames:v 1 $R/$TAG-$name-${ms}ms.png
done
echo "$TAG stills (visible origin $TO)"
