#!/bin/bash
# v2 (voiceover): renders a film's HyperFrames timeline (picture + music with its duck lane + VO + SFX), then:
#   1. takes only the rendered mix and two-pass loudnorms it to -14 LUFS (limiter first; loudnorm aims at -2.0 dBTP so the
#      AAC encode lands at or under -1.5 dBTP);
#   2. muxes it with the v1 master's video stream, copied byte for byte, so the picture cannot change;
#   3. does the same onto the v1 1080 x 1350 cut.
# usage: tools/finish_vo.sh [glp1|v7ui ...]   (default: both, one render at a time)
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$HERE/v2"; TMP="${TMPDIR:-/tmp}/promo-v7-vo"; mkdir -p "$TMP"
films="$*"; [ -z "$films" ] && films="glp1 v7ui"
for f in $films; do
  case "$f" in glp1) n=glp1-promo ;; v7ui) n=v7-ui-promo ;; *) echo "unknown film $f"; exit 1 ;; esac
  echo "== $f -> v2/$n-vo"
  # REUSE=1 keeps an existing render of this timeline (audio-only changes to the finishing chain)
  [ -n "$REUSE" ] && [ -f "$TMP/$n-vo-raw.mp4" ] || ( cd "$HERE/hf/$f" && nice -n 10 npx -y hyperframes@0.10.4 render --workers "${WORKERS:-2}" --quality delivery --crf 14 --fps 30 --video-frame-format png --output "$TMP/$n-vo-raw.mp4" )
  ffmpeg -v error -y -i "$TMP/$n-vo-raw.mp4" -vn -ac 2 -ar 48000 -c:a pcm_s24le "$TMP/$n-vo-mix.wav"
  # a light look-ahead limiter at -2.5 dBFS: the raw mix sits near -14 LUFS, so it only shaves the few peaks above it
  ffmpeg -v error -y -i "$TMP/$n-vo-mix.wav" -af "alimiter=limit=0.75:attack=2:release=60:level=disabled" -c:a pcm_s24le "$TMP/$n-vo-lim.wav"
  m=$(ffmpeg -hide_banner -i "$TMP/$n-vo-lim.wav" -af loudnorm=I=-14:TP=-2.0:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
  get() { echo "$m" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
  ffmpeg -v error -y -i "$TMP/$n-vo-lim.wav" -af "loudnorm=I=-14:TP=-2.0:LRA=11:linear=true:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset),aresample=48000" -c:a pcm_s24le "$TMP/$n-vo-norm.wav"
  ffmpeg -v error -y -i "$HERE/$n.mp4" -i "$TMP/$n-vo-norm.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -ar 48000 -shortest -map_metadata -1 -movflags +faststart "$OUT/$n-vo.mp4"
  ffmpeg -v error -y -i "$HERE/$n-4x5.mp4" -i "$TMP/$n-vo-norm.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -ar 48000 -shortest -map_metadata -1 -movflags +faststart "$OUT/$n-vo-4x5.mp4"
  cp "$TMP/$n-vo-raw.mp4" "$TMP/$n-vo-render-video.mp4"   # kept for the picture comparison
  for o in "$OUT/$n-vo.mp4" "$OUT/$n-vo-4x5.mp4"; do
    echo "$(basename "$o"): $(ffprobe -v error -show_entries stream=codec_type,width,height,nb_frames,duration -of csv=p=0 "$o" | tr '\n' ' ') $(du -h "$o" | cut -f1)"
  done
done
