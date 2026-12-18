# dr. wiggles

a living digital worm. he's a *c. elegans* with all 302 of the real worm's neurons,
wired up the way they are in the real thing, plus 95 muscles. he crawls around a
plate in your browser and you can see through his pastel skin to watch the nerves fire.

https://living-worm.netlify.app

## playing with him

touch his nose and he backs up. touch his tail and he speeds off forward. if you drop
food on the plate he follows the smell to it.

the look inside slider peels him layer by layer, skin first, then muscles, until only
the nerves are left. click a neuron to see what it's wired to, and click it again to clear.

keys: h hides the sidebar, n and t touch his nose and tail, space pauses.

## running it

open `index.html` in a browser. there's nothing to install and it works offline.

## files

- `worm-data.js` has the neuron positions, nerve paths, cell types and all 6,732 connections
- `brain.js` runs the nervous system, updating every neuron from its inputs every 10 ms
- `worm.js` is the 3d body, the crawling, the anatomy layers and the controls (three.js)
- `tools/build_data.py` rebuilds `worm-data.js` from the openworm files

## the brain

each neuron is just one number for how active it is, so it's a lot simpler than a real
nerve cell. whether he goes forward or backward comes down to a tug of war between the
forward neurons (avb, pvc) and the backward ones (ava, avd, ave). the real worm decides
the same way.

## rebuilding the data

```
python tools/build_data.py <folder of c302 .cell.nml files> owmeta_cache.json data/herm_full_edgelist.csv worm-data.js
```

the source files are in the [openworm c302](https://github.com/openworm/c302) repo
(`c302/NeuroML2/*.cell.nml` and `c302/data/`). credits are in [CREDITS.md](CREDITS.md).
