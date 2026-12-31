"""uv run --with pillow==13.0.0 python bench/weighed/prepare.py OUT
Nutrition5k (Thames et al., CC BY 4.0). Square RGB crops only, no depth or labels in JPEG.
"""
import csv
import hashlib
import io
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

from PIL import Image, ImageDraw, ImageOps

ROOT = "https://storage.googleapis.com/nutrition5k_dataset/nutrition5k_dataset/"
OUT = Path(sys.argv[1])
OUT.mkdir(exist_ok=True, parents=True)
REFS = (1566328724, 1558549605, 1563555072, 1558724723)
# Visual audit of the RGB contact sheet, independent of predictions. Includes cups.
BOWLS = {1558544663, 1567785739, 1558114145, 1557862345, 1558376938, 1558113430,
         1565810969, 1562617703, 1558376306, 1558375667, 1557862738, 1563389548,
         1563897047, 1564427406, 1558461607, 1566501594}
SAUCE = re.compile(r"oil|sauce|mayonnaise|vinaigrette|dressing|butter|mustard")


def download(name, remote):
    path = OUT / name
    if not path.exists():
        for i in range(4):
            try:
                with urlopen(ROOT + remote, timeout=45) as resp:
                    raw = resp.read()
                path.write_bytes(raw)
                break
            except OSError:
                if i == 3:
                    raise
    return path.read_bytes()


def candidates():
    test = set(download("test.txt", "dish_ids/splits/depth_test_ids.txt").decode().split())
    for cafe in [1, 2]:
        data = download(f"cafe{cafe}.csv", f"metadata/dish_metadata_cafe{cafe}.csv")
        for r in csv.reader(io.StringIO(data.decode())):
            if r[0] not in test or "deprecated" in r or any(abs(int(r[0][5:])-t) < 180 for t in REFS):
                continue
            items = {}
            for name, grams in zip(r[7::7], r[8::7]):
                items[name] = items.get(name, 0) + float(grams)
            kcal, grams, fat, carbs, protein = map(float, r[1:6])
            if min(items.values()) <= 0 or abs(sum(items.values())-grams) > 1 or grams < 10:
                continue
            # Omit the single-food rows used to compute the gateway's four prompt medians.
            if len(items) == 1 and set(items) & {"apple", "berries", "scrambled eggs", "cherry tomatoes"}:
                continue
            yield dict(id=r[0], grams=grams, kcal=kcal, protein_g=protein, fat_g=fat,
                       carbs_g=carbs, items=items, cafe=cafe)


def select():
    pool = sorted(candidates(), key=lambda d: hashlib.sha256(d["id"].encode()).digest())
    chosen = []
    for group, eligible, n in [
        ("oatmeal", lambda d: "oatmeal" in d["items"], 5),
        ("sauces", lambda d: any(SAUCE.search(k) and v >= 5 for k, v in d["items"].items()), 23),
        ("single-small", lambda d: len(d["items"]) == 1 and d["grams"] <= 90, 23),
        ("single-large", lambda d: len(d["items"]) == 1 and d["grams"] > 90, 23),
        ("mixed-large", lambda d: len(d["items"]) >= 2 and d["grams"] >= 300, 23),
        ("mixed-small", lambda d: len(d["items"]) >= 2 and d["grams"] < 300, 23),
    ]:
        count = 0
        for d in pool:
            if not eligible(d) or any(abs(int(d["id"][5:])-int(o["id"][5:])) < 210 for o in chosen):
                continue
            chosen.append(dict(d, group=group, bowl=int(d["id"][5:]) in BOWLS))
            count += 1
            if count == n:
                break
        print(group, count, flush=True)
    # This crop shows only the plate. The annotated pizza is outside the frame.
    return [d for d in chosen if d["id"] != "dish_1562099076"]


def crop(d):
    key = d["id"]
    raw = download(key + ".png", f"imagery/realsense_overhead/{key}/rgb.png")
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    side = min(*img.size, 768)
    photo = ImageOps.fit(img, (side, side), method=Image.Resampling.LANCZOS)
    path = OUT / (key + ".jpg")
    photo.save(path, quality=86)
    d["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    return photo.resize((108, 108))


if __name__ == "__main__":
    rows = select()
    sheet = Image.new("RGB", (1080, 126*((len(rows)+9)//10)), "white")
    draw = ImageDraw.Draw(sheet)
    with ThreadPoolExecutor(10) as pool:
        for i, photo in enumerate(pool.map(crop, rows)):
            x, y = i % 10 * 108, i // 10 * 126
            sheet.paste(photo, (x, y))
            draw.text((x+2, y+108), f"{i} {rows[i]['grams']:.0f}g", fill="black")
    sheet.save(OUT / "sample.jpg", quality=90)
    (OUT / "truth.json").write_text(json.dumps(rows, indent=2) + "\n")
    assert len(rows) >= 100
