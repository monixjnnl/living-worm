// bake the OpenWorm Virtual Worm (wormbrowser) muscles and organs into body coordinates
// (s along the body 0=head..1=tail, left, dorsal) so the site can bend them along the worm.
// usage: node bake.js <model dir> <out.bin> [grid]
const fs = require('fs'), path = require('path');
const dir = process.argv[2], OUT = process.argv[3], GRID = +(process.argv[4] || 0.004);
const src = fs.readFileSync(path.join(dir, 'Virtual_Worm_February_2012.js'), 'utf8');
const MODELS = {}; new Function('MODELS', src)(MODELS);
const M = MODELS['Virtual_Worm_February_2012.obj'];
const { decodeOffsets: OFF, decodeScales: SC } = M.decodeParams;

// ---- decode
const parts = [];
for (const [file, entries] of Object.entries(M.urls)) {
  const str = fs.readFileSync(path.join(dir, file), 'utf8');
  for (const e of entries) {
    const nv = e.attribRange[1], at = new Float32Array(nv * 8);
    let p = e.attribRange[0];
    for (let a = 0; a < 8; a++) { let prev = 0; for (let j = 0; j < nv; j++) { const c = str.charCodeAt(p++); prev += (c >> 1) ^ (-(c & 1)); at[j * 8 + a] = SC[a] * (prev + OFF[a]); } }
    const ni = e.indexRange[1] * 3, ix = new Uint32Array(ni); let hi = 0;
    for (let i = 0; i < ni; i++) { const c = str.charCodeAt(e.indexRange[0] + i); ix[i] = hi - c; if (c === 0) hi++; }
    let o = 0;
    e.names.forEach((name, k) => { parts.push({ name, material: e.material, at, ix: ix.subarray(o, o + e.lengths[k]) }); o += e.lengths[k]; });
  }
}

