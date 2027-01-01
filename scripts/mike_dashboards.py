"""Create-only PostHog dashboard definitions for mike_analytics.py."""
import json

DAYS = {"date_from": "-30d"}
SCOPE = "properties.app_name = 'mike' AND timestamp >= now() - INTERVAL 30 DAY"
PLAN = """multiIf(toString(person.properties.is_premium) IN ('true','1'), 'Pro',
                  toString(person.properties.is_premium) IN ('false','0'), 'Free',
                  'Unclassified')"""
BUILD = "coalesce(nullIf(toString(properties.$app_build), ''), 'Unrecorded')"
SEGMENTS = f"{PLAN} AS plan, {BUILD} AS build"
FIRST_RUN = "coalesce(toString(properties.from_you), 'false') NOT IN ('true','1')"
DESCRIPTION = (
    "Mike app only. Last 30 days. Plan is the current person property. "
    "Unclassified includes guests and missing profiles. Unrecorded covers older builds. "
    "Unique people can use multiple builds. Use overall totals instead of adding segment counts."
)


def table(sql):
    return {"kind": "DataTableNode", "source": {"kind": "HogQLQuery", "query": sql.strip()}}


def event(name, **fields):
    return {"kind": "EventsNode", "event": name, **fields}


def funnel(steps, *, breakdown=None):
    series = []
    for step in steps:
        filters = [{"type": "event", "key": "from_you", "operator": "is_not", "value": ["true"]}]
        if step != "completed":
            filters.append({"type": "event", "key": "step", "operator": "exact", "value": [step]})
        series.append(event("onboarding_completed" if step == "completed" else "onboarding_step_viewed",
                            custom_name=step, properties=filters))
    source = {
        "kind": "FunnelsQuery", "dateRange": DAYS, "series": series,
        "properties": [{"type": "event", "key": "app_name", "operator": "exact", "value": ["mike"]}],
        "funnelsFilter": {"funnelWindowInterval": 7, "funnelWindowIntervalUnit": "day"},
    }
    if breakdown:
        source["breakdownFilter"] = {"breakdown_type": breakdown[0], "breakdown": breakdown[1]}
    return {"kind": "InsightVizNode", "source": source}


