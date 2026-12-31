"""Offline scoring of frozen first attempts. No labels enter a model or the USDA lookup."""
import csv
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path
from statistics import mean, median

VARIANTS = ("baseline", "grounded", "scaled")
NUTRIENTS = ("kcal", "protein_g", "carbs_g", "fat_g")
# Conservative aliases, never select a match by weight or calories.
ALIASES = {
    "spinach (raw)": "spinach", "spinach (cooked)": "spinach", "cherry tomatoes": "tomato",
    "mixed greens": "mixed green", "garden salad": "salad", "chicken breast": "chicken",
    "grilled chicken": "chicken", "corn on the cob": "corn", "honeydew melons": "honeydew",
    "white rice": "rice", "roasted potatoes": "potato", "feta cheese": "feta", "steak": "steak",
    "cheese pizza": "pizza", "pepperoni pizza": "pizza", "eggs": "egg", "olive oil": "olive oil",
    "scrambled eggs": "scrambled egg", "egg whites": "egg white", "caesar salad": "caesar salad",
}
SUBS = {"tomatoes": "tomato", "potatoes": "potato", "leaves": "leaf", "veggies": "vegetable",
        "garbanzo beans": "chickpeas", "mayo": "mayonnaise", "mandarin": "orange", "rocket": "arugula"}


def normalize(name):
    s = name.lower().replace("-", " ")
    for k, v in SUBS.items():
        s = re.sub(r"\b" + k + r"\b", v, s)
    return " ".join(re.sub(r"ies$", "y", w) if w.endswith("ies") else re.sub(r"(?<!s)s$", "", w)
                    for w in re.findall(r"[a-z]+", s) if w not in ("fresh", "cooked", "raw"))


def match(items, predictions):
    candidates = []
    for food in items:
        alias = ALIASES.get(food, normalize(food))
        for i, pred in enumerate(predictions):
            name = normalize(pred["name"])
            query = normalize(pred["usda_query"])
            for source in (name, query):
                if not re.search(r"\b" + re.escape(alias) + r"\b", source):
                    continue
                if alias in ("egg", "rice", "potato", "bacon", "onion", "cheese", "chicken", "tomato") and re.search(
                        r"\b(white of egg|egg white|brown rice|sweet potato|turkey bacon|green onion|cheese pizza|chicken salad|tomato sauce)\b", source):
                    continue
                candidates.append((-(source == alias), -len(alias), source != name, food, i))
    paired, used = {}, set()
    for _, _, _, food, i in sorted(candidates):
        if food not in paired and i not in used:
            paired[food] = predictions[i]
            used.add(i)
    return paired, [p for i, p in enumerate(predictions) if i not in used]


def pct(xs, p):
    return sorted(xs)[math.ceil(len(xs)*p)-1]


def metrics(pairs):
    pairs = list(pairs)
    if not pairs:
        return []
    delta = [p-y for y, p in pairs]
    ae = list(map(abs, delta))
    ape = [100*abs(p-y)/y for y, p in pairs if y > 0]
    return [len(delta), mean(delta), mean(ae), pct(ae, .5), pct(ae, .9),
            *([mean(ape), pct(ape, .5), pct(ape, .9)] if ape else [None]*3),
            100*sum(ae)/sum(y for y, _ in pairs) if ape else None]


def money(r):
    u, cached = r["usage"], r["cached"]
    return (.1*(u["inputTokens"]-cached) + .01*cached + .4*u["outputTokens"])/1e6


def held_out(pairs):
    # One ratio per training dish. Exclude all three trials of the scored dish.
    ratios = defaultdict(list)
    for key, y, p in pairs:
        if p:
            ratios[key.split("/")[0]].append(y/p)
    factors = {d: median(v) for d, v in ratios.items()}
    return [(y, p*median(v for d, v in factors.items() if d != key.split("/")[0])) for key, y, p in pairs]


