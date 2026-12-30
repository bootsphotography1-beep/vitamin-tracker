# Reads the steps of recorded walks (CMU Graphics Lab Motion Capture Database, see SOURCES.md)
# into gait.json: one stride, averaged over every full stride of a recording, on 48 points.
#
#   uv run --with numpy python -I gait.py <folder with the .bvh files>
import json, re, sys
from pathlib import Path
import numpy as np

HERE = Path(__file__).parent
POINTS = 48

def read(file):
    text = Path(file).read_text(errors='replace').split('MOTION')
    joints, stack, at = [], [], 0
    for line in text[0].splitlines():
        w = line.split()
        if not w: continue
        if w[0] in ('ROOT', 'JOINT'): joints.append(dict(name=w[1], parent=stack[-1] if stack else -1)); new = len(joints) - 1
        elif w[0] == 'End': joints.append(dict(name=joints[stack[-1]]['name'] + 'End', parent=stack[-1], channels=[])); new = len(joints) - 1
        elif w[0] == '{': stack.append(new)
        elif w[0] == '}': stack.pop()
        elif w[0] == 'OFFSET': joints[stack[-1]]['offset'] = np.array([float(x) for x in w[1:4]])
        elif w[0] == 'CHANNELS': joints[stack[-1]]['channels'] = w[2:]; joints[stack[-1]]['at'] = at; at += int(w[1])
    rows = np.array([[float(x) for x in l.split()] for l in text[1].splitlines()[3:] if l.strip()])
    return joints, rows[1:]  # The first frame is a T-pose.

def turn(axis, deg):
    a, c, s = np.radians(deg), None, None
    c, s, o, i = np.cos(a), np.sin(a), np.zeros_like(a), np.ones_like(a)
    m = {'X': [i, o, o, o, c, -s, o, s, c], 'Y': [c, o, s, o, i, o, -s, o, c], 'Z': [c, -s, o, s, c, o, o, o, i]}[axis]
    return np.stack(m, -1).reshape(-1, 3, 3)

def places(file):
    joints, rows = read(file)
    pos, rot = {}, {}
    for k, j in enumerate(joints):
        r, t = np.tile(np.eye(3), (len(rows), 1, 1)), np.tile(j['offset'], (len(rows), 1)).astype(float)
        for i, c in enumerate(j['channels']):
            x = rows[:, j['at'] + i]
            if c.endswith('position'): t[:, 'XYZ'.index(c[0])] += x
            else: r = r @ turn(c[0], x)
        if j['parent'] >= 0:
            p = joints[j['parent']]['name']
            t = pos[p] + np.einsum('nij,nj->ni', rot[p], t); r = rot[p] @ r
        pos[j['name']], rot[j['name']] = t, r
    return pos

def smooth(x, wide):
    w = np.exp(-np.arange(-3 * wide, 3 * wide + 1) ** 2 / (2 * wide ** 2)); w /= w.sum()
    return np.apply_along_axis(lambda c: np.convolve(np.pad(c, 3 * wide, mode='edge'), w, 'valid'), 0, x)

