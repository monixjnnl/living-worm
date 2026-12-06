"""Build compact worm data (neurons, nerve fibres, connectome) for the web page.
Usage: python -I build_data.py <nml_dir> <owmeta_cache.json> <edgelist.csv> <out data.js>
Coordinates out: [s, lx, lz] where s = position along body 0..1 (0 = nose),
lx = left/right offset (um), lz = dorsal(+)/ventral(-) offset (um) from the centreline.
"""
import sys, glob, os, json, csv, re, math
import xml.etree.ElementTree as ET

nml_dir, owc_path, edge_path, out_path = sys.argv[1:5]
NS = '{http://www.neuroml.org/schema/neuroml2}'

def canon(n):  # DA1 -> DA01 style used by the connectome file
    m = re.fullmatch(r'(AS|DA|DB|DD|VA|VB|VC|VD)(\d+)', n)
    return f'{m.group(1)}{int(m.group(2)):02d}' if m else n

# ---- read morphologies -------------------------------------------------
cells = {}
allpts = []
for f in sorted(glob.glob(os.path.join(nml_dir, '*.cell.nml'))):
    name = canon(os.path.basename(f).split('.')[0])
    root = ET.parse(f).getroot()
    segs = {}
    order = []
    for s in root.iter(NS + 'segment'):
        sid = s.get('id')
        par = s.find(NS + 'parent')
        prox = s.find(NS + 'proximal')
        dist = s.find(NS + 'distal')
        p = lambda e: (float(e.get('x')), float(e.get('y')), float(e.get('z')))
        segs[sid] = dict(parent=par.get('segment') if par is not None else None,
                         prox=p(prox) if prox is not None else None, dist=p(dist),
                         name=s.get('name'))
        order.append(sid)
        allpts.append(p(dist))
    soma = segs[order[0]]['dist']
    cells[name] = dict(segs=segs, order=order, soma=soma)

# ---- centreline: the model worm is gently bent; find its middle per y ---
ys = [p[1] for p in allpts]
Y0, Y1 = min(ys) - 8, max(ys) + 8
NB = 40
bins = [[] for _ in range(NB)]
for x, y, z in allpts:
    bins[min(NB - 1, int((y - Y0) / (Y1 - Y0) * NB))].append((x, z))
cx, cz = [], []
for b in bins:
    if len(b) > 5:
        xs = sorted(p[0] for p in b); zs = sorted(p[1] for p in b)
        cx.append((xs[0] + xs[-1]) / 2); cz.append((zs[0] + zs[-1]) / 2)
    else:
        cx.append(None); cz.append(None)
def fill(a):
    idx = [i for i, v in enumerate(a) if v is not None]
    for i in range(len(a)):
        if a[i] is None:
            j = min(idx, key=lambda k: abs(k - i)); a[i] = a[j]
    # smooth
    for _ in range(4):
        a = [a[0]] + [(a[i-1] + 2*a[i] + a[i+1]) / 4 for i in range(1, len(a)-1)] + [a[-1]]
    return a
cx, cz = fill(cx), fill(cz)
def centre(y):
    t = (y - Y0) / (Y1 - Y0) * NB - 0.5
    i = max(0, min(NB - 2, int(math.floor(t)))); f = max(0, min(1, t - i))
    return cx[i] * (1 - f) + cx[i+1] * f, cz[i] * (1 - f) + cz[i+1] * f
def local(p):
    x, y, z = p
    c = centre(y)
    return [round((y - Y0) / (Y1 - Y0), 4), round(x - c[0], 1), round(z - c[1], 1)]

# ---- simplify neurite trees into polylines ------------------------------
def rdp(pts, eps):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]
    ab = [b[i] - a[i] for i in range(3)]; L = math.sqrt(sum(v*v for v in ab)) or 1e-9
    best, bi = 0, 0
    for i in range(1, len(pts) - 1):
        ap = [pts[i][k] - a[k] for k in range(3)]
        cr = [ap[1]*ab[2]-ap[2]*ab[1], ap[2]*ab[0]-ap[0]*ab[2], ap[0]*ab[1]-ap[1]*ab[0]]
        d = math.sqrt(sum(v*v for v in cr)) / L
        if d > best: best, bi = d, i
    if best > eps:
        return rdp(pts[:bi+1], eps)[:-1] + rdp(pts[bi:], eps)
    return [a, b]

