#!/bin/bash
# RGBA PNG sequences from render_all.sh -> alpha video layers for the HyperFrames projects.
# VP9 with alpha (yuva420p) keeps them small enough to commit; the PNG frames stay out of git.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
FRAMES="${FRAMES:-$HERE/frames}"
HF="$HERE/../hf"
enc() { # seq out
  ffmpeg -v error -y -framerate 30 -i "$FRAMES/$1/f%04d.png" -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 0 -crf 14 -row-mt 1 -auto-alt-ref 0 "$2"
  echo "$(basename "$2") $(du -h "$2" | cut -f1)"
}
mkdir -p "$HF/glp1/assets/3d" "$HF/v7ui/assets/3d"
enc cap-lift-smile "$HF/glp1/assets/3d/cap-lift.webm"
enc cap-lift-grin "$HF/v7ui/assets/3d/cap-lift.webm"
for s in cap-pop sprig-pop ringo-pop; do
  enc "$s" "$HF/glp1/assets/3d/$s.webm"
  cp "$HF/glp1/assets/3d/$s.webm" "$HF/v7ui/assets/3d/$s.webm"
done
