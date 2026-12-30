#!/bin/sh
# check.mjs over every lift, in eight parts at once: sh check.sh <upstream checkout>
cd "$(dirname "$0")" || exit 1
for i in 0 1 2 3 4 5 6 7; do PART=$i/8 node check.mjs "$1" >"${TMPDIR:-/tmp}/check-$i.txt" & done
wait
cat "${TMPDIR:-/tmp}"/check-[0-7].txt | sort
