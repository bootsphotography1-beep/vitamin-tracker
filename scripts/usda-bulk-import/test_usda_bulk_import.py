"""Tests for usda_bulk_import.py. Unit tests need nothing. The refresh scenarios need a throwaway local Postgres:
start one (for example the supabase/postgres image on a spare port), apply
supabase/migrations/202612120001_usda_barcode_cache.sql, and run with
  USDA_TEST_PG_CONTAINER=<container name> python3 -I scripts/usda-bulk-import/test_usda_bulk_import.py
Without that variable the database scenarios are skipped. Nothing here touches a hosted project."""
import argparse, contextlib, importlib.util, io, json, os, subprocess, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("usda_bulk_import", os.path.join(HERE, "usda_bulk_import.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

PG = os.environ.get("USDA_TEST_PG_CONTAINER")


def item(fdc, desc="Thing", n=None):
    return {"fdcId": fdc, "description": desc, "dataType": "Branded", "gtinUpc": "x", "n": n or {"208": 100, "203": 2}}


def row(gtin, foods, expires="2027-03-01T00:00:00+00:00"):
    return {"gtin": gtin, "foods": json.dumps(foods, separators=(",", ":")), "expires_at": expires}


class UnitTests(unittest.TestCase):
    def test_gtin_normalisation(self):
        self.assertEqual(m.normalize_gtin("016000275287"), "00016000275287")
        self.assertIsNone(m.normalize_gtin("016000275288"))  # bad check digit
        self.assertIsNone(m.normalize_gtin("12345"))

    def test_compact_item_needs_a_macro(self):
        rec = {"fdcId": 1, "description": "A", "foodNutrients": [{"nutrient": {"number": "301"}, "amount": 5}]}
        self.assertIsNone(m.compact_item(rec))
        rec["foodNutrients"].append({"nutrient": {"number": "208"}, "amount": 90})
        self.assertEqual(m.compact_item(rec)["n"], {"301": 5, "208": 90})

    def test_where_clause_by_mode(self):
        r = [row("00000000000017", [item(1)])]
        first = m.batch_sql(r, "2026-10-29T00:00:00+00:00")
        refresh = m.batch_sql(r, "2026-10-29T00:00:00+00:00", refresh=True)
        self.assertIn("where c.not_found or c.fetched_at < excluded.fetched_at", first)
        self.assertIn("c.foods is distinct from excluded.foods", refresh)
        self.assertNotIn("expires_at <", refresh)  # never rewrite a row just to move expires_at

    def test_quotes_are_escaped(self):
        sql = m.batch_sql([row("00000000000017", [item(1, "TRADER JOE'S")])], "2026-10-29T00:00:00+00:00")
        self.assertIn("JOE''S", sql)

    def test_dry_run_makes_no_remote_call(self):
        with tempfile.TemporaryDirectory() as w:
            json.dump({"fetched_at": "2026-10-29T00:00:00+00:00"}, open(f"{w}/meta.json", "w"))
            with open(f"{w}/rows.ndjson", "w") as f:
                for i in range(5):
                    f.write(json.dumps(row(f"0000000000000{i}", [item(i + 1)])) + "\n")
            def boom(*a, **k): raise AssertionError("remote call in dry run")
            m.run_sql, m.run_vacuum, m.measure_db = boom, boom, boom
            args = argparse.Namespace(work=w, project_ref="x", batch=2, pilot=False, pilot_batches=5, base_bytes=0,
                                      stop_bytes=450_000_000, stop_projected_bytes=470_000_000, refresh=True,
                                      dry_run=True, vacuum_every=50, refresh_stop_bytes=440_000_000)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(m.cmd_load(args), 0)
            self.assertIn('"remote_calls": 0', out.getvalue())
            self.assertIn('"stop_bytes": 440000000', out.getvalue())
            self.assertFalse(os.path.exists(f"{w}/checkpoint-refresh.json"))


@unittest.skipUnless(PG, "set USDA_TEST_PG_CONTAINER to a local Postgres container")
class RefreshAgainstLocalPostgres(unittest.TestCase):
    def psql(self, sql):
        p = subprocess.run(["docker", "exec", "-i", PG, "psql", "-U", "postgres", "-At", "-F", "|", "-v", "ON_ERROR_STOP=1"],
                           input=sql, capture_output=True, text=True)
        if p.returncode: raise RuntimeError(p.stderr[-300:])
        return [l for l in p.stdout.strip().splitlines() if l and not l.startswith(("WITH", "INSERT", "VACUUM"))]

    def setUp(self):
        self.psql("truncate public.usda_barcode_cache;")
        def run_sql(ref, path):
            self.calls.append("sql")
            if self.fail_after is not None and self.calls.count("sql") > self.fail_after: raise RuntimeError("transport")
            ins, upd, db, n = self.psql(open(path).read())[-1].split("|")
            return {"inserted": ins, "updated": upd, "db_bytes": self.db_override or db, "table_rows": n}
        def run_vacuum(ref, w):
            self.calls.append("vacuum"); self.psql("vacuum public.usda_barcode_cache;"); return True
        def measure(ref, w): return int(self.db_override or self.psql("select pg_database_size(current_database());")[-1])
        self.calls, self.fail_after, self.db_override = [], None, None
        m.run_sql, m.run_vacuum, m.measure_db = run_sql, run_vacuum, measure
        self.w = tempfile.mkdtemp()

    def write(self, rows, fetched):
        json.dump({"fetched_at": fetched}, open(f"{self.w}/meta.json", "w"))
        with open(f"{self.w}/rows.ndjson", "w") as f:
            for r in rows: f.write(json.dumps(r) + "\n")

    def load(self, refresh=True, batch=2, vacuum_every=50, stop=440_000_000):
        a = argparse.Namespace(work=self.w, project_ref="x", batch=batch, pilot=False, pilot_batches=5, base_bytes=0,
                               stop_bytes=450_000_000, stop_projected_bytes=10**12, refresh=refresh, dry_run=False,
                               vacuum_every=vacuum_every, refresh_stop_bytes=stop)
        with contextlib.redirect_stdout(io.StringIO()):
            return m.cmd_load(a)

    def state(self):
        return {r.split("|")[0]: r.split("|")[1:] for r in self.psql(
            "select gtin, xmin, source, expires_at::text, foods->0->>'description' from public.usda_barcode_cache order by gtin;")}

    G = [f"0000000000{i:04d}" for i in (17, 25, 33, 41, 59)]  # not check-digit-valid; the table only checks the shape

    def rows(self, **over):
        return [row(g, [item(i + 1, over.get(g, f"Item {i}"))], expires=f"2027-02-0{i + 1}T00:00:00+00:00") for i, g in enumerate(self.G)]

    def test_unchanged_rows_are_not_rewritten_and_changed_rows_are(self):
        self.write(self.rows(), "2026-10-29T00:00:00+00:00")
        self.assertEqual(self.load(refresh=False), 0)
        before = self.state()
        self.assertEqual(len(before), 5)
        # Same data again (same release): nothing is written.
        os.remove(f"{self.w}/checkpoint.json")
        self.assertEqual(self.load(refresh=True), 0)
        self.assertEqual(self.state(), before)
        # New release: two products changed, one is new, the others identical but with a LATER expires_at.
        rows = self.rows(**{self.G[0]: "Changed zero", self.G[3]: "Changed three"})
        for r in rows: r["expires_at"] = "2027-09-09T00:00:00+00:00"
        rows.append(row("00000000009999", [item(99, "Brand new")], "2027-09-09T00:00:00+00:00"))
        self.write(rows, "2027-04-20T00:00:00+00:00")
        os.remove(f"{self.w}/checkpoint-refresh.json")
        self.assertEqual(self.load(refresh=True), 0)
        after = self.state()
        self.assertEqual(len(after), 6)
        for g in (self.G[1], self.G[2], self.G[4]):  # unchanged: same tuple, same expires_at (not moved)
            self.assertEqual(after[g], before[g])
        for g in (self.G[0], self.G[3]):
            self.assertNotEqual(after[g][0], before[g][0])  # xmin moved: rewritten
        self.assertEqual(after[self.G[0]][3], "Changed zero")
        self.assertEqual(after["00000000009999"][3], "Brand new")

    def test_fresher_live_row_is_kept_and_not_found_is_replaced(self):
        self.psql(f"""insert into public.usda_barcode_cache (gtin, foods, source, not_found, fetched_at, expires_at) values
          ('{self.G[0]}', '[{{"fdcId":7,"description":"Live fresher","n":{{"208":1}}}}]'::jsonb, 'usda', false, '2027-05-01', '2027-06-01'),
          ('{self.G[1]}', null, 'usda', true, '2027-05-01', '2027-05-02');""")
        self.write(self.rows(), "2027-04-20T00:00:00+00:00")
        self.assertEqual(self.load(refresh=True), 0)
        s = self.state()
        self.assertEqual(s[self.G[0]][3], "Live fresher")
        self.assertEqual(s[self.G[1]][1], "usda-bulk")

    def test_vacuum_every_n_batches(self):
        self.write(self.rows(), "2026-10-29T00:00:00+00:00")
        self.assertEqual(self.load(refresh=True, batch=1, vacuum_every=2), 0)
        self.assertEqual(self.calls.count("vacuum"), 2)  # after batches 2 and 4

    def test_resume_from_checkpoint(self):
        self.write(self.rows(), "2026-10-29T00:00:00+00:00")
        self.fail_after = 2
        with self.assertRaises(RuntimeError):
            self.load(refresh=True, batch=1)
        ck = json.load(open(f"{self.w}/checkpoint-refresh.json"))
        self.assertEqual(ck["next_batch"], 2)
        self.fail_after = None
        self.assertEqual(self.load(refresh=True, batch=1), 0)
        self.assertEqual(len(self.state()), 5)
        self.assertEqual(json.load(open(f"{self.w}/checkpoint-refresh.json"))["next_batch"], 5)

    def test_hard_stop_at_the_limit(self):
        self.write(self.rows(), "2026-10-29T00:00:00+00:00")
        self.db_override = 441_000_000
        self.assertEqual(self.load(refresh=True, batch=1, stop=440_000_000), 3)
        self.assertEqual(len(self.state()), 1)  # stopped after the first batch


if __name__ == "__main__":
    unittest.main()
