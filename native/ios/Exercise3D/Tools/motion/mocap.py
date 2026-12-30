# Measures how people really move a rep, from openly licensed motion capture.
#
#   uv run --with numpy --with scipy python mocap.py <folder> > measured.json
#
# <folder>/joints   the Vicon files of Zenodo 6527283, cut to 50 Hz by trim.py (CC BY 4.0)
# <folder>/squat    the zip of Zenodo 23979972 (CC BY 4.0)
#
# For each movement it finds the reps, cuts them into the way out and the way back, stretches
# every part to the same length and keeps the median of all reps. See SOURCES.md.
import csv, gzip, io, json, sys, zipfile
from pathlib import Path
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks

ROOT, GRID = Path(sys.argv[1]), 33
unit = lambda v: v / np.linalg.norm(v, axis=-1, keepdims=True)
deg = np.degrees


def fill(a):
    """Bridges short gaps in the recording."""
    a = np.array(a, dtype=float)
    a = a.reshape(len(a), -1)
    for c in range(a.shape[1]):
        ok = np.isfinite(a[:, c])
        if ok.sum() > 0.6 * len(a): a[:, c] = np.interp(np.arange(len(a)), np.flatnonzero(ok), a[ok, c])
    return a


def angle(a, b, c):
    """The angle at b, 180 for a straight joint."""
    return deg(np.arccos(np.clip((unit(a - b) * unit(c - b)).sum(-1), -1, 1)))


def body(j):
    """Angles and heights of a whole body. Z is up."""
    m = lambda n: (j['L' + n] + j['R' + n]) / 2
    side = m('HJC') * 0 + unit((j['RHJC'] - j['LHJC']).mean(0))
    ahead = np.cross(np.array([0, 0, 1.0]), side)
    trunk = m('SJC') - m('HJC')
    out = {
        'pelvis': m('HJC')[:, 2], 'ahead': (m('HJC') * ahead).sum(-1), 'aside': (m('HJC') * side).sum(-1),
        'lean': deg(np.arctan2((trunk * ahead).sum(-1), trunk[:, 2])), 'tilt': deg(np.arctan2((trunk * side).sum(-1), trunk[:, 2])),
        'chest': (m('SJC') * ahead).sum(-1), 'shrug': m('SJC')[:, 2],
    }
    for s in 'LR':
        out['knee' + s] = 180 - angle(j[s + 'HJC'], j[s + 'KJC'], j[s + 'AJC'])
        out['hip' + s] = 180 - angle(j[s + 'SJC'], j[s + 'HJC'], j[s + 'KJC'])
        shin = j[s + 'KJC'] - j[s + 'AJC']
        out['shin' + s] = deg(np.arctan2((shin * ahead).sum(-1), shin[:, 2]))
        arm = j[s + 'EJC'] - j[s + 'SJC']
        out['raise' + s] = deg(np.arccos(np.clip(-(unit(arm) * unit(trunk)).sum(-1), -1, 1)))
        out['elbow' + s] = 180 - angle(j[s + 'SJC'], j[s + 'EJC'], j[s + 'WJC'])
        out['ankle' + s] = j[s + 'AJC'][:, 2]
    out['spread'] = np.linalg.norm(j['LWJC'] - j['RWJC'], axis=-1)
    out['tuck'] = -np.linalg.norm(m('SJC') - m('KJC'), axis=-1)
    return out


def reps(drive, hz):
    """Start, both ends of the pause at the far end, and the end of every rep. `drive` rises on the way out."""
    d = gaussian_filter1d(drive, 0.05 * hz)
    low, high = np.percentile(d, 8), np.percentile(d, 92)
    n = (d - low) / (high - low)
    tops, _ = find_peaks(n, height=0.6, distance=int(1.2 * hz), prominence=0.5)
    found = []
    for t in tops:
        a = t
        while a > 0 and n[a] > 0.5: a -= 1
        while a > 0 and (n[a] > 0.12 or d[a - 1] < d[a] - 1e-9) and n[a] > -0.2: a -= 1
        b = t
        while b < len(n) - 1 and n[b] > 0.5: b += 1
        while b < len(n) - 1 and (n[b] > 0.12 or d[b + 1] < d[b] - 1e-9) and n[b] > -0.2: b += 1
        peak, span = d[t], d[t] - max(d[a], d[b])
        if span < 0.5 * (high - low) or b - a > 9 * hz: continue
        away = t
        while d[away - 1] > peak - 0.02 * span: away -= 1
        back = t
        while d[back + 1] > peak - 0.02 * span: back += 1
        while d[a + 1] < d[a] + 0.01 * span: a += 1
        while d[b - 1] < d[b] + 0.01 * span: b -= 1
        found.append((a, away, back, b))
    return found


def stretch(x, a, b):
    return np.interp(np.linspace(a, b, GRID), np.arange(len(x)), x)


