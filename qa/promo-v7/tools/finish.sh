#!/bin/bash
# Renders both HyperFrames projects and finishes the masters:
#   1. hyperframes render (PNG frame extraction for the UI clips, CRF 14, the composition's 180 degree page motion blur)
#   2. two-pass linear loudnorm of the rendered mix to -15 LUFS, true peak -1.5 dBTP
#   3. re-mux (video copied), AAC 256k, no metadata, faststart
#   4. the 1080 x 1350 cut: a centre crop of the 9:16 master (y 290-1640), video re-encoded at CRF 14, audio copied
# usage: tools/finish.sh [glp1|v7ui ...]   (default: both)
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$HERE"; TMP="${TMPDIR:-/tmp}/promo-v7-finish"; mkdir -p "$TMP"
films="$*"; [ -z "$films" ] && films="glp1 v7ui"   # macOS bash 3.2: no associative arrays
for f in $films; do
  case "$f" in glp1) n=glp1-promo ;; v7ui) n=v7-ui-promo ;; *) echo "unknown film $f"; exit 1 ;; esac
  echo "== $f -> $n"
  ( cd "$HERE/hf/$f" && nice -n 10 npx -y hyperframes@0.10.4 render --workers "${WORKERS:-2}" --quality delivery --crf 14 --fps 30 --video-frame-format png --output "$TMP/$n-raw.mp4" )
  ffmpeg -v error -y -i "$TMP/$n-raw.mp4" -vn -ac 2 -ar 48000 -c:a pcm_s24le "$TMP/$n-mix.wav"
  m=$(ffmpeg -hide_banner -i "$TMP/$n-mix.wav" -af loudnorm=I=-15:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
  get() { echo "$m" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
  ffmpeg -v error -y -i "$TMP/$n-mix.wav" -af "loudnorm=I=-15:TP=-1.5:LRA=11:linear=true:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset),aresample=48000" -c:a pcm_s24le "$TMP/$n-mix-norm.wav"
  ffmpeg -v error -y -i "$TMP/$n-raw.mp4" -i "$TMP/$n-mix-norm.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -ar 48000 -shortest -map_metadata -1 -movflags +faststart "$OUT/$n.mp4"
  ffmpeg -v error -y -i "$OUT/$n.mp4" -vf "crop=1080:1350:0:290" -c:v libx264 -crf 14 -preset slow -pix_fmt yuv420p -c:a copy -map_metadata -1 -movflags +faststart "$OUT/$n-4x5.mp4"
  for o in "$OUT/$n.mp4" "$OUT/$n-4x5.mp4"; do
    echo "$(basename "$o"): $(ffprobe -v error -show_entries stream=codec_type,width,height,nb_frames,duration -of csv=p=0 "$o" | tr '\n' ' ') $(du -h "$o" | cut -f1)"
  done
done
