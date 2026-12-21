"""Seed Mike's WebKit localStorage in the iOS Simulator for the nutrient nudge screens.

usage: python3 qa/nudge-sim-seed.py <localstorage.sqlite3> [explainer|on|denied-copy] [fire-in-seconds]

Seeds a finished-onboarding account with today's meals plus 7 prior days for the weekly sheet,
and the nudge store:
  explainer  nudges off and the explainer never shown, so opening Today offers it
  on         nudges on, plus a sent note naming magnesium, fiber and vitamin D (id n00000000000000a1)
An optional third argument sets mike:qa:nudge-fire-in-seconds (5..3600) so the planned nudge
fires that many seconds after launch inside the 4-9 PM check-in window. Local QA only.
"""
import datetime as dt
import json
import sqlite3
import sys

db = sys.argv[1]
mode = sys.argv[2] if len(sys.argv) > 2 else "on"
fire_in = sys.argv[3] if len(sys.argv) > 3 else None

today = dt.date.today()
BASE = [
    ("breakfast", "usda-173904", "Rolled oats, dry", 40),
    ("breakfast", "usda-170872", "Milk, low-fat 1%", 250),
    ("breakfast", "usda-173424", "Egg, hard-boiled", 100),
    ("lunch", "usda-171477", "Chicken breast, roasted", 120),
    ("lunch", "usda-169967", "Broccoli, cooked", 100),
    ("lunch", "usda-168462", "Spinach, raw", 30),
    ("snacks", "usda-169097", "Orange", 130),
]
EXTRA = {1: [("snacks", "usda-170567", "Almonds", 30)], 2: [("dinner", "usda-173735", "Black beans, cooked", 150)], 4: [("dinner", "usda-172421", "Lentils, cooked", 150)]}

diary = []
n = 0
for days_ago in range(8):
    date = (today - dt.timedelta(days=days_ago)).isoformat()
    for meal, food, name, grams in BASE + EXTRA.get(days_ago, []):
        n += 1
        diary.append({"id": f"seed-{n}", "date": date, "meal": meal, "foodId": food, "name": name, "grams": grams, "addedAt": n})

CL = "2026-12-01T10:00:00.000Z"
rows = {
    "bloom:v1": {"version": 1, "diary": diary, "preferences": {"diet": "none", "exclusions": []},
                 "firstMeal": {"onboarding": {"step": "result", "deferred": True, "finished": True, "startedAt": 1}, "draft": None, "receipt": None}},
    "mike:auth-session:v1": {"accessToken": "local-v7", "refreshToken": "local-v7-r", "expiresAt": 4102444800000,
                             "user": {"id": "11111111-1111-4111-8111-111111111111", "email": "qa@example.com", "firstName": "Fin", "foundingPremiumClaimedAt": CL}},
    "mike:premium-paywall:v1": {"variant": "claim", "firstShownAt": CL, "dismissedAt": CL, "claimedAt": CL},
    "mike.v7.buddy": {"buddy": "cap", "glp1": "no", "glp1Schedule": None, "introDone": True, "agentRowDismissed": False},
    "mike:nutrients-tutorial-seen:v1": "1",
}

previous = today - dt.timedelta(days=6)
fire = dt.datetime.combine(previous, dt.time(17, 30)).astimezone()
note = {"id": "n00000000000000a1", "kind": "summary", "nutrients": ["magnesium", "fiber", "vitaminD"], "pcts": {},
        "date": previous.isoformat(), "fireAt": int(fire.timestamp() * 1000), "openedAt": None}
if mode == "explainer":
    rows["mike:nutrient-nudges:v1"] = {"version": 1, "settings": {"enabled": False}, "history": {"sent": [], "explainerShownAt": [], "salt": "0123456789abcdef"}}
else:
    rows["mike:nutrient-nudges:v1"] = {"version": 2, "settings": {"enabled": True, "sendTime": "21:00", "nutrients": ["magnesium", "vitaminD", "fiber"]}, "history": {"sent": [note], "explainerShownAt": [], "salt": "0123456789abcdef"}}

c = sqlite3.connect(db)
for k, v in rows.items():
    value = v if isinstance(v, str) else json.dumps(v)
    c.execute("INSERT OR REPLACE INTO ItemTable(key,value) VALUES(?,?)", (k, value.encode("utf-16-le")))
if fire_in:
    c.execute("INSERT OR REPLACE INTO ItemTable(key,value) VALUES(?,?)", ("mike:qa:nudge-fire-in-seconds", str(int(fire_in)).encode("utf-16-le")))
else:
    c.execute("DELETE FROM ItemTable WHERE key = ?", ("mike:qa:nudge-fire-in-seconds",))
c.commit()
print(mode, len(diary), "entries;", sorted(r[0] for r in c.execute("select key from ItemTable")))
