#!/bin/zsh
# usage: seed.sh <cap|sprig|ringo|none>
SIM=${SIM}; BID=com.bootsphotography.Mike
SP=${SPLASH_QA_WORK}
${AGENT_DEVICE} close >/dev/null 2>&1; xcrun simctl terminate $SIM $BID 2>/dev/null; sleep 2
C=$(xcrun simctl get_app_container $SIM $BID data)
sed "s/2026-12-10/$(date +%Y-%m-%d)/; s/\"buddy\":\"cap\"/\"buddy\":\"$1\"/; s#^c = sqlite3.connect(db)#c = sqlite3.connect(db); c.execute('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL ON CONFLICT FAIL)'); c.execute('DELETE FROM ItemTable')#" ${REPO}/qa/sim-seed.py > $SP/seed-$1.py
for DB in $(find $C/Library/WebKit -name localstorage.sqlite3); do rm -f $DB-wal $DB-shm; python3 -I $SP/seed-$1.py $DB | cut -c1-80; done
