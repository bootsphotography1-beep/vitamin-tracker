#!/bin/bash
# Renders every Blender sequence the two promos use. Frames go to $FRAMES (default ./frames, not committed);
# encode.sh turns them into the alpha WebM files the HyperFrames projects read.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
FRAMES="${FRAMES:-$HERE/frames}"
B="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
# The lifts use the expression the screen face shows at the lift frame: smile (GLP-1 film, run 8) and grin (v7 film, run 7).
for job in "cap lift smile" "cap lift grin" "cap pop" "sprig pop" "ringo pop"; do
  set -- $job
  name="$1-$2${3:+-$3}"
  start=$(date +%s)
  "$B" -b --factory-startup -P "$HERE/faces.py" -- --buddy "$1" --shot "$2" ${3:+--expr "$3"} --out "$FRAMES/$name" > "$FRAMES/$name.log" 2>&1
  echo "$name $(( $(date +%s) - start )) s" | tee -a "$FRAMES/render.log"
done
