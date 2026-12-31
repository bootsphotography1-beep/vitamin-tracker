# Mike's body

The upstream body is a bodybuilder sculpt: chest 118 cm, arms 47 cm, grooves cut between the muscles, and weights that change so fast that hips, shoulders and elbows pinch. These scripts give it the build of an ordinary fit adult, once, at the source. Every lift, icon and loop then gets it.

What stays the same: the corners and triangles, the texture, the joints and their places, the head, the grip and the feet. So every clip still fits.

## Making it

1. An upstream checkout, as for `pack.mjs`.
2. A folder with these files from [MakeHuman](https://github.com/makehumancommunity/makehuman) `makehuman/data` (its assets are CC0): `3dobjs/base.obj`, `rigs/default.mhskel`, `rigs/default_weights.mhw`, and from `targets/macrodetails` the `{caucasian,asian,african}-{male,female}-young.target` and `universal-{male,female}-young-{averagemuscle,maxmuscle}-{minweight,averageweight,maxweight}.target` files.
3. `sh body/make.sh <upstream> <MakeHuman folder> <job>` writes `<job>/rigs` in about a minute and prints a tape measure of both bodies.
4. `BODY=<job>/rigs node pack.mjs ...` packs the lifts with it. Without `BODY` the sculpt is packed.

## Files

| File | What it does |
| --- | --- |
| `ref.py` | The reference: a fit adult from MakeHuman, stood on Mike's skeleton. Build is set by `muscle` and `heavy` in `load` |
| `sew.py` | Closes the slits and open edges in the sculpt. Adds triangles only |
| `shape.py` | Fits the skin to the reference, slides out the folds and keeps a little of the sculpted relief |
| `weights.py` | Shares the skin gently between the joints |
| `rigs.py` | Writes the rigs for all four grips |
| `halfway.mjs` | Four extra joints that turn half as far as the hips and knees, so those fold softly. `pack.mjs` adds them to every clip |
| `measure.py` | The tape measure |
