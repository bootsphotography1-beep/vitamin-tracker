"""Offline checks. Run python3 -B scripts/test_mike_analytics.py."""
import contextlib
from datetime import datetime, timezone
import io
import unittest
from unittest.mock import patch

import mike_analytics as operator
from mike_dashboards import definitions, publish


NOW = datetime(2027, 1, 1, tzinfo=timezone.utc)
GRANT = {"user_id": "founder", "source": "grandfathered", "expires_at": None}
PEOPLE = [
    {"uuid": "first", "distinct_ids": ["anon1", "founder"], "properties": {}},
    {"uuid": "second", "distinct_ids": ["anon2", "expired"], "properties": {"is_premium": True}},
    {"uuid": "third", "distinct_ids": ["new"], "properties": {"is_premium": False, "entitlement_source": "none"}},
    {"uuid": "fourth", "distinct_ids": ["anonymous"], "properties": {}},
]
IDS = {"founder", "expired", "new"}
ROWS = [GRANT, {"user_id": "expired", "source": "manual", "expires_at": NOW.isoformat()}]


class BackfillTests(unittest.TestCase):
    def test_match_actual_users_only_and_skip_correct_profiles(self):
        counts, changes = operator.plan_backfill(PEOPLE, IDS, ROWS, NOW)
        self.assertEqual(counts, dict(active_grants=1, matched=3, pro=1, free=2, grandfathered=1,
                                      unchanged=1, changes=2, skipped=1))
        self.assertEqual(changes, [
            ("first", {"is_premium": True, "entitlement_source": "grandfathered"}),
            ("second", {"is_premium": False, "entitlement_source": "none"}),
        ])

    def test_ambiguous_or_incomplete_data_cannot_trigger_mass_downgrades(self):
        for people, rows in [(PEOPLE, []), (PEOPLE * 2, ROWS),
                             ([{"distinct_ids": ["founder", "expired"]}], ROWS)]:
            with self.assertRaises(ValueError):
                operator.plan_backfill(people, IDS, rows, NOW)

    def test_read_only_preview_and_counts_only_output(self):
        output = io.StringIO()
        with (patch.object(operator, "pages", return_value=PEOPLE),
              patch.object(operator, "accounts", return_value=IDS),
              patch.object(operator, "entitlements", return_value=ROWS),
              patch.object(operator, "api") as api, contextlib.redirect_stdout(output)):
            operator.backfill(False)
            api.assert_not_called()
            operator.backfill(True)
            self.assertEqual(api.call_count, 2)
            for call in api.call_args_list:
                self.assertTrue(call.args[0].endswith("/update_property/"))
                self.assertEqual(set(call.args[1]["properties"]), {"is_premium", "entitlement_source"})
        for line in output.getvalue().splitlines():
            self.assertTrue(all(type(n) is int for n in operator.json.loads(line).values()))


class DashboardTests(unittest.TestCase):
    def test_validate_then_create_then_read_back_without_duplicate_writes(self):
        dashboards = []
        writes = []

        def api(path, data=None):
            if path == "query/":
                return {"results": []}
            if data is None:
                return dashboards[int(path.split("/")[1])]
            writes.append(path)
            if path == "dashboards/":
                board = dict(data, id=len(dashboards), tiles=[])
                dashboards.append(board)
                return board
            self.assertEqual(path, "insights/")
            dashboards[data["dashboards"][0]]["tiles"].append({"insight": data})

        with contextlib.redirect_stdout(io.StringIO()):
            publish(api, lambda _: dashboards, False)
            self.assertEqual(writes, [])
            publish(api, lambda _: dashboards, True)
            publish(api, lambda _: dashboards, True)
        self.assertEqual(writes.count("dashboards/"), len(definitions()))
        self.assertEqual(writes.count("insights/"), sum(map(len, definitions().values())))


if __name__ == "__main__":
    unittest.main()
