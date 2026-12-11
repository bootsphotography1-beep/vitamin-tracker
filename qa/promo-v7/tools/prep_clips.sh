#!/bin/bash
# Cuts every simulator clip the two promos use from the other threads' QA folders.
# Two modes, chosen per source after measuring repeated frames (tools/framediff.py):
#  blend  - onboarding clips: a steady 60 fps with no repeats in motion. 60 -> 30 fps with a 180 degree shutter:
#           each output frame averages two adjacent 60 fps frames (tmix=2, keep even).
#  dedupe - simulator-recorder clips (run 7, run 8, splash): about one frame in three repeats during fast motion
#           (the recorder presents 40-60 distinct frames a second), which reads as judder. mpdecimate drops the repeats
#           but keeps each frame's own timestamp, then fps=30 samples the nearest real frame. Frames stay sharp:
#           blending or motion-interpolating these flings made doubled and stacked ghost copies.
# tpad clones the first or last frame where the film holds a screen before or after the recorded motion.
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
W="${WORKTREES:-/Users/fin/.t3/worktrees/vitamin-tracker}"
O="$W/t3-onboarding-motion-8711d66b6aba3430/qa/onboarding-motion"   # t3/onboarding-motion @ 36df4b47
SP="$W/t3-splash-motion-aa27fd6a85826dbb/qa/splash-motion"          # t3/splash-motion @ c0e82905 (run 6)
M="$W/t3-mascot-motion-731b93ccbbeb502b/qa/mascot-motion"           # t3/mascot-motion @ 440ea9f9 (run 8 clean, run 7 close-up)
A="$HERE/hf/glp1/assets"; B="$HERE/hf/v7ui/assets"
mkdir -p "$A" "$B"
cut() { # src start end out pad_start pad_end mode
  local f="tmix=frames=2:weights=1 1,select=not(mod(n\,2)),setpts=N/30/TB"
  [ "${7:-blend}" = dedupe ] && f="mpdecimate=hi=64*2:lo=64:frac=0.1,fps=30:round=near,setpts=N/30/TB"
  f="$f,tpad=start_duration=${5:-0}:start_mode=clone:stop_duration=${6:-0}:stop_mode=clone,format=yuv420p"
  ffmpeg -v error -y -ss "$2" -to "$3" -i "$1" -vf "$f" -r 30 -an -c:v libx264 -crf 12 -preset slow "$4"
  echo "$(basename "$4") $(ffprobe -v error -select_streams v -show_entries stream=width,height,nb_frames -of csv=p=0 "$4")"
}
# GLP-1 film
cut "$O/01-buddy-to-glp1-light.mov"     0    1.6  "$A/a1-glp1-question.mp4" 0.35 1.2   # buddy pick -> GLP-1 question (nothing selected)
cut "$O/03-glp1-to-welcome-light.mov"   0.9  4.6  "$A/a2-welcome-28.mp4"     0    0.5   # Welcome ring counts to 28 (after the answer has left)
cut "$M/run8/scroll-clean-60fps.mp4"    5.45 7.75 "$A/a3-today-top.mp4"      0    1.6  dedupe  # Today top, score 63, face in the header
# v7 UI film
cut "$SP/sprig-light.mov"               0    1.07 "$B/b1-splash-sprig.mp4"   0.3  1.6  dedupe  # Sprig splash and iris; ends on the empty perch (1.0-1.07 s), before the header buddy fades in and after the iris edge clears the greeting
cut "$O/01-buddy-to-glp1-light.mov"     0    1.0  "$B/b2-pick-buddy.mp4"     0.85 1.4   # buddy chooser, shared-element flight
cut "$O/09-activity-to-building-dark.mov" 2.2 5.0 "$B/b3-building-dark.mp4"  0    0.8   # Building your day, dark
cut "$M/run8/scroll-clean-60fps.mp4"    0.3  2.3  "$B/b4-today-fling.mp4"    0.6  0.95 dedupe  # top of Today, then a fling down: the face rides with the content (no QA fixture rows yet)
cut "$M/run7/face-reaction-closeup-60fps.mp4" 7.9 11.4 "$B/b5-face-closeup.mp4" 0 0.8 dedupe  # face reactions, gold-ring moment
