#!/bin/zsh
# usage: extras10.sh <outdir e.g. run10> -> the paths that changed since run8, re-recorded on the final Release build: beat stills (+ iris strips, beat clips) per buddy and theme,
# Reduce Motion, the deep link, and the tap-skip crossfade. These takes carry the phase beacon (QA flag mike:qa:splash-beacon, painted over in the files) to anchor
# the storyboard times; they are not the gated takes (takes10.sh).
OUT=$1
SP=${SPLASH_QA_WORK}; REPO=${REPO}; T=$REPO/qa/splash-motion/tools; O=$REPO/qa/splash-motion/$OUT
mkdir -p $O/stills $O/data
MASK="drawbox=x=12:y=186:w=54:h=54:color=white:t=fill"
# 1. beat stills: up to 4 beacon takes per combination, the first accepted one (the app ready by the hold's end, recorder frames at most 40 ms apart through the iris) is used
for c in "cap light" "cap dark" "sprig light" "sprig dark" "ringo light" "ringo dark"; do
  set -- ${=c}; B=$1; S=$2; TAG=$B-$S; best=""; bests=999999
  for a in 1 2 3 4; do
    N=e10-$TAG-$a
    BEACON=1 MAXLOAD=${MAXLOAD:-10} $T/record.sh $N $B $S cold 24 >/dev/null 2>&1
    python3 -I $T/beacon.py $SP/raw/$N.mp4 > $SP/raw/$N.beacon.json
    V=$(python3 -I $T/accept.py visual $SP/raw/$N.beacon.json $SP/raw/$N.mp4 $B); echo "$N: $(cat $SP/raw/$N.beacon.json) $V" >> $O/data/extras.log
    sc=${V#* }; if [ "$sc" -lt "$bests" ]; then bests=$sc; best=$N; fi
    [ "${V%% *}" = "PASS" ] && { best=$N; break; }
  done
  echo $best > $SP/raw/$TAG.visual8
  OUT=$OUT zsh $T/post10.sh $B $S 0.037 >> $O/data/extras.log 2>&1
done
# 2. Reduce Motion, 2 takes, the first with a crossfade in it
xcrun simctl spawn $SIM defaults write com.apple.Accessibility ReduceMotionEnabled -bool true
for a in 1 2; do N=e10-rm-$a; BEACON=1 MAXLOAD=${MAXLOAD:-10} $T/record.sh $N cap light cold 24 >/dev/null 2>&1; python3 -I $T/beacon.py $SP/raw/$N.mp4 > $SP/raw/$N.beacon.json; echo "$N $(cat $SP/raw/$N.beacon.json)" >> $O/data/extras.log; done
xcrun simctl spawn $SIM defaults write com.apple.Accessibility ReduceMotionEnabled -bool false
# 3. deep link
for a in 1 2; do N=e10-dl-$a; BEACON=1 MAXLOAD=${MAXLOAD:-10} $T/record.sh $N cap light deeplink 24 >/dev/null 2>&1; python3 -I $T/beacon.py $SP/raw/$N.mp4 > $SP/raw/$N.beacon.json; echo "$N $(cat $SP/raw/$N.beacon.json)" >> $O/data/extras.log; done
# 4. tap skip: a synthetic pointerdown 200 ms after t = 0 (QA hook), 4 takes
for a in 1 2 3 4; do N=e10-tap-$a; TAPMS=200 BEACON=1 MAXLOAD=${MAXLOAD:-10} $T/record.sh $N cap light cold 24 >/dev/null 2>&1; python3 -I $T/beacon.py $SP/raw/$N.mp4 > $SP/raw/$N.beacon.json; echo "$N $(cat $SP/raw/$N.beacon.json)" >> $O/data/extras.log; done
echo EXTRASDONE >> $O/data/extras.log
