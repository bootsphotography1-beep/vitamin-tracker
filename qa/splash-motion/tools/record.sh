#!/bin/zsh
# usage: record.sh <name> <buddy> <light|dark> <cold|deeplink|tap> [wait_s]
NAME=$1; BUDDY=$2; SCHEME=$3; MODE=$4; WAIT=${5:-24}
BID=com.bootsphotography.Mike
AD=${AGENT_DEVICE}
SP=${SPLASH_QA_WORK}
$SP/seed.sh $BUDDY >/dev/null
[ -n "$PROBE" ] && $SP/addkey.sh mike:qa:iris-probe 1 >/dev/null
[ -n "$BEACON" ] && $SP/addkey.sh mike:qa:splash-beacon 1 >/dev/null
[ -n "$TAPMS" ] && $SP/addkey.sh mike:qa:splash-tap-after-ms $TAPMS >/dev/null
$AD settings appearance $SCHEME >/dev/null 2>&1
OUT=$SP/raw/$NAME.mp4; rm -f $OUT
# wait for a quiet window: 1-min load average under ${MAXLOAD:-25}, max ~6 min
for i in $(seq 1 72); do L=$(sysctl -n vm.loadavg | tr -d '{}' | awk '{print int($1)}'); [ "$L" -lt ${MAXLOAD:-25} ] && break; sleep 5; done
echo "load1 at start: $L" > $SP/raw/$NAME.load
$AD record start --scope device --hide-touches $OUT > $SP/raw/$NAME.rec.log 2>&1
sleep 2
case $MODE in
  cold|tap) $AD open $BID --relaunch --no-post-gesture-stabilization > $SP/raw/$NAME.open.log 2>&1 & ;;
  deeplink) $AD open "mike://log?meal=lunch" --no-post-gesture-stabilization > $SP/raw/$NAME.open.log 2>&1 &
            sleep 2; $AD alert accept > $SP/raw/$NAME.press.log 2>&1 ;;
esac
if [ "$MODE" = tap ]; then
  # wait for the app to appear (centre-left strip turns white), then tap ${TAPDELAY:-2.3}s later: the reveal arrives ~2-3 s after the app shows, the opening lasts ~1 s
  for i in $(seq 1 120); do
    $AD screenshot $SP/poll.png >/dev/null 2>&1 || { sleep 0.2; continue; }
    Y=$(ffmpeg -v error -i $SP/poll.png -vf "crop=20:20:5:300,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-" -f null - 2>/dev/null | grep YAVG | head -1 | cut -d= -f2 | cut -d. -f1)
    [ -n "$Y" ] && [ "$Y" -gt 225 ] && break
  done
  date +%s.%N > $SP/raw/$NAME.white
  sleep ${TAPDELAY:-0.8}
  date +%s.%N > $SP/raw/$NAME.taps; $AD press 200 170 --count 22 --interval-ms 50 > $SP/raw/$NAME.tap.log 2>&1; date +%s.%N >> $SP/raw/$NAME.taps
  sleep 3
else
  sleep $WAIT
fi
$AD record stop > $SP/raw/$NAME.stop.log 2>&1
wait
$AD close >/dev/null 2>&1
ls -la $OUT; tail -c 300 $SP/raw/$NAME.stop.log
