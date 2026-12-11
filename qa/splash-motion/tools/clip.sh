#!/bin/zsh
# usage: clip.sh <buddy> <light|dark> [tag] -> best of up to 4 attempts (an.sh accept rule), raw/<tag>.best
B=$1; S=$2; TAG=${3:-$B-$S}
SP=${SPLASH_QA_WORK}
cd $SP
for a in 1 2 3 4 5 6; do
  N=$TAG-u$a
  ./record.sh $N $B $S cold 22 >/dev/null 2>&1
  echo "== $N $(cat raw/$N.load)" | tee -a raw/$TAG.log
  ./an.sh $N $B 2>&1 | tee -a raw/$TAG.log
  ./irisrun.sh $N > /dev/null 2>&1; OS=$(grep -o "opening_steps=[0-9]*" raw/$N.irisrun | grep -o "[0-9]*$"); echo "opening steps: $OS" | tee -a raw/$TAG.log
  MG=$(grep -o "max_gap_ms=[0-9]*" raw/$N.res | grep -o "[0-9]*$")
  OR=$(grep -c "t_origin=None" raw/$N.res)
  if [ "$OR" = "0" ] && [ -n "$MG" ] && [ "$MG" -le 55 ] && [ -n "$OS" ] && [ "$OS" -ge 10 ]; then echo "ACCEPT $N" | tee -a raw/$TAG.log; echo $N > raw/$TAG.best; exit 0; fi
  echo "REJECT $N" | tee -a raw/$TAG.log
done
echo "NO CLEAN ATTEMPT for $TAG" | tee -a raw/$TAG.log
