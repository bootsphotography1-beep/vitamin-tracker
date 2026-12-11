#!/bin/zsh
# usage: seed.sh <cap|sprig|ringo|none>
SIM=D4E41784-F70E-4397-BD33-5C8D33E1A488; BID=com.bootsphotography.Mike
SP=${SPLASH_QA_WORK:-/tmp/splash-qa}
/Users/fin/.t3/userdata/device/targets/t3-84dfc16dce954b3e7064ee0b/agent-device close >/dev/null 2>&1; xcrun simctl terminate $SIM $BID 2>/dev/null; sleep 2
C=$(xcrun simctl get_app_container $SIM $BID data)
DB=$(find $C/Library/WebKit -name localstorage.sqlite3 | head -1)
rm -f $DB-wal $DB-shm
sed "s/\"buddy\":\"cap\"/\"buddy\":\"$1\"/; s#^c = sqlite3.connect(db)#c = sqlite3.connect(db); c.execute('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL ON CONFLICT FAIL)')#" $REPO/qa/sim-seed.py > $SP/seed-$1.py
python3 -I $SP/seed-$1.py $DB | cut -c1-200
