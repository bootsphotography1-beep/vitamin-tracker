#!/bin/zsh
# usage: addkey.sh <key> <value>  (adds a localStorage key to the sim app's store; run after seed.sh)
SIM=${SIM}; BID=com.bootsphotography.Mike
C=$(xcrun simctl get_app_container $SIM $BID data)
for DB in $(find $C/Library/WebKit -name localstorage.sqlite3); do python3 -I - "$DB" "$1" "$2" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", (sys.argv[2], sys.argv[3].encode("utf-16-le"))); c.commit(); print("added", sys.argv[2])
PY
done
