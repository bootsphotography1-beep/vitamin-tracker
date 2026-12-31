# Mike's body

The upstream body is a bodybuilder sculpt: chest 118 cm, arms 47 cm, grooves cut between the muscles, and weights that change so fast that hips, shoulders and elbows pinch. These scripts give it a realistic gym-fit build, once, at the source. Every lift, icon and loop then gets it.

How muscular they look is set in `shape.py`: `MUSCLE` is how much of the sculpt's extra size comes back, `RELIEF` how much of its surface detail. The amounts give a gym-fit build, roughly a third of the way from an ordinary adult back to the sculpt. The glutes and the strip between the legs get next to none, so they stay plain when these go up.

What stays the same: the corners and triangles, the texture, the joints and their places, the head, the grip and the feet. So every clip still fits.

The female has a flat, neutral mannequin chest on purpose, so nothing in the app can be read as nudity: `neutral` and `chest` in `shape.py` take the bust out of the shape, `plain_chest` in `rigs.py` takes its lines out of the picture. Keep it that way.

## Making it

1. An upstream checkout, as for `pack.mjs`.
2. A folder with these files from [MakeHuman](https://github.com/makehumancommunity/makehuman) `makehuman/data` (its assets are CC0): `3dobjs/base.obj`, `rigs/default.mhskel`, `rigs/default_weights.mhw`, and from `targets/macrodetails` the `{caucasian,asian,african}-{male,female}-young.target` and `universal-{male,female}-young-{averagemuscle,maxmuscle}-{minweight,averageweight,maxweight}.target` files.
3. `sh body/make.sh <upstream> <MakeHuman folder> <job>` writes `<job>/rigs`, with her picture `female.jpg`, in about a minute and prints a tape measure of both bodies.
4. `BODY=<job>/rigs node pack.mjs ...` packs the lifts with it. Without `BODY` the sculpt is packed.
5. After a change of build, rest him on the equipment again. Pack the lifts once without `BODY` and once with it, then run
   `python body/settle.py <without> <with> body/settle.json [male|female]`, and pack with `BODY` again, until the numbers stay the same.
   `python body/contact.py <without> <with> [lift ...]` lists what is still in the air. Look at the lifts from the side too.

## Files

| File | What it does |
| --- | --- |
| `ref.py` | The reference: a fit adult from MakeHuman, stood on Mike's skeleton. Its build is set by `muscle` and `heavy` in `load` |
| `sew.py` | Closes the slits and open edges in the sculpt. Adds triangles only |
| `shape.py` | Fits the skin to the reference, slides out the folds and brings back part of the sculpted muscle |
| `weights.py` | Shares the skin gently between the joints |
| `rigs.py` | Writes the rigs for all four grips |
| `halfway.mjs` | Four extra joints that turn half as far as the hips and knees, so those fold softly. `pack.mjs` adds them to every clip |
| `measure.py` | The tape measure |
| `contact.py` | Measures how far back, seat, legs and arms are from the seat, pad, bench or floor they rest on |
| `settle.py`, `settle.json` | Finds how far each lift has to move him to rest there, and keeps it: he is slimmer than the sculpt the lifts were posed with. Lying lifts also get the way the head tips back, bench presses how much further the bar comes down to his chest |
| `settle.mjs` | Moves the trunk that way and solves arms and legs again, so hands and feet stay put. `pack.mjs` runs it on every clip |