def definitions():
    main = ["welcome", "add_food", "result", "completed"]
    setup = ["result", "about", "height", "goal", "targets_reveal", "account"]
    onboarding = {
        "First meal and completion · unique people": funnel(main),
        "First meal and completion · current Pro status": funnel(main, breakdown=("person", "is_premium")),
        "First meal and completion · build": funnel(main, breakdown=("event", "$app_build")),
        "Optional targets setup · unique people": funnel(setup),
        "All named steps · reach by plan and build": table(f"""
            SELECT properties.step AS step_name, {SEGMENTS}, uniqExact(person_id) AS people
            FROM events WHERE {SCOPE} AND event = 'onboarding_step_viewed' AND {FIRST_RUN}
            GROUP BY step_name, plan, build ORDER BY people DESC LIMIT 500
        """),
        "Last step without completion · one row per segment": table(f"""
            SELECT last_step, plan, build, count() AS people FROM (
                SELECT person_id, argMaxIf(properties.step, timestamp, event = 'onboarding_step_viewed') AS last_step,
                       argMax({PLAN}, timestamp) AS plan, argMax({BUILD}, timestamp) AS build
                FROM events WHERE {SCOPE} AND {FIRST_RUN}
                  AND event IN ('onboarding_step_viewed', 'onboarding_completed')
                GROUP BY person_id HAVING countIf(event = 'onboarding_completed') = 0
            ) GROUP BY last_step, plan, build ORDER BY people DESC LIMIT 500
        """),
    }
    usage = {
        "Daily and rolling weekly active people": {
            "kind": "InsightVizNode", "source": {
                "kind": "TrendsQuery", "dateRange": DAYS, "interval": "day",
                "series": [event("app_foregrounded", math=math, custom_name=label)
                           for math, label in [("dau", "DAU"), ("weekly_active", "WAU")]],
                "trendsFilter": {"display": "ActionsLineGraph"},
                "properties": [{"type": "event", "key": "app_name", "operator": "exact", "value": ["mike"]}],
            },
        },
        "Foreground minutes per person per day · overall": table(f"""
            SELECT toDate(timestamp) AS day, uniqExact(person_id) AS people,
                   round(sum(toFloat64OrZero(toString(properties.foreground_seconds))) / 60 / uniqExact(person_id), 2)
                     AS minutes_per_person
            FROM events WHERE {SCOPE} AND event = 'app_backgrounded'
            GROUP BY day ORDER BY day DESC
        """),
        "Daily foreground minutes and people · by plan and build": table(f"""
            SELECT toDate(timestamp) AS day, {SEGMENTS}, uniqExact(person_id) AS people,
                   round(sum(toFloat64OrZero(toString(properties.foreground_seconds))) / 60 / uniqExact(person_id), 2)
                     AS minutes_per_person,
                   countIf(toString(properties.recovered) IN ('true','1')) AS recovered_visits
            FROM events WHERE {SCOPE} AND event = 'app_backgrounded'
            GROUP BY day, plan, build ORDER BY day DESC, people DESC LIMIT 500
        """),
        "Time per screen · by plan and build": table(f"""
            SELECT properties.screen AS screen_name, {SEGMENTS}, uniqExact(person_id) AS people,
                   round(sum(toFloat64OrZero(toString(properties.seconds))) / 60, 2) AS total_minutes,
                   round(avg(toFloat64OrZero(toString(properties.seconds))), 1) AS seconds_per_view
            FROM events WHERE {SCOPE} AND event = 'screen_exited'
            GROUP BY screen_name, plan, build ORDER BY total_minutes DESC LIMIT 500
        """),
        "Top actions · by plan and build": table(f"""
            SELECT event AS action_name, {SEGMENTS}, uniqExact(person_id) AS people, count() AS actions
            FROM events WHERE {SCOPE} AND NOT startsWith(event, '$')
              AND event NOT IN ('app_backgrounded','app_foregrounded','app_opened','app_startup_timed',
                'session_started','screen_exited','tab_viewed','onboarding_started','onboarding_step_viewed',
                'entitlement_changed','apple_watch_synced')
            GROUP BY action_name, plan, build ORDER BY people DESC, actions DESC LIMIT 500
        """),
        "Top screens · by plan and build": table(f"""
            SELECT properties.screen AS screen_name, {SEGMENTS}, uniqExact(person_id) AS people, count() AS views
            FROM events WHERE {SCOPE} AND event = '$pageview' AND properties.screen IS NOT NULL
            GROUP BY screen_name, plan, build ORDER BY people DESC, views DESC LIMIT 500
        """),
    }
    # DAU and WAU each deduplicate within the requested window. Never sum daily
    # counts to calculate WAU, or sum builds to calculate the overall audience.
    overall = usage["Daily and rolling weekly active people"]
    for label, kind, key in [("current Pro status", "person", "is_premium"),
                             ("build", "event", "$app_build")]:
        usage[f"DAU and WAU · by {label}"] = {
            "kind": "InsightVizNode",
            "source": {**overall["source"], "breakdownFilter": {"breakdown_type": kind, "breakdown": key}},
        }
    return {"Mike · Onboarding drop-off": onboarding, "Mike · Engagement and active people": usage}


def publish(api, pages, apply):
    boards = definitions()
    for tiles in boards.values():
        for query in tiles.values():
            response = api("query/", {"query": query["source"], "refresh": "force_blocking"})
            if response.get("error") or "results" not in response:
                raise ValueError("Query did not complete")
    print(json.dumps({"validated": sum(map(len, boards.values()))}))
    if not apply:
        return
    existing = {board["name"]: board for board in pages("dashboards")}
    for name, tiles in boards.items():
        board = existing.get(name)
        if board and board.get("description") != DESCRIPTION:
            raise ValueError("Unrelated dashboard with same name")
        if not board:
            board = api("dashboards/", {"name": name, "description": DESCRIPTION})
        board_id = board["id"]
        path = f"dashboards/{board_id}/"

        def names():
            return {(tile.get("insight") or {}).get("name") for tile in api(path)["tiles"]}

        present = names()
        for title, query in tiles.items():
            if title not in present:
                api("insights/", {"name": title, "dashboards": [board_id], "query": query})
        if set(tiles) - names():
            raise ValueError("Dashboard readback failed")
        print(json.dumps({"dashboard": board_id, "verified_tiles": len(tiles)}))
