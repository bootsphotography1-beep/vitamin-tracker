#!/usr/bin/env python3
"""Bulk import of the USDA FoodData Central Branded Foods JSON dataset into public.usda_barcode_cache,
using the compact row shape ("shape B"). Public USDA product data only: no user id, no health data.

  build   stream the dataset, write one sorted NDJSON row per GTIN-14 into a work directory
  load    upsert the rows in batches through the Supabase CLI (`supabase db query --linked`), with a
          checkpoint file, a database-size guard, and nothing that needs a database password
  status  print the checkpoint

`load --refresh` is the in-place refresh for a new release (docs/perf/usda-cache-refresh-plan.md): the same
batched upsert, but a row is rewritten only when its content changed (`foods IS DISTINCT FROM excluded.foods`),
a not-found row becomes a product, and a fresher live row is kept. Unchanged rows are skipped, so nothing is
rewritten just to move `expires_at`. It runs `VACUUM` every 50 batches, hard-stops at 440 MB, keeps its own
checkpoint (`checkpoint-refresh.json`) and resumes from it. `--dry-run` reads only local files, prints the plan and
the first batch statement, and makes no remote call. There is no scheduler: a person starts every run.

Typical use (from the repo root, CLI logged in; no secret is read or printed by this script):
  python3 scripts/usda-bulk-import/usda_bulk_import.py build --json <dataset.json> --work <dir> --release 2026-10-29
  python3 scripts/usda-bulk-import/usda_bulk_import.py load  --work <dir> --project-ref <ref> --pilot
  python3 scripts/usda-bulk-import/usda_bulk_import.py load  --work <dir> --project-ref <ref>

Row shape (matches readCachedItem in supabase/functions/usda-barcode/logic.ts):
  foods = [ {fdcId, description, dataType, brandName?, brandOwner?, gtinUpc, servingSize?, servingSizeUnit?,
             ingredients?, householdServingFullText?, n: {"<USDA nutrient number>": value}} , ... ]
  (the 36 nutrient numbers the app maps; kcal and mcg already, which is what the dataset carries)
"""
import argparse, datetime, json, os, re, subprocess, sys, time

APP_NUMBERS = {"208", "957", "958", "203", "204", "205", "291", "320", "401", "328", "323", "430", "404", "405",
               "406", "415", "435", "418", "410", "416", "301", "305", "304", "303", "309", "306", "307", "312",
               "315", "317", "314", "313", "302", "316", "310", "421"}
MACRO_NUMBERS = {"208", "957", "958", "203", "204", "205"}  # an item needs one of these to be usable in the app
JITTER_SECONDS = 30 * 24 * 3600
EXPIRY_BASE_DAYS = 60  # imported rows expire 60 to 90 days after the import, spread evenly (see docs/perf)


def check_digit_ok(digits):
    total, weight = 0, 3
    for ch in reversed(digits[:-1]):
        total += int(ch) * weight
        weight = 1 if weight == 3 else 3
    return (10 - total % 10) % 10 == int(digits[-1])


def normalize_gtin(raw):
    """Mirror of normalizeCode() in usda-barcode/logic.ts. Returns the 14-digit key or None."""
    if not isinstance(raw, str):
        return None
    digits = re.sub(r"[\s-]", "", raw)
    if not re.fullmatch(r"[0-9]+", digits or "x") or len(digits) not in (8, 12, 13, 14):
        return None
    return digits.zfill(14) if check_digit_ok(digits) else None


def cap(value, n):
    if value is None:
        return None
    value = str(value).strip()
    return value[:n] if value else None


def iter_records(path):
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if not s.startswith('{"foodClass"'):
                continue
            if s.endswith(","):
                s = s[:-1]
            elif s.endswith("]}"):
                s = s[:-2]
            yield json.loads(s)


def mdy(s):
    try:
        return datetime.datetime.strptime(s, "%m/%d/%Y")
    except Exception:
        return datetime.datetime(1900, 1, 1)


def compact_item(rec):
    """Shape B item, or None when the record has no description or no nutrient the app can show."""
    desc = cap(rec.get("description"), 4000)
    fdc_id = rec.get("fdcId")
    if not desc or not isinstance(fdc_id, int) or fdc_id <= 0:
        return None
    n = {}
    for f in rec.get("foodNutrients", []):
        nut = f.get("nutrient") or {}
        num = str(nut.get("number", "")).strip()
        val = f.get("amount")
        if num not in APP_NUMBERS or not isinstance(val, (int, float)) or isinstance(val, bool) or val < 0:
            continue
        n[num] = round(val, 3)
    if not (MACRO_NUMBERS & n.keys()):
        return None
    d = {"fdcId": fdc_id, "description": desc, "dataType": cap(rec.get("dataType"), 40) or "Branded"}
    for key, src, limit in (("brandName", "brandName", 200), ("brandOwner", "brandOwner", 200),
                            ("gtinUpc", "gtinUpc", 32)):
        v = cap(rec.get(src), limit)
        if v:
            d[key] = v
    size = rec.get("servingSize")
    if isinstance(size, (int, float)) and not isinstance(size, bool) and size > 0:
        d["servingSize"] = size
    for key, src, limit in (("servingSizeUnit", "servingSizeUnit", 16), ("ingredients", "ingredients", 4000),
                            ("householdServingFullText", "householdServingFullText", 200)):
        v = cap(rec.get(src), limit)
        if v:
            d[key] = v
    d["n"] = n
    return d


