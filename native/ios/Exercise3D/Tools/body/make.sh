#!/bin/sh
# make.sh <upstream checkout> <MakeHuman data folder> <job folder>
# Makes Mike's body for pack.mjs: <job>/rigs. Both bodies at once, about two minutes. See README.md.
set -e
here=$(cd "$(dirname "$0")" && pwd)
export MIKE_UPSTREAM="$1" MAKEHUMAN="$2" PYTHONDONTWRITEBYTECODE=1
mkdir -p "$3/rigs"; cd "$3"
py() { uv run -q --python 3.13 --with numpy,scipy,pillow python "$@"; }
one() { py "$here/shape.py" $1 && py "$here/weights.py" $1 && py "$here/hand.py" $1 && py "$here/rigs.py" $1 rigs; }
one male & a=$!
one female & b=$!
wait $a; wait $b
py "$here/measure.py"