def measure(signals, drive, hz, keep):
    """Medians over all reps: seconds, progress from 0 to 1, and the other signals in their own units."""
    cuts = reps(drive, hz)
    med = lambda rows, n=4: np.round(np.median(rows, 0), n).tolist()
    norm = lambda y: (y - y[0]) / (y[-1] - y[0])
    result = {'reps': len(cuts), 'seconds': {
        'out': med([(q[1] - q[0]) / hz for q in cuts], 2), 'hold': med([(q[2] - q[1]) / hz for q in cuts], 2),
        'back': med([(q[3] - q[2]) / hz for q in cuts], 2)}}
    result['out'] = med([norm(stretch(drive, q[0], q[1])) for q in cuts])
    result['back'] = med([norm(stretch(drive, q[2], q[3])) for q in cuts])
    for name in keep:
        x = gaussian_filter1d(signals[name], 0.04 * hz)
        result[name] = {'out': med([stretch(x, q[0], q[1]) for q in cuts], 3), 'back': med([stretch(x, q[2], q[3]) for q in cuts], 3)}
    return result


def vicon(name):
    raw = json.loads((ROOT / 'joints' / f'{name}.json').read_text())
    j = {k: fill(v) for k, v in raw.items() if isinstance(v, list)}
    return {k: v[:, 3:6] if v.shape[1] == 6 else v for k, v in j.items()}


LEGS = ['kneeL', 'kneeR', 'hipL', 'hipR', 'shinL', 'shinR']
TRUNK = ['pelvis', 'ahead', 'aside', 'lean', 'tilt']
WANTED = {
    'squat': (['Sub1_squat', 'Sub6_squat'], lambda s: -s['pelvis'], LEGS + TRUNK),
    'lunge': (['Sub1_front_lunge', 'Sub6_front_lunge'], lambda s: -s['pelvis'], LEGS + TRUNK),
    'side-squat': (['Sub1_side_squat', 'Sub6_side_squat'], lambda s: -s['pelvis'], LEGS + TRUNK),
    'hinge': (['Sub1_single_leg_deadlift', 'Sub6_single_leg_deadlift'], lambda s: s['lean'], LEGS + TRUNK),
    'raise': (['Sub1_lateral_arm_raise', 'Sub6_lateral_arm_raise'], lambda s: s['raiseL'] + s['raiseR'], ['raiseL', 'raiseR', 'elbowL', 'shrug', 'chest', 'pelvis', 'ahead', 'aside', 'lean', 'tilt']),
    'reverse-fly': (['Sub1_reverse_fly', 'Sub6_reverse_fly'], lambda s: s['spread'], ['spread', 'elbowL', 'shrug', 'lean', 'pelvis', 'tilt']),
    'crunch': (['Sub1_leg_extension_crunch', 'Sub6_leg_extension_crunch'], lambda s: s['tuck'], ['lean', 'kneeL', 'hipL']),
}
library = {}
for name, (files, drive, keep) in WANTED.items():
    for file in files:
        if not (ROOT / 'joints' / f'{file}.json').exists(): continue
        s = body(vicon(file))
        found = measure(s, drive(s), 50, keep)
        if found["reps"]: library[f"{name}/{file[:4]}"] = found  # One recording holds no whole rep.

# The loaded squats: rep times are part of the set, the bar is a dumbbell held at the chest.
box = zipfile.ZipFile(ROOT / 'squat/d.zip')
base = 'Fatigue_Squat_2026_dataset/participants/'
for who in ('S02', 'S05', 'S08'):
    for part, sets in (('fresh', ['P001', 'P002']), ('tired', ['P010', 'P011'])):
        rows = []
        for trial in sets:
            table = list(csv.reader(io.StringIO(gzip.decompress(box.read(f'{base}{who}/{trial}_markers.csv.gz')).decode())))
            data = np.array([[float(x) if x else np.nan for x in r] for r in table[1:]])
            col = {n: i for i, n in enumerate(table[0])}
            z = np.nanmean([data[:, col[f'{s}_{m}_z']] for s in ('Left', 'Right') for m in ('ASIC', 'greater_trochanter')], 0)
            z = gaussian_filter1d(fill(z)[:, 0], 4)
            for r in csv.DictReader(io.StringIO(box.read(f'{base}{who}/squat_repetitions.csv').decode())):
                if r['trial'] != trial: continue
                a, b, c = (int(np.searchsorted(data[:, 0], float(r[k]))) for k in ('t_start', 't_bottom', 't_end'))
                c = min(c, len(z) - 1)
                if b - a > 20 and c - b > 20: rows.append((z, a, b, c))
        n = lambda y: (y - y[0]) / (y[-1] - y[0])
        library[f'loaded-squat/{who}-{part}'] = {
            'reps': len(rows), 'seconds': {'out': round(float(np.median([(r[2] - r[1]) / 100 for r in rows])), 2), 'back': round(float(np.median([(r[3] - r[2]) / 100 for r in rows])), 2)},
            'out': np.round(np.median([n(stretch(r[0], r[1], r[2])) for r in rows], 0), 4).tolist(),
            'back': np.round(np.median([n(stretch(r[0], r[2], r[3])) for r in rows], 0), 4).tolist()}
json.dump(library, sys.stdout)