def table(title, headers, rows):
    def fmt(x):
        return f"{x:.2f}" if isinstance(x, float) else str(x) if x is not None else "–"
    return "\n".join(["## " + title, "", "| " + " | ".join(headers) + " |",
                      "|" + "---|"*len(headers), *["| " + " | ".join(map(fmt, row)) + " |" for row in rows], ""])


def write_csv(path, rows):
    with path.open("w", newline="", encoding="utf8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def summarize(out):
    truth = {r["id"]: r for r in json.loads((out/"data/truth.json").read_text())}
    required = {f"{k}/{i}" for k in truth for i in range(1, 4)}
    tables, measures, groups, worst, coverage, latency, foods, detail, item_detail = [], [], [], [], [], [], [], [], []
    reviews, calibration, leakage = [], [], []
    for variant in VARIANTS:
        attempts = [x for x in map(json.loads, (out/f"{variant}.jsonl").read_text().splitlines()) if x.get("usage")]
        assert len(attempts) == len(required) and {r["key"] for r in attempts} == required, variant
        assert all(r["model"] == "gemini-2.5-flash-lite" and abs(money(r)-r["usd"]) < 1e-9 for r in attempts)
        def tile_set(r, main):
            return all(any((not main or i["main"]) and i["estimated_grams"] == g and word in i["name"].lower()
                           for i in r["items"]) for word, g in [("chicken", 167), ("rice", 75), ("egg", 112), ("broccoli", 112)])
        leakage.append([variant, sum(tile_set(r, False) for r in attempts), sum(tile_set(r, True) for r in attempts)])
        plates = defaultdict(list)
        types = defaultdict(list)
        components, matched, sauce, missing, extras, ungrounded, n_pred, empty, flagged = [], [], [], 0, 0, 0, 0, 0, 0
        nutrient = defaultdict(list)
        for r in attempts:
            d = truth[r["key"].split("/")[0]]
            main = [i for i in r.get("items", []) if i["main"]]
            g = sum(i["estimated_grams"] for i in main)
            pair = d["grams"], g
            plates["all"].append(pair)
            plates[d["group"]].append(pair)
            if d["bowl"]:
                plates["bowls/cups"].append(pair)
            if main:
                plates["nonempty"].append(pair)
            elif not r.get("error"):
                empty += 1
            for n in NUTRIENTS:
                nutrient[n].append((d[n], r.get("totals", {}).get(n, 0)))
            n_pred += len(main)
            ungrounded += sum(i["food"] is None for i in main)
            flagged += sum(i.get("portion_uncertain", False) or i["confidence"] < .6 for i in main)
            paired, extra = match(d["items"], main)
            extras += len(extra)
            detail.append(dict(variant=variant, key=r["key"], group=d["group"], bowl=d["bowl"], truth_g=d["grams"],
                               estimated_g=g, error_g=g-d["grams"], ape=100*abs(g-d["grams"])/d["grams"],
                               error=r.get("error"), extras=", ".join(p["name"] for p in extra),
                               **{f"actual_{n}": d[n] for n in NUTRIENTS},
                               **{f"pred_{n}": r.get("totals", {}).get(n, 0) for n in NUTRIENTS}))
            for food, grams in d["items"].items():
                pred = paired.get(food, {})
                p = pred.get("estimated_grams", 0)
                components.append((grams, p))
                types[food].append((grams, p))
                if pred:
                    matched.append((grams, p))
                else:
                    missing += 1
                if re.search(r"oil|sauce|mayonnaise|vinaigrette|dressing|butter|mustard$", food) and food != "mustard greens":
                    sauce.append((grams, p))
                item_detail.append(dict(variant=variant, key=r["key"], food=food, truth_g=grams,
                                        prediction=pred.get("name"), estimated_g=p, error_g=p-grams,
                                        ape=100*abs(p-grams)/grams))
        measures.extend([[variant, name, *metrics(pairs)] for name, pairs in [
            ("item g incl. misses", components), ("matched item g", matched), ("sauce/oil g", sauce),
            ("plate g", plates["all"]), ("nonempty plate g", plates["nonempty"]), *nutrient.items()]])
        pairs = [(x["key"], x["truth_g"], x["estimated_g"]) for x in detail if x["variant"] == variant]
        calibration.append([variant, "LOO plate g", *metrics(held_out(pairs))])
        review = json.loads((out/f"{variant}-review.json").read_text())
        assert {r["key"] for r in review} == required
        for n in ("grams", *NUTRIENTS):
            reviews.append([variant, n, *metrics((truth[r["key"].split("/")[0]][n], r[n]) for r in review
                                                  if r["valid"] and r[n] is not None)])
        groups.extend([[variant, k, *metrics(v)] for k, v in sorted(plates.items()) if k not in ("all", "nonempty")])
        by_type = [[variant, k, *metrics(v)] for k, v in sorted(types.items())]
        foods.extend(by_type)
        worst.extend(sorted([x for x in by_type if x[2] >= 9], key=lambda x: -x[4])[:8])
        errors = sum("error" in r for r in attempts)
        coverage.append([variant, len(attempts), errors, empty, len(matched), missing, extras, n_pred, ungrounded, flagged])
        ms = [r["ms"]/1000 for r in attempts]
        model = [r["modelMs"]/1000 for r in attempts if r["modelMs"]]
        latency.append([variant, mean(ms), median(ms), pct(ms, .9), median(model), pct(model, .9),
                        f"{mean(map(money, attempts)):.6f}", f"{sum(map(money, attempts)):.6f}"])
    header = ["Variant", "Metric", "N", "Bias", "MAE", "P50 AE", "P90 AE", "MAPE %", "P50 APE %", "P90 APE %", "WAPE %"]
    final_review = out/"grounded-final-review.json"
    if final_review.exists():
        final = json.loads(final_review.read_text())
        assert {r["key"] for r in final} == required
        for n in ("grams", *NUTRIENTS):
            reviews.append(["grounded + salad fix", n,
                            *metrics((truth[r["key"].split("/")[0]][n], r[n]) for r in final
                                     if r["valid"] and r[n] is not None)])
    common = set.intersection(*[{(x["key"], x["food"]) for x in item_detail
                                 if x["variant"] == v and x["prediction"]} for v in VARIANTS])
    for variant in VARIANTS:
        measures.append([variant, "same matched items g", *metrics((x["truth_g"], x["estimated_g"])
                         for x in item_detail if x["variant"] == variant and (x["key"], x["food"]) in common)])
    tables.append(table("Errors by endpoint", header, measures))
    tables.append(table("All four reference foods at exact tile weights", ["Variant", "Anywhere", "All selected"], leakage))
    tables.append(table("Scan C review with valid totals only", header, reviews))
    tables.append(table("Offline leave-one-dish-out median correction", header, calibration))
    tables.append(table("Coverage", ["Variant", "Runs", "Invalid", "Empty", "Matched", "Missed", "Extra", "Predicted", "No USDA", "Flagged"], coverage))
    tables.append(table("Cost and seconds per attempted photo", ["Variant", "Mean", "P50", "P90", "Model P50", "Model P90", "USD/photo", "USD total"], latency))
    tables.append(table("Plate grams by stratum", header, groups))
    tables.append(table("Worst ingredients by MAE with at least three dishes", header, worst))
    tables.append(table("Worst plate errors by stratum", ["Variant", "Group", "Dish/run", "Actual g", "Predicted g", "Error g"], [
        [variant, group, v["key"], v["truth_g"], v["estimated_g"], v["error_g"]]
        for variant in VARIANTS for group in sorted({d["group"] for d in detail})
        for v in [max((x for x in detail if x["variant"] == variant and x["group"] == group), key=lambda x: abs(x["error_g"]))]]))
    write_csv(out/"dishes.csv", detail)
    write_csv(out/"items.csv", item_detail)
    write_csv(out/"food-types.csv", [dict(zip(header, row)) for row in foods])
    (out/"tables.md").write_text("\n".join(tables), encoding="utf8")


if __name__ == "__main__":
    summarize(Path(sys.argv[1]))
