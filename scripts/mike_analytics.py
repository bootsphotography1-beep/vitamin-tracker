"""One-off operator tool for Mike. Python 3.11+, standard library only.

POSTHOG_PERSONAL_API_KEY and SUPABASE_SERVICE_ROLE_KEY are process environment
variables, never command arguments. Use 'backfill' first, then 'backfill --apply'.
'dashboards' validates all queries, '--apply' also creates missing dashboards/tiles.
No profile, account, event, API error body or credential is logged.
"""
import argparse
from collections import Counter
from datetime import datetime, timezone
import json
import os
import sys
from time import sleep
from urllib.error import HTTPError
from urllib.request import Request, build_opener, HTTPRedirectHandler

PH = "https://us.posthog.com/api/projects/649079/"
SB = "https://lunogrxfxqgvblyarchc.supabase.co/"
SOURCES = {"grandfathered", "manual", "revenuecat"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def api(path, payload=None, *, supabase=False):
    token = os.environ["SUPABASE_SERVICE_ROLE_KEY" if supabase else "POSTHOG_PERSONAL_API_KEY"].strip()
    headers = {"Content-Type": "application/json"}
    if supabase:
        headers["apikey"] = token
    if not supabase or not token.startswith("sb_secret_"):
        headers["Authorization"] = "Bearer " + token
    request = Request((SB if supabase else PH) + path,
                      None if payload is None else json.dumps(payload).encode(), headers)
    for attempt in range(4):
        try:
            with build_opener(NoRedirect).open(request, timeout=60) as response:
                return json.loads(response.read() or b"{}")
        except HTTPError as error:
            if error.code != 429 or attempt == 3:
                raise
            sleep(min(60, int(error.headers.get("Retry-After", "10"))))


def pages(resource):
    offset = 0
    while True:
        page = api(f"{resource}/?limit=100&offset={offset}")
        yield from page["results"]
        if not page.get("next"):
            return
        if not page["results"]:
            raise ValueError("Invalid pagination")
        offset += len(page["results"])


def accounts():
    # Anonymous install IDs are also UUIDs. Match against actual Auth IDs,
    # including accounts with no entitlement row. Retain only the IDs.
    ids = set()
    page = 1
    while True:
        users = api(f"auth/v1/admin/users?page={page}&per_page=100", supabase=True)["users"]
        if not users:
            break
        previous = len(ids)
        ids.update(user["id"] for user in users)
        if len(ids) == previous:
            raise ValueError("Repeated page")
        page += 1
    return ids


def entitlements():
    rows = []
    while True:
        batch = api("rest/v1/user_entitlements?select=user_id,source,expires_at"
                    "&entitlement_id=eq.mike_pro&status=eq.active&order=user_id"
                    f"&offset={len(rows)}&limit=500", supabase=True)
        if not batch:
            return rows
        rows.extend(batch)


def plan_backfill(persons, ids, rows, now):
    grants = {}
    for row in rows:
        if row["source"] not in SOURCES:
            raise ValueError("Unexpected grant")
        if row["expires_at"] and datetime.fromisoformat(row["expires_at"]) <= now:
            continue
        grants[row["user_id"]] = row["source"]
    if not ids or not grants.keys() & ids:
        raise ValueError("No verified grants")
    counts = Counter(active_grants=len(grants), matched=0, pro=0, free=0,
                     grandfathered=0, unchanged=0, changes=0, skipped=0)
    changes = []
    seen = set()
    for person in persons:
        matches = ids.intersection(person["distinct_ids"])
        if not matches:
            counts["skipped"] += 1
            continue
        if len(matches) != 1 or seen.intersection(matches):
            raise ValueError("Ambiguous account match")
        seen.update(matches)
        source = grants.get(matches.pop(), "none")
        premium = source != "none"
        counts["matched"] += 1
        counts["pro" if premium else "free"] += 1
        counts["grandfathered"] += int(source == "grandfathered")
        old = person["properties"] or {}
        if old.get("is_premium") is premium and old.get("entitlement_source") == source:
            counts["unchanged"] += 1
            continue
        changes.append((person["uuid"], {"is_premium": premium, "entitlement_source": source}))
    counts["changes"] = len(changes)
    if not counts["grandfathered"]:
        raise ValueError("No matching founding grants")
    return counts, changes


def backfill(apply):
    ids, rows = accounts(), entitlements()
    counts, changes = plan_backfill(pages("persons"), ids, rows, datetime.now(timezone.utc))
    print(json.dumps(counts, sort_keys=True), flush=True)
    if apply:
        accepted = 0
        try:
            for uuid, properties in changes:
                api(f"persons/{uuid}/update_property/", {"properties": properties})
                accepted += 1
        finally:
            print(json.dumps({"accepted": accepted}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=["backfill", "dashboards"])
    parser.add_argument("--apply", action="store_true")
    options = parser.parse_args()
    required = ["POSTHOG_PERSONAL_API_KEY"]
    if options.task == "backfill":
        required.append("SUPABASE_SERVICE_ROLE_KEY")
    if any(not os.environ.get(key, "").strip() for key in required):
        sys.exit("API credentials unavailable. No requests sent.")
    if options.task == "backfill":
        backfill(options.apply)
    else:
        from mike_dashboards import publish
        publish(api, pages, options.apply)


if __name__ == "__main__":
    try:
        main()
    except HTTPError as error:
        sys.exit(f"API request failed (HTTP {error.code}). Response withheld.")
    except Exception as error:
        sys.exit(f"Stopped ({type(error).__name__}). Check access and input data.")
