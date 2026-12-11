#!/bin/zsh
# usage: run8.sh <buddy> <light|dark> [probe_attempts] [visual_attempts]
B=$1; S=$2; PA=${3:-4}; VA=${4:-3}; TAG=$B-$S
SP=${SPLASH_QA_WORK}
T=${REPO}/qa/splash-motion/tools
cd $SP
bestp=""; bests=999999
for a in $(seq 1 $PA); do
  N=q8-$TAG-p$a
  PROBE=1 MAXLOAD=13 ${REPO}/qa/splash-motion/tools/record.sh $N $B $S cold 20 >/dev/null 2>&1
  R=$(python3 -I ${REPO}/qa/splash-motion/tools/holesize.py raw/$N.mp4 $B $S raw/$N.hole.json 2>/dev/null | tail -1); echo "$N: $R $(cat raw/$N.load)" | tee -a raw/$TAG.q8.log
  [ -f raw/$N.hole.json ] || continue
  V=$(python3 -I ${REPO}/qa/splash-motion/tools/accept.py probe raw/$N.hole.json); echo "  probe $V" | tee -a raw/$TAG.q8.log
  sc=${V#* }; if [ "$sc" -lt "$bests" ]; then bests=$sc; bestp=$N; fi
  [ "${V%% *}" = "PASS" ] && { bestp=$N; break; }
done
echo $bestp > raw/$TAG.probe8
bestv=""; bestvs=999999
for a in $(seq 1 $VA); do
  N=q8-$TAG-v$a
  BEACON=1 MAXLOAD=13 ${REPO}/qa/splash-motion/tools/record.sh $N $B $S cold 20 >/dev/null 2>&1
  python3 -I ${REPO}/qa/splash-motion/tools/beacon.py raw/$N.mp4 > raw/$N.beacon.json
  V=$(python3 -I ${REPO}/qa/splash-motion/tools/accept.py visual raw/$N.beacon.json raw/$N.mp4 $B); echo "$N: $(cat raw/$N.beacon.json) $V $(cat raw/$N.load)" | tee -a raw/$TAG.q8.log
  sc=${V#* }; if [ "$sc" -lt "$bestvs" ]; then bestvs=$sc; bestv=$N; fi
  [ "${V%% *}" = "PASS" ] && { bestv=$N; break; }
done
echo $bestv > raw/$TAG.visual8
echo "DONE $TAG probe=$bestp visual=$bestv"
