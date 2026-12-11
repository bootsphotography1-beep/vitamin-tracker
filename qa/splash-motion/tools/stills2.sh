#!/bin/zsh
# usage: stills2.sh <tag> <buddy> -> qa/splash-motion/sim/<tag>-<n>-<beat>-<ms>.png, anchored on the measured iris start
TAG=$1; B=$2
SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
R=$REPO/qa/splash-motion/sim
N=$(cat $SP/raw/$TAG.best); SRC=$SP/raw/$N.mp4
TO=$(grep -o "t_origin=[0-9.]*" $SP/raw/$N.res | cut -d= -f2); TI=$(grep -o "t_iris=[0-9.]*" $SP/raw/$N.res | cut -d= -f2)
# offsets from the iris start (storyboard beat minus the storyboard iris start); iris start = measured iris-open minus ~20 ms
case $B in
  cap)   F=300; L=580; H=760;;
  sprig) F=400; L=580; H=700;;
  ringo) F=320; L=530; H=660;;
esac
rm -f $R/$TAG-*.png
shot(){ MS=$(python3 -c "print(round(($2-$TO)*1000))"); ffmpeg -v error -y -i $SRC -vf "select='gte(t,$2)',scale=786:-2:flags=lanczos" -frames:v 1 $R/$TAG-$1-${MS}ms.png; }
IS=$(python3 -c "print($TI-0.02)")
shot "1-hold" $(python3 -c "print(round($TO+0.10,3))")
shot "2-squash" $(python3 -c "print(round($IS-0.015,3))")
shot "3-iris" $(python3 -c "print(round($TI-0.010,3))")
shot "4-flight" $(python3 -c "print(round($IS+$F/1000,3))")
shot "5-land" $(python3 -c "print(round($IS+$L/1000,3))")
shot "6-home" $(python3 -c "print(round($IS+$H/1000,3))")
echo "$TAG: origin=$TO iris=$TI"