def cmd_build(a):
    os.makedirs(a.work, exist_ok=True)
    t0 = time.time()
    by_gtin, stats = {}, dict(records=0, bad_gtin=0, no_usable_item=0)
    for rec in iter_records(a.json):
        stats["records"] += 1
        g = normalize_gtin(rec.get("gtinUpc"))
        if g is None or int(g) == 0:  # the all-zero code is a placeholder shared by unrelated products
            stats["bad_gtin"] += 1
            continue
        item = compact_item(rec)
        if item is None:
            stats["no_usable_item"] += 1
            continue
        by_gtin.setdefault(g, []).append((mdy(rec.get("modifiedDate", "")), item))
    release = datetime.datetime.strptime(a.release, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    out = os.path.join(a.work, "rows.ndjson")
    total_bytes = 0
    with open(out, "w", encoding="utf-8") as f:
        for g in sorted(by_gtin):
            items = [it for _, it in sorted(by_gtin[g], key=lambda x: x[0], reverse=True)]
            foods = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
            # Spread expiry: 60 to 90 days after the import, by a stable function of the GTIN.
            jitter = int(g) % JITTER_SECONDS
            expires = now + datetime.timedelta(days=EXPIRY_BASE_DAYS, seconds=jitter)
            f.write(json.dumps({"gtin": g, "foods": foods, "expires_at": expires.isoformat()}, ensure_ascii=False) + "\n")
            total_bytes += len(foods.encode("utf-8"))
    meta = dict(stats, gtins=len(by_gtin), foods_json_bytes=total_bytes, release=a.release,
                fetched_at=release.isoformat(), built_at=now.isoformat(), build_seconds=round(time.time() - t0, 1))
    json.dump(meta, open(os.path.join(a.work, "meta.json"), "w"), indent=1)
    print(json.dumps(meta, indent=1))


def sql_literal(s):
    return "'" + s.replace("'", "''") + "'"


def batch_sql(rows, fetched_at, refresh=False):
    values = ",\n".join(
        f"({sql_literal(r['gtin'])},{sql_literal(r['foods'])}::jsonb,'usda-bulk',false,"
        f"{sql_literal(fetched_at)}::timestamptz,{sql_literal(r['expires_at'])}::timestamptz)"
        for r in rows)
    where = ("c.not_found or (c.foods is distinct from excluded.foods and c.fetched_at < excluded.fetched_at)"
             if refresh else "c.not_found or c.fetched_at < excluded.fetched_at")
    # Only replace a row that is a "not found", or older than this data. A fresher live-cached row (source
    # 'usda', fetched from the API after the dataset date) is left alone, and re-running skips every row it
    # already loaded (same fetched_at), so a re-run never rewrites the table or leaves dead rows behind.
    return f"""with up as (
  insert into public.usda_barcode_cache as c (gtin, foods, source, not_found, fetched_at, expires_at)
  values
{values}
  on conflict (gtin) do update
    set foods = excluded.foods, source = excluded.source, not_found = false,
        fetched_at = excluded.fetched_at, expires_at = excluded.expires_at
    where {where}
  returning (xmax = 0) as inserted)
select count(*) filter (where inserted) as inserted, count(*) filter (where not inserted) as updated,
       pg_database_size(current_database()) as db_bytes, (select count(*) from public.usda_barcode_cache) as table_rows
from up;
"""


def run_sql(project_ref, path):
    # One retry for a transient transport error. Safe: a batch that already landed is skipped on the retry
    # (same fetched_at), so a retry never writes a row twice.
    for attempt in (1, 2, 3):
        p = subprocess.run(["supabase", "db", "query", "--linked", "-o", "json", "-f", path],
                           capture_output=True, text=True, timeout=300)
        if p.returncode == 0:
            break
        if attempt == 3:
            raise RuntimeError(f"supabase db query failed (exit {p.returncode}): {p.stderr.strip()[-300:]}")
        time.sleep(5 * attempt)
    text = p.stdout
    start = text.index("{")
    payload, _ = json.JSONDecoder().raw_decode(text[start:])
    return payload["rows"][0]


def measure_db(project_ref, work):
    path = os.path.join(work, "size.sql")
    open(path, "w").write("select pg_database_size(current_database()) as db_bytes;\n")
    return int(run_sql(project_ref, path)["db_bytes"])


def run_vacuum(project_ref, work):
    """Plain VACUUM (never FULL). Returns False when this path refuses it (e.g. wrapped in a transaction)."""
    path = os.path.join(work, "vacuum.sql")
    open(path, "w").write("vacuum public.usda_barcode_cache;\n")
    p = subprocess.run(["supabase", "db", "query", "--linked", "-o", "json", "-f", path],
                       capture_output=True, text=True, timeout=900)
    return p.returncode == 0


def cmd_load(a):
    if a.refresh:
        a.stop_bytes = min(a.stop_bytes, a.refresh_stop_bytes)

    meta = json.load(open(os.path.join(a.work, "meta.json")))
    rows = [json.loads(l) for l in open(os.path.join(a.work, "rows.ndjson"), encoding="utf-8")]
    ck_path = os.path.join(a.work, "checkpoint-refresh.json" if a.refresh else "checkpoint.json")
    ck = json.load(open(ck_path)) if os.path.exists(ck_path) else dict(next_batch=0, inserted=0, updated=0, skipped=0,
                                                                        db_bytes=None, batches=[], started=time.time())
    total_batches = (len(rows) + a.batch - 1) // a.batch
    last = min(total_batches, ck["next_batch"] + a.pilot_batches) if a.pilot else total_batches
    tmp = os.path.join(a.work, "batch.sql")
    if a.dry_run:
        remaining = last - ck["next_batch"]
        print(json.dumps(dict(mode="refresh" if a.refresh else "first-load", rows=len(rows), batch_size=a.batch,
                              batches_total=total_batches, batches_to_run=remaining,
                              vacuum_every=a.vacuum_every if a.refresh else None,
                              vacuums=(remaining // a.vacuum_every if a.refresh else 0),
                              stop_bytes=a.stop_bytes, resume_from_batch=ck["next_batch"], remote_calls=0), indent=1))
        if rows[:1]:
            print("-- first batch statement (first 1 row shown):")
            print(batch_sql(rows[:1], meta["fetched_at"], a.refresh))
        return 0
    t0 = time.time()
    for b in range(ck["next_batch"], last):
        chunk = rows[b * a.batch:(b + 1) * a.batch]
        open(tmp, "w", encoding="utf-8").write(batch_sql(chunk, meta["fetched_at"], a.refresh))
        t1 = time.time()
        res = run_sql(a.project_ref, tmp)
        ins, upd, db = int(res["inserted"]), int(res["updated"]), int(res["db_bytes"])
        ck["inserted"] += ins; ck["updated"] += upd; ck["skipped"] += len(chunk) - ins - upd
        ck["db_bytes"] = db; ck["table_rows"] = int(res["table_rows"]); ck["next_batch"] = b + 1
        ck["batches"] = (ck["batches"] + [[b, round(time.time() - t1, 1), db]])[-5:]
        json.dump(ck, open(ck_path, "w"))
        done_rows = min((b + 1) * a.batch, len(rows))
        per_row = (db - a.base_bytes) / max(ck["inserted"] + ck["updated"], 1)
        projected = db + per_row * (len(rows) - done_rows)
        print(f"batch {b + 1}/{total_batches} ins={ins} upd={upd} {time.time() - t1:.1f}s db={db / 1e6:.1f} MB "
              f"projected_final={projected / 1e6:.1f} MB", flush=True)
        if a.refresh and ((b + 1) % a.vacuum_every == 0 or db > a.stop_bytes):
            ok = run_vacuum(a.project_ref, a.work)
            print("vacuum " + ("ran" if ok else "was refused by this path; relying on autovacuum"), flush=True)
            if ok:
                db = measure_db(a.project_ref, a.work)  # the hard stop looks at the size after the vacuum
                ck["db_bytes"] = db
                json.dump(ck, open(ck_path, "w"))
        if db > a.stop_bytes or (not a.refresh and projected > a.stop_projected_bytes):
            print(f"STOP: database size {db} bytes / projected {int(projected)} bytes is past the guard "
                  f"({a.stop_bytes} / {a.stop_projected_bytes}). Nothing further was written.", flush=True)
            return 3
    print(json.dumps(dict(ck, load_seconds=round(time.time() - t0, 1), total_batches=total_batches), indent=1))
    return 0


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build"); b.add_argument("--json", required=True); b.add_argument("--work", required=True)
    b.add_argument("--release", required=True, help="dataset release date, YYYY-MM-DD (becomes fetched_at)")
    l = sub.add_parser("load"); l.add_argument("--work", required=True); l.add_argument("--project-ref", required=True)
    l.add_argument("--batch", type=int, default=1000); l.add_argument("--pilot", action="store_true")
    l.add_argument("--pilot-batches", type=int, default=5)
    l.add_argument("--base-bytes", type=int, default=14382771, help="database size before any import")
    l.add_argument("--stop-bytes", type=int, default=450_000_000)
    l.add_argument("--stop-projected-bytes", type=int, default=470_000_000)
    l.add_argument("--refresh", action="store_true", help="in-place refresh for a new release (see docstring)")
    l.add_argument("--dry-run", action="store_true", help="plan only: local files, no remote call, no checkpoint")
    l.add_argument("--vacuum-every", type=int, default=50)
    l.add_argument("--refresh-stop-bytes", type=int, default=440_000_000)
    s = sub.add_parser("status"); s.add_argument("--work", required=True)
    a = ap.parse_args()
    if a.cmd == "build": return cmd_build(a)
    if a.cmd == "load": return cmd_load(a)
    print(open(os.path.join(a.work, "checkpoint.json")).read())


if __name__ == "__main__":
    sys.exit(main() or 0)
