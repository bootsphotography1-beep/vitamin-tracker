"""Seed a finished-onboarding account into the Mike app's WebKit localStorage in the iOS Simulator.
usage: python3 qa/sim-seed.py <localstorage.sqlite3>"""
import sqlite3, json, sys
db = sys.argv[1]
DAY = "2026-12-10"
diary = [("b1","breakfast","usda-173904","Rolled oats, dry",28),("b2","breakfast","usda-173944","Banana",118),("b3","breakfast","usda-173424","Egg, hard-boiled",50),("l1","lunch","usda-171477","Chicken breast, roasted",120),("l2","lunch","usda-169704","Brown rice, cooked",150),("l3","lunch","usda-171705","Avocado, raw",50),("s1","snacks","usda-170567","Almonds",28),("s2","snacks","usda-169097","Orange",130)]
CL = "2026-12-01T10:00:00.000Z"
rows = {
 "bloom:v1": {"version":1,"diary":[{"id":i,"date":DAY,"meal":m,"foodId":f,"name":n,"grams":g,"addedAt":k+1} for k,(i,m,f,n,g) in enumerate(diary)],"firstMeal":{"onboarding":{"step":"result","deferred":True,"finished":True,"startedAt":1},"draft":None,"receipt":None}},
 "mike:auth-session:v1": {"accessToken":"local-v7","refreshToken":"local-v7-r","expiresAt":4102444800000,"user":{"id":"11111111-1111-4111-8111-111111111111","email":"qa@example.com","firstName":"Fin","foundingPremiumClaimedAt":CL}},
 "mike:premium-paywall:v1": {"variant":"claim","firstShownAt":CL,"dismissedAt":CL,"claimedAt":CL},
 "mike:favourite-foods:v1": [{"foodId":f,"name":f,"starredAt":100-i} for i,f in enumerate(["usda-173904","usda-173424","usda-171705","usda-173944","usda-169097"])],
 "mike.v7.buddy": {"buddy":"cap","glp1":"no","glp1Schedule":None,"introDone":True,"agentRowDismissed":False},
}
c = sqlite3.connect(db)
for k, v in rows.items():
    c.execute("INSERT OR REPLACE INTO ItemTable(key,value) VALUES(?,?)", (k, json.dumps(v).encode("utf-16-le")))
c.commit()
print(sorted(r[0] for r in c.execute("select key from ItemTable")))