// ---- layer of each part, from groupings.txt
const groups = {}; let cur = null;
for (const line of fs.readFileSync(path.join(dir, 'groupings.txt'), 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue;
  if (!line.startsWith('\t')) { cur = line.trim(); groups[cur] = []; } else groups[cur].push(line.trim());
}
const layerOf = {};
function walk(g, top) { for (const c of groups[g] || []) { if (groups[c]) walk(c, top); else if (!layerOf[c]) layerOf[c] = top; } }
for (const top of ['Cuticle', 'Muscles', 'Organs', 'Neurons']) for (const sub of groups[top]) { if (groups[sub]) walk(sub, top === 'Organs' ? sub : top); else if (!layerOf[sub]) layerOf[sub] = top; }
const unk = new Set(parts.filter(p => !layerOf[p.name]).map(p => p.material));
if (unk.size) console.log('no layer for materials:', [...unk].join(', '));

// ---- centerline from the cuticle/hypodermis
const hyp = parts.filter(p => layerOf[p.name] === 'Cuticle');
const NB = 240, ZMIN = -4.09, ZMAX = 4.09;
const bmin = Array.from({ length: NB }, () => [1e9, 1e9]), bmax = Array.from({ length: NB }, () => [-1e9, -1e9]);
for (const p of hyp) for (const i of p.ix) {
  const x = p.at[i * 8], y = p.at[i * 8 + 1], z = p.at[i * 8 + 2], b = Math.min(NB - 1, Math.max(0, ((z - ZMIN) / (ZMAX - ZMIN) * NB) | 0));
  bmin[b][0] = Math.min(bmin[b][0], x); bmin[b][1] = Math.min(bmin[b][1], y); bmax[b][0] = Math.max(bmax[b][0], x); bmax[b][1] = Math.max(bmax[b][1], y);
}
let cl = [];
for (let b = 0; b < NB; b++) if (bmin[b][0] < 1e8) cl.push({ z: ZMIN + (b + 0.5) / NB * (ZMAX - ZMIN), x: (bmin[b][0] + bmax[b][0]) / 2, y: (bmin[b][1] + bmax[b][1]) / 2 });
for (let it = 0; it < 6; it++) cl = cl.map((c, i, a) => i === 0 || i === a.length - 1 ? c : { z: c.z, x: (a[i - 1].x + 2 * c.x + a[i + 1].x) / 4, y: (a[i - 1].y + 2 * c.y + a[i + 1].y) / 4 });
// arclength
let acc = 0; cl[0].l = 0;
for (let i = 1; i < cl.length; i++) { acc += Math.hypot(cl[i].x - cl[i - 1].x, cl[i].y - cl[i - 1].y, cl[i].z - cl[i - 1].z); cl[i].l = acc; }
const LEN = acc;
// head end: the pharynx is at the head
const phar = parts.filter(p => layerOf[p.name] === 'PharynxLayer');
let pz = 0, pn = 0; for (const p of phar) for (let k = 0; k < p.ix.length; k += 9) { pz += p.at[p.ix[k] * 8 + 2]; pn++; }
const headAtMin = pz / pn < 0;
console.log('length', LEN.toFixed(3), 'head at', headAtMin ? 'z min' : 'z max');

// projection: nearest centerline segment by z (the body is nearly straight along z)
function frameAtZ(z) {
  let lo = 0, hi = cl.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cl[m].z < z) lo = m; else hi = m; }
  const a = cl[lo], b = cl[hi], f = Math.max(0, Math.min(1, (z - a.z) / (b.z - a.z || 1)));
  const T = [b.x - a.x, b.y - a.y, b.z - a.z], tl = Math.hypot(...T); T[0] /= tl; T[1] /= tl; T[2] /= tl;
  return { c: [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f], l: a.l + (b.l - a.l) * f, T };
}
// lateral and dorsal axes from the muscle quadrants (mu_bod_dl*, dr*, vl*, vr*)
const quadC = { dl: [0, 0, 0, 0], dr: [0, 0, 0, 0], vl: [0, 0, 0, 0], vr: [0, 0, 0, 0] };
for (const p of parts) {
  const m = p.name.match(/^mu_bod_([dv][lr])\d+$/); if (!m) continue;
  for (let k = 0; k < p.ix.length; k += 3) { const i = p.ix[k], q = quadC[m[1]]; const f = frameAtZ(p.at[i * 8 + 2]); q[0] += p.at[i * 8] - f.c[0]; q[1] += p.at[i * 8 + 1] - f.c[1]; q[3]++; }
}
const avg = q => [q[0] / q[3], q[1] / q[3]];
const [dl, dr, vl, vr] = ['dl', 'dr', 'vl', 'vr'].map(k => avg(quadC[k]));
let D = [dl[0] + dr[0] - vl[0] - vr[0], dl[1] + dr[1] - vl[1] - vr[1]], Lt = [dl[0] + vl[0] - dr[0] - vr[0], dl[1] + vl[1] - dr[1] - vr[1]];
const nD = Math.hypot(...D), nL = Math.hypot(...Lt); D = D.map(v => v / nD); Lt = Lt.map(v => v / nL);
console.log('dorsal axis (x,y)', D.map(v => v.toFixed(2)), 'left axis', Lt.map(v => v.toFixed(2)), 'angle', (Math.acos(D[0] * Lt[0] + D[1] * Lt[1]) * 180 / Math.PI).toFixed(0));
// make them exactly perpendicular
Lt = [-D[1], D[0]]; if (Lt[0] * (dl[0] + vl[0] - dr[0] - vr[0]) + Lt[1] * (dl[1] + vl[1] - dr[1] - vr[1]) < 0) Lt = [D[1], -D[0]];