def strides(file):
    p = {k: smooth(v, 3) for k, v in places(file).items()}
    hips = (p['LeftUpLeg'] + p['RightUpLeg']) / 2
    way = hips[-1] - hips[0]; way[1] = 0; way /= np.linalg.norm(way)
    left = np.cross([0, 1, 0], way)  # The body's left when it walks along `way`.
    frame = lambda x: np.stack([x @ left, x[:, 1], x @ way], -1)
    q = {k: frame(v) for k, v in p.items()}
    hips = frame(hips)
    leg = np.median(np.linalg.norm(p['LeftUpLeg'] - p['LeftLeg'], axis=1) + np.linalg.norm(p['LeftLeg'] - p['LeftFoot'], axis=1))
    reach = q['LeftFoot'][:, 2] - hips[:, 2]
    hits = [i for i in range(8, len(reach) - 8) if reach[i] == reach[i - 8:i + 9].max() and reach[i] > 0.25 * leg]
    out = []
    for a, b in zip(hits, hits[1:]):
        t = a + (b - a) * np.arange(POINTS) / POINTS
        at = lambda x: np.stack([np.interp(t, np.arange(len(x)), x[:, c]) for c in range(x.shape[1])], -1) if x.ndim > 1 else np.interp(t, np.arange(len(x)), x)
        speed = (hips[b, 2] - hips[a, 2]) / (b - a)
        belt = lambda x: (lambda y: (y.__setitem__((slice(None), 2), y[:, 2] - speed * (t - a) - hips[a:b, 2].mean() + speed * (b - a - 1) / 2), y)[1])(at(x))
        ground = min(q['LeftToeBase'][a:b, 1].min(), q['RightToeBase'][a:b, 1].min())
        side = hips[a:b, 0].mean()
        def spot(x):
            y = belt(x); y[:, 1] -= ground; y[:, 0] -= side; return y / leg
        def tip(s): d = at(q[s + 'ToeBase'] - q[s + 'Foot']); return np.degrees(np.arctan2(d[:, 1], d[:, 2]))
        across = at(q['LeftUpLeg'] - q['RightUpLeg']); arms = at(q['LeftArm'] - q['RightArm']); back = at((q['LeftArm'] + q['RightArm']) / 2 - hips)
        out.append(dict(seconds=np.full(POINTS, (b - a) / 120), speed=np.full(POINTS, speed * 120 / leg),
            hips=spot(hips), ankleL=spot(q['LeftFoot']), ankleR=spot(q['RightFoot']), footL=tip('Left'), footR=tip('Right'),
            yaw=np.degrees(np.arctan2(-across[:, 2], across[:, 0])), roll=np.degrees(np.arctan2(across[:, 1], across[:, 0])),
            chestYaw=np.degrees(np.arctan2(-arms[:, 2], arms[:, 0])), chestRoll=np.degrees(np.arctan2(arms[:, 1], arms[:, 0])),
            lean=np.degrees(np.arctan2(back[:, 2], back[:, 1])), side=np.degrees(np.arctan2(back[:, 0], back[:, 1])),
            handL=at(q['LeftHand'] - q['LeftArm']) / leg, handR=at(q['RightHand'] - q['RightArm']) / leg))
    # A stride ends where it began: takes out what little the walker drifted in between.
    def closed(x):
        gap = 1.5 * (x[-1] - x[0]) - 0.5 * (x[-1] - x[-2]) - 0.5 * (x[1] - x[0]) - 0.5 * (x[-1] - x[0])
        return x - np.multiply.outer(np.arange(POINTS) / POINTS - 0.5, gap)
    return {k: closed(np.mean([o[k] for o in out], 0)) for k in out[0]}, len(out)

found = {}
for file in sorted(Path(sys.argv[1]).glob('*.bvh')):
    if file.stem not in ('07_01', '35_01', '123_01', '123_05', '123_09'): continue
    try: mean, n = strides(file)
    except Exception as e: print(file.stem, 'skipped', e); continue
    print(file.stem, n, 'strides', round(mean['seconds'][0], 2), 's', round(mean['speed'][0], 2), 'legs/s', 'bob', round(np.ptp(mean['hips'][:, 1]) * 87, 1), 'sway', round(np.ptp(mean['hips'][:, 0]) * 87, 1),
          'swing L', round(np.ptp(mean['handL'][:, 2]) * 87, 1), 'R', round(np.ptp(mean['handR'][:, 2]) * 87, 1), 'side', round(mean['side'].mean(), 1), np.round(np.ptp(mean['side']), 1), 'lean', round(mean['lean'].mean(), 1),
          'width', round((mean['ankleL'][:, 0] - mean['ankleR'][:, 0]).mean() * 87, 1), 'foot', mean['footL'].min().round(), mean['footL'].max().round(), 'yaw', np.ptp(mean['yaw']).round(1), np.ptp(mean['chestYaw']).round(1), 'roll', np.ptp(mean['roll']).round(1))
    found[file.stem] = dict(strides=n, seconds=round(float(mean['seconds'][0]), 3), speed=round(float(mean['speed'][0]), 4),
        **{k: np.round(v, 4 if v.ndim > 1 else 2).tolist() for k, v in mean.items() if k not in ('seconds', 'speed', 'handL', 'handR')})
(HERE / 'gait.json').write_text(json.dumps(found, separators=(',', ':')) + '\n')
