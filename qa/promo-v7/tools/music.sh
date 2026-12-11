#!/bin/bash
# Bar-aligned music edits (measured with tools/beats.py). The film's beats sit on the track's beat grid, and a strong
# low-band onset of the track lands on the end card: GLP-1 track 17.76 s -> film 13.93 s; v7 track 18.00 s -> film 13.92 s.
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
edit() { # project offset
  local src="$HERE/hf/$1/.media/audio/bgm/bgm_001.wav" out="$HERE/hf/$1/assets/audio/music.wav"
  mkdir -p "$(dirname "$out")"
  ffmpeg -v error -y -ss "$2" -t 17.0 -i "$src" -af "afade=t=in:d=0.03,afade=t=out:st=16.35:d=0.65,aresample=48000" -ac 2 -c:a pcm_s16le "$out"
  echo "$1 music from $2 s: $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$out") s"
}
edit glp1 3.843   # 103.4 bpm, beat 0.5805 s, phase 0.36 s: film beats fall on 0, 0.58, 1.16 ...
edit v7ui 4.08    # 125 bpm, beat 0.4802 s anchored on the 10.31 s section: film beats at 0.47 + 0.4802 k