// ---- per-layer meshes, decimated by vertex clustering, in body coordinates
const matOf = {}; for (const p of parts) matOf[p.name] = p.material;
const KEEP = {
  mus: n => layerOf[n] === 'Muscles',
  phar: n => layerOf[n] === 'PharynxLayer' || matOf[n] === 'phary_&_rect_glands',
  gut: n => layerOf[n] === 'IntestineLayer' || layerOf[n] === 'RectLayer',
  rep: n => layerOf[n] === 'RepSysLayer' || layerOf[n] === 'GLRLayer' || matOf[n] === 'dtc_&_somatic_gonad',
  exc: n => layerOf[n] === 'ExcSysLayer',
  hyp: n => layerOf[n] === 'Cuticle',
};
function bake(sel, grid, withCell) {
  const pos = [], idx = [], cell = []; const key = new Map();
  let cellNames = [];
  for (const p of parts.filter(p => sel(p.name))) {
    const cid = withCell ? (cellNames.push(p.name), cellNames.length - 1) : 0;
    key.clear();
    const local = new Map();
    const tri = [];
    for (let k = 0; k < p.ix.length; k++) {
      const i = p.ix[k];
      let id = local.get(i);
      if (id === undefined) {
        const x = p.at[i * 8], y = p.at[i * 8 + 1], z = p.at[i * 8 + 2];
        const kk = `${Math.round(x / grid)},${Math.round(y / grid)},${Math.round(z / grid)}`;
        id = key.get(kk);
        if (id === undefined) { id = pos.length / 3; pos.push(x, y, z, 1); pos.length -= 1; key.set(kk, id); cell.push(cid); id = { id, n: 1 }; key.set(kk, id); }
        else { pos[id.id * 3] += x; pos[id.id * 3 + 1] += y; pos[id.id * 3 + 2] += z; id.n++; }
        local.set(i, id);
      }
      tri.push(id);
    }
    for (let k = 0; k < tri.length; k += 3) { const a = tri[k].id, b = tri[k + 1].id, c = tri[k + 2].id; if (a !== b && b !== c && a !== c) idx.push(a, b, c); }
    for (const v of new Set(local.values())) { if (v.n > 1) { pos[v.id * 3] /= v.n; pos[v.id * 3 + 1] /= v.n; pos[v.id * 3 + 2] /= v.n; v.n = 1; } }
  }
  // drop duplicate triangles
  const seen = new Set(), I = [];
  for (let k = 0; k < idx.length; k += 3) { const t = [idx[k], idx[k + 1], idx[k + 2]], s = [...t].sort((a, b) => a - b).join(); if (!seen.has(s)) { seen.add(s); I.push(...t); } }
  // normals in model space
  const nv = pos.length / 3, nrm = new Float32Array(nv * 3);
  for (let k = 0; k < I.length; k += 3) {
    const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { nrm[o] += nx; nrm[o + 1] += ny; nrm[o + 2] += nz; }
  }
  // to body coordinates
  const body = new Float32Array(nv * 3), bn = new Float32Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2], f = frameAtZ(z);
    const dx = x - f.c[0], dy = y - f.c[1];
    let s = f.l / LEN; if (!headAtMin) s = 1 - s;
    body[v * 3] = s; body[v * 3 + 1] = dx * Lt[0] + dy * Lt[1]; body[v * 3 + 2] = dx * D[0] + dy * D[1];
    let nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    let nT = nx * f.T[0] + ny * f.T[1] + nz * f.T[2]; if (!headAtMin) nT = -nT;
    bn[v * 3] = nT; bn[v * 3 + 1] = nx * Lt[0] + ny * Lt[1]; bn[v * 3 + 2] = nx * D[0] + ny * D[1];
  }
  return { body, bn, idx: Uint32Array.from(I), cell: Uint8Array.from(cell), cellNames };
}

// radius profile of the hypodermis (outer body), to fit the site's own body shape
const RB = 100, rprof = new Float32Array(RB);
for (const p of hyp) for (let k = 0; k < p.ix.length; k++) {
  const i = p.ix[k], f = frameAtZ(p.at[i * 8 + 2]); let s = f.l / LEN; if (!headAtMin) s = 1 - s;
  const b = Math.min(RB - 1, Math.max(0, (s * RB) | 0)); rprof[b] = Math.max(rprof[b], Math.hypot(p.at[i * 8] - f.c[0], p.at[i * 8 + 1] - f.c[1]));
}

const out = { length: LEN, rprof: Array.from(rprof, v => +v.toFixed(4)), layers: {} };
const blobs = [];
let off = 0;
for (const [name, sel] of Object.entries(KEEP)) {
  if (name === 'hyp') continue;
  const g = bake(sel, name === 'mus' ? GRID * 1.35 : GRID, name === 'mus');
  const nv = g.body.length / 3;
  // quantise: s -> uint16, left/dorsal (model units, |v|<1) -> int16, normals -> int8
  const q = new Int16Array(nv * 4), n8 = new Int8Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    q[v * 4] = Math.round(g.body[v * 3] * 65535) - 32768; q[v * 4 + 1] = Math.round(g.body[v * 3 + 1] * 32767); q[v * 4 + 2] = Math.round(g.body[v * 3 + 2] * 32767); q[v * 4 + 3] = g.cell[v];
    for (let a = 0; a < 3; a++) n8[v * 4 + a] = Math.round(Math.max(-1, Math.min(1, g.bn[v * 3 + a])) * 127);
  }
  const big = nv > 65535, I = big ? g.idx : Uint16Array.from(g.idx);
  const entry = { nv, ni: I.length, big, pos: off };
  for (const arr of [q, n8, I]) { const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); blobs.push(b); off += b.length; const pad = (4 - off % 4) % 4; if (pad) { blobs.push(Buffer.alloc(pad)); off += pad; } }
  if (name === 'mus') entry.cells = g.cellNames;
  out.layers[name] = entry;
  console.log(name.padEnd(5), 'verts', nv, 'tris', I.length / 3);
}
const head = Buffer.from(JSON.stringify(out));
const hl = Buffer.alloc(4); hl.writeUInt32LE(head.length);
const hpad = Buffer.alloc((4 - (head.length % 4)) % 4, 32);
fs.writeFileSync(OUT, Buffer.concat([hl, head, hpad, ...blobs]));
console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(2), 'MB');
