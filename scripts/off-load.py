"""Load the ranked output from off-bulk.ts in bounded, restartable batches.

No network or database access without --apply. Use libpq PG* environment settings.
The caller supplies the snapshot date, maximum rows and whole-database budget.
"""
import argparse
from datetime import date
from itertools import islice
from pathlib import Path


def load(args):
    import psycopg

    with psycopg.connect("", autocommit=True) as db, args.file.open("rb") as src:
        def size():
            return db.execute("select pg_database_size(current_database())").fetchone()[0]

        db.execute("set client_encoding = 'UTF8'")
        db.execute("set lock_timeout = '2s'")
        db.execute("create temp table incoming(gtin text primary key, foods jsonb) on commit delete rows")
        count = changed = 0
        before = size()
        while count < args.limit:
            batch = list(islice(src, min(2000, args.limit - count)))
            if not batch:
                break
            # Leave room for the temp batch, indexes and heap growth before starting work.
            if size() + max(8_000_000, 6 * sum(map(len, batch))) > args.budget_mb * 1_000_000:
                print(f"Stopped before budget at {count} processed rows, {changed} changed.")
                return 2
            with db.transaction():
                with db.cursor().copy("copy incoming(gtin,foods) from stdin with (format csv)") as copy:
                    copy.write(b"".join(batch))
                result = db.execute("""
                    insert into public.off_barcode_cache as c (gtin, product, fetched_at, expires_at)
                    select gtin, foods->0, %s::date, current_timestamp + interval '90 days'
                    from incoming
                    on conflict (gtin) do update set product = excluded.product,
                      fetched_at = excluded.fetched_at, expires_at = excluded.expires_at
                    where c.fetched_at < excluded.fetched_at and
                      (c.product is distinct from excluded.product or c.expires_at < now() + interval '14 days')
                """, (args.snapshot,))
                changed += result.rowcount
            count += len(batch)
        print(f"{count} processed, {changed} inserted or refreshed. DB bytes {before} -> {size()}.")
        return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--snapshot", type=date.fromisoformat, required=True)
    parser.add_argument("--limit", type=int, required=True)
    parser.add_argument("--budget-mb", type=int, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.limit < 1 or args.budget_mb < 1 or args.snapshot > date.today():
        parser.error("Choose positive limits and a snapshot date no later than today")
    if not args.apply:
        with args.file.open("rb") as file:
            print(f"Dry run. {sum(1 for _ in islice(file, args.limit))} ranked rows. No connection.")
    else:
        try:
            raise SystemExit(load(args))
        except Exception as exc:
            # Keep connection settings and raw product data out of diagnostics.
            raise SystemExit(f"Load failed ({type(exc).__name__}, SQLSTATE {getattr(exc, 'sqlstate', None)}). "
                             "Earlier batches remain committed. Re-run with the same snapshot.") from None
