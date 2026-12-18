# dr. wiggles

a living digital worm. he's a *c. elegans* that lives in your browser, with 302 neurons
wired the way the real worm is wired, 95 muscles, and a see-through pastel body you can
look inside.

live: https://living-worm.netlify.app

## what you can do

- **touch nose**: the nose sensors fire, the backward neurons win and he reverses.
- **touch tail**: the tail sensors fire and he speeds forward.
- **drop food**: click the plate and he follows the smell to it.
- **look inside**: slide from skin to muscles to nerves.
- **click a neuron** to see every neuron it's connected to. click it again to clear.
- press **h** to hide the sidebar, **n** / **t** to touch nose / tail, **space** to pause.

## running it

open `index.html` in a browser. nothing to install and it works offline.

## how it works

| file | what it does |
| --- | --- |
| `worm-data.js` | neuron positions, nerve fibre paths, cell types and all 6,732 connections |
| `brain.js` | the nervous system: each neuron's activity updates from its inputs every 10 ms |
| `worm.js` | the 3d body, crawling, anatomy layers and controls (three.js) |
| `tools/build_data.py` | rebuilds `worm-data.js` from the openworm source files |

the brain is simplified. each neuron is one number (how active it is) instead of a
full electrical model. direction comes from a competition between the forward
command neurons (avb, pvc) and the backward ones (ava, avd, ave), the same way
it works in the real worm.

## rebuilding the data

```
python tools/build_data.py <folder of c302 .cell.nml files> owmeta_cache.json data/herm_full_edgelist.csv worm-data.js
```

the source files are in the [openworm c302](https://github.com/openworm/c302) repository
(`c302/NeuroML2/*.cell.nml` and `c302/data/`).

see [CREDITS.md](CREDITS.md) for where everything comes from.
