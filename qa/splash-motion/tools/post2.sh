#!/bin/zsh
# usage: post2.sh <tag> [pre_s] [post_s] -> qa/splash-motion/<tag>.mov (normal) and <tag>-0.25x.mov, trimmed to t_origin - pre .. t_origin + post
TAG=$1; PRE=${2:-0.6}; POST=${3:-2.0}
SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
R=$REPO/qa/splash-motion
N=$(cat $SP/raw/$TAG.best); SRC=$SP/raw/$N.mp4
TO=$(grep -o "t_origin=[0-9.]*" $SP/raw/$N.res | cut -d= -f2)
S=$(python3 -c "print(round(max(0,$TO-$PRE),3))"); E=$(python3 -c "print(round($TO+$POST,3))")
ENC="-c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart -an"
ffmpeg -v error -y -i $SRC -vf "trim=start=${S}:end=${E},setpts=PTS-STARTPTS,fps=60,scale=590:-2:flags=lanczos" ${=ENC} $R/$TAG.mov
ffmpeg -v error -y -i $SRC -vf "trim=start=${S}:end=${E},setpts=4*(PTS-STARTPTS),fps=60,scale=590:-2:flags=lanczos" ${=ENC} $R/$TAG-0.25x.mov
echo "$TAG: $N trimmed $S..$E (t0 at +${PRE}s)"