neurons = {}
for name, c in cells.items():
    segs = c['segs']
    kids = {}
    for sid in c['order']:
        p = segs[sid]['parent']
        if p is not None: kids.setdefault(p, []).append(sid)
    # walk: start a polyline at each branch point
    lines = []
    root = c['order'][0]
    stack = [(k, [segs[root]['dist']]) for k in kids.get(root, [])]
    while stack:
        sid, line = stack.pop()
        line = line + [segs[sid]['dist']]
        ch = kids.get(sid, [])
        if len(ch) == 1:
            stack.append((ch[0], line))
        else:
            lines.append(line)
            for k in ch: stack.append((k, [segs[sid]['dist']]))
    out_lines = []
    for ln in lines:
        s = rdp(ln, 1.2)
        if len(s) >= 2: out_lines.append([v for p in s for v in local(p)])
    neurons[name] = dict(soma=local(c['soma']), lines=out_lines)

# ---- metadata -----------------------------------------------------------
owc = json.load(open(owc_path))
for raw, info in owc['neuron_info'].items():
    n = canon(raw)
    if n in neurons:
        neurons[n]['types'] = info[1]
        neurons[n]['nt'] = info[3]

GABA = set(['RIS', 'AVL', 'DVB', 'RMED', 'RMEV', 'RMEL', 'RMER'] +
           [f'DD{i:02d}' for i in range(1, 7)] + [f'VD{i:02d}' for i in range(1, 14)])

# Touch receptor neurons: chemical synapses treated as inhibitory, gap junctions
# excitatory (sign assignment from Wicks, Roehrig & Rankin 1996 touch circuit model)
TOUCH = set(['ALML', 'ALMR', 'AVM', 'PLML', 'PLMR'])

# ---- connectome ---------------------------------------------------------
def mcanon(n):  # dBWML5 -> MDL05 style; keep others
    m = re.fullmatch(r'([dv])BWM([LR])(\d+)', n)
    return f'M{m.group(1).upper()}{m.group(2)}{int(m.group(3)):02d}' if m else n
edges = []
muscles = set()
for r in csv.DictReader(open(edge_path)):
    a, b = mcanon(r['Source'].strip()), mcanon(r['Target'].strip())
    w = int(r['Weight']); t = 'e' if r['Type'].strip() == 'electrical' else 'c'
    if b.startswith('M') and re.fullmatch(r'M[DV][LR]\d\d', b): muscles.add(b)
    if a in neurons and (b in neurons or b in muscles):
        edges.append([a, b, w, t])

names = sorted(neurons)
idx = {n: i for i, n in enumerate(names)}
mus = sorted(muscles)
midx = {m: len(names) + i for i, m in enumerate(mus)}
E = []
for a, b, w, t in edges:
    j = idx.get(b, midx.get(b))
    sign = -1 if (t == 'c' and (a in GABA or a in TOUCH)) else 1
    E.append([idx[a], j, w if t == 'c' else -w, sign])  # negative weight = gap junction

data = dict(
    source='OpenWorm c302 data (NeuroML2 morphologies, owmeta cache, Cook et al. 2019 hermaphrodite connectome)',
    lengthUm=round(Y1 - Y0, 1),
    neurons=[dict(n=n, t=neurons[n].get('types', []), nt=neurons[n].get('nt', []),
                  g=1 if n in GABA else 0, s=neurons[n]['soma'], l=neurons[n]['lines'])
             for n in names],
    muscles=mus,
    edges=E,
)
js = 'window.WORM_DATA=' + json.dumps(data, separators=(',', ':')) + ';\n'
open(out_path, 'w', encoding='utf-8').write(js)
npts = sum(len(l) // 3 for n in data['neurons'] for l in n['l'])
print(f'neurons {len(names)}  muscles {len(mus)}  edges {len(E)}  fibre points {npts}  '
      f'size {len(js)/1024:.0f} KB  length {data["lengthUm"]} um')
