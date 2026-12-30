# Cuts the big Vicon tables of Zenodo 6527283 down to the joint centres that mocap.py reads.
#
#   python -I trim.py <folder with the Sub?_*.csv files> <folder to write the .json files to>
#
# The recordings run at 250 Hz and are in millimetres. This keeps the mean of every five
# rows (50 Hz), in metres. The turns of the pelvis, trunk and head stay in degrees.
import json, sys
from pathlib import Path

JOINTS = ['HJC', 'KJC', 'AJC', 'SJC', 'EJC', 'WJC']
BODIES = ['PEL', 'TRX', 'HED', 'LHN', 'RHN']


def number(text):
    try: return float(text)
    except ValueError: return None


def trim(file):
    lines = file.read_text(encoding='utf-8-sig').splitlines()
    columns, name, seen = {}, None, 0
    for i, title in enumerate(lines[2].split(',')):
        if title: name, seen = title.split(':')[-1], 0
        if name is None: continue
        if name in BODIES and seen < 6: columns.setdefault(name, []).append(i)
        elif (name[1:] if name[0] in 'LR' else name) in JOINTS and len(columns.get(name, [])) < 3: columns.setdefault(name, []).append(i)
        seen += 1
    rows = []
    for line in lines[5:]:
        row = line.split(',')
        if len(row) < 50 or not row[0]: break
        rows.append(row)
    out = {'hz': 50, 'n': 0}
    for name, places in columns.items():
        track = []
        for start in range(0, len(rows) - 4, 5):
            point = []
            for k, i in enumerate(places):
                x = [y for y in (number(rows[m][i]) for m in range(start, start + 5)) if y is not None]
                turn = len(places) == 6 and k < 3
                point.append(round(sum(x) / len(x) * (1 if turn else 0.001), 5) if x else None)
            track.append(point)
        out[name] = track
        out['n'] = len(track)
    return out


source, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)
for file in sorted(source.glob('Sub*.csv')):
    out = trim(file)
    (target / f'{file.stem}.json').write_text(json.dumps(out))
    print(file.stem, out['n'], 'frames')
