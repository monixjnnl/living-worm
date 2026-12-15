# Dr. Wiggles

A living *C. elegans* worm in your browser. It has 302 neurons wired the way the
real worm is wired, 95 muscles, and a see-through pastel body you can look inside.

## What you can do

- **Touch nose**: the nose sensors fire, the backward neurons win and he reverses.
- **Touch tail**: the tail sensors fire and he speeds forward.
- **Drop food**: click the plate and he follows the smell to it.
- **Look inside**: slide from skin to muscles to nerves.
- **Click a neuron** to see every neuron it is connected to. Click it again to clear.
- Press **H** to hide the sidebar, **N** / **T** to touch nose / tail, **Space** to pause.

## Running it

Open `index.html` in a browser. Nothing to install and it works offline.

## How it works

| File | What it does |
| --- | --- |
| `worm-data.js` | Neuron positions, nerve fibre paths, cell types and all 6,732 connections |
| `brain.js` | The nervous system: each neuron's activity updates from its inputs every 10 ms |
| `worm.js` | The 3D body, crawling, anatomy layers and controls (three.js) |
| `tools/build_data.py` | Rebuilds `worm-data.js` from the OpenWorm source files |

The brain is simplified. Each neuron is one number (how active it is) instead of a
full electrical model. Direction comes from a competition between the forward
command neurons (AVB, PVC) and the backward ones (AVA, AVD, AVE), the same way
it works in the real worm.

## Rebuilding the data

```
python tools/build_data.py <folder of c302 .cell.nml files> owmeta_cache.json data/herm_full_edgelist.csv worm-data.js
```

The source files are in the [OpenWorm c302](https://github.com/openworm/c302) repository
(`c302/NeuroML2/*.cell.nml` and `c302/data/`).

See [CREDITS.md](CREDITS.md) for where everything comes from.
