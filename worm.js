// worm.js - 3D living worm: body, crawling, anatomy layers and controls.
(() => {
  'use strict';
  const D = window.WORM_DATA;
  const L = D.lengthUm;                 // body length in micrometres (~814)
  const NN = D.neurons.length;
  const $ = id => document.getElementById(id);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

  let brain = WormBrain.createBrain(D);
  const idx = brain.idx;

  // ------------------------------------------------------------------ cells
  const MOTOR_RE = /^(DA|DB|DD|VA|VB|VD|AS|VC)\d\d$/;
  const kind = D.neurons.map(n =>
    (MOTOR_RE.test(n.n) || (n.t.includes('motor') && !n.t.includes('sensory'))) ? 'motor'
      : n.t.includes('sensory') ? 'sensory' : n.t.includes('motor') ? 'motor' : 'inter');
  const KIND_COL = { sensory: new THREE.Color('#ff4f9a'), inter: new THREE.Color('#9b7bff'), motor: new THREE.Color('#23b893') };
  const GOLD = new THREE.Color('#ffc53d');
  const DEAD = new THREE.Color('#c9b7c0');

  const NOSE = ['ASHL', 'ASHR', 'FLPL', 'FLPR', 'OLQDL', 'OLQDR', 'OLQVL', 'OLQVR', 'ALML', 'ALMR', 'AVM'];
  const TAIL = ['PLML', 'PLMR'];

  const NOTES = {
    AVA: 'Backward command neuron. When it fires strongly, the worm reverses.',
    AVB: 'Forward command neuron. Keeps the worm crawling forward.',
    AVD: 'Helps trigger reversals after the head is touched.',
    AVE: 'Works with AVA to drive backward crawling.',
    PVC: 'Forward command neuron in the tail. Tail touch excites it.',
    ASH: 'The worm\'s "ouch" sensor in the nose: touch, bad smells, harsh chemicals.',
    FLP: 'Senses harsh touch on the head and nose.',
    OLQ: 'Nose touch sensor.',
    ALM: 'Gentle touch sensor for the front half of the body.',
    AVM: 'Gentle touch sensor for the front of the body.',
    PLM: 'Gentle touch sensor for the tail. Makes the worm speed up forward.',
    PVD: 'Harsh touch and cold sensor that wraps the whole body.',
    AWC: 'Smell neuron. Fires when an attractive smell gets weaker.',
    ASE: 'Taste neuron (salt and food). ASEL likes it when food gets closer.',
    AIY: 'Interneuron that promotes smooth forward runs.',
    AIB: 'Interneuron that promotes turns and reversals.',
    RIS: 'The "sleep" neuron. Calms the worm down.',
    RIM: 'Helps with reversals and head turning.',
    SMD: 'Head motor neuron that steers the head.',
    RMD: 'Head motor neuron for head bending.',
    DA: 'Motor neuron for backward crawling (dorsal muscles).',
    VA: 'Motor neuron for backward crawling (ventral muscles).',
    DB: 'Motor neuron for forward crawling (dorsal muscles).',
    VB: 'Motor neuron for forward crawling (ventral muscles).',
    DD: 'Inhibitory (GABA) motor neuron that relaxes dorsal muscles.',
    VD: 'Inhibitory (GABA) motor neuron that relaxes ventral muscles.',
    AS: 'Motor neuron for the dorsal muscles.',
    HSN: 'Egg-laying motor neuron.',
    CAN: 'Canal-associated neuron, important for survival.',
  };
  function noteFor(n) {
    const keys = [n, n.replace(/[LR]$/, ''), n.replace(/\d+$/, ''), n.replace(/(D|V)?(L|R)$/, ''), n.slice(0, 3), n.slice(0, 2)];
    for (const k of keys) if (NOTES[k]) return NOTES[k];
    return { sensory: 'A sensory neuron: it detects something about the outside world.',
             inter: 'An interneuron: it passes signals between neurons and helps make decisions.',
             motor: 'A motor neuron: it tells muscles when to contract.' }[kind[idx[n]]];
  }

  // ------------------------------------------------------------------ body shape
  const RMAX = 34;
  function radius(s) {
    const h = Math.min(1, Math.pow(Math.max(s, 0) / 0.13, 0.55));
    const t = Math.min(1, Math.pow(Math.max(1 - s, 0) / 0.22, 0.65));
    return Math.max(1.8, RMAX * h * t);
  }
  const SKIN = 1.12;
  const Y0 = RMAX * SKIN;        // the worm lies on its side on the agar

  // ------------------------------------------------------------------ locomotion
  const NS = 72;                 // samples along the body
  const SP = 2;                  // track spacing (µm)
  const LAMBDA = 0.62 * L;       // body wavelength
  const KMAX = 2 * Math.PI / LAMBDA;
  const PLATE_R = 2800;
  const px = new Float32Array(NS), pz = new Float32Array(NS);
  const tx = new Float32Array(NS), tz = new Float32Array(NS);
  const nx = new Float32Array(NS), nz = new Float32Array(NS);
  const kn = new Float32Array(NS);   // normalised curvature, + = dorsal bend

  let track, W;
  function resetBody() {
    track = [];
    const n = Math.round(L / SP);
    for (let i = 0; i <= n; i++) track.push({ x: -L / 2 + i * (L / n), z: 0 });
    W = { mode: 'forward', lead: 'head', base: 0, phase: 0, speed: 0, turn: 0, turnSign: 1,
          revTime: 0, nextSpont: 10 + Math.random() * 15, food: null, lastC: 0, dc: 0,
          trail: [], t: 0 };
    sampleBody();
  }

  function trimTrack() {
    let acc = 0;
    if (W.lead === 'head') {
      for (let i = track.length - 1; i > 0; i--) {
        const a = track[i], b = track[i - 1], d = Math.hypot(a.x - b.x, a.z - b.z);
        if (acc + d >= L) {
          const f = (L - acc) / d;
          track = [{ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }].concat(track.slice(i));
          return;
        }
        acc += d;
      }
    } else {
      for (let i = 0; i < track.length - 1; i++) {
        const a = track[i], b = track[i + 1], d = Math.hypot(a.x - b.x, a.z - b.z);
        if (acc + d >= L) {
          const f = (L - acc) / d;
          track = track.slice(0, i + 1).concat([{ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }]);
          return;
        }
        acc += d;
      }
    }
  }

  function advance(dist) {
    if (dist <= 0) return;
    const head = W.lead === 'head';
    const amp = (head ? 1.0 : 0.85) * (W.turn > 0 ? 1.35 : 1);
    W.phase += 2 * Math.PI * dist / LAMBDA;
    const th = W.base + amp * Math.sin(W.phase);
    const end = head ? track[track.length - 1] : track[0];
    const prev = head ? track[track.length - 2] : track[1];
    const x = end.x + dist * Math.cos(th), z = end.z + dist * Math.sin(th);
    if (Math.hypot(x - prev.x, z - prev.z) < SP) { end.x = x; end.z = z; }
    else if (head) track.push({ x, z }); else track.unshift({ x, z });
    trimTrack();
  }

  function sampleBody() {
    let i = track.length - 1, acc = 0;
    for (let k = 0; k < NS; k++) {
      const target = k * L / (NS - 1);
      let a = track[i], b = track[Math.max(0, i - 1)], d = Math.hypot(a.x - b.x, a.z - b.z);
      while (i > 0 && acc + d < target) {
        acc += d; i--;
        a = track[i]; b = track[Math.max(0, i - 1)]; d = Math.hypot(a.x - b.x, a.z - b.z);
      }
      const f = d > 1e-9 ? clamp((target - acc) / d, 0, 1) : 0;
      px[k] = a.x + (b.x - a.x) * f; pz[k] = a.z + (b.z - a.z) * f;
    }
    for (let k = 0; k < NS; k++) {
      const a = Math.max(0, k - 1), b = Math.min(NS - 1, k + 1);
      let x = px[a] - px[b], z = pz[a] - pz[b];
      const m = Math.hypot(x, z) || 1; x /= m; z /= m;
      tx[k] = x; tz[k] = z; nx[k] = -z; nz[k] = x;
    }
    const ds = L / (NS - 1);
    for (let k = 1; k < NS - 1; k++) {
      const k1 = ((tx[k - 1] - tx[k + 1]) * nx[k] + (tz[k - 1] - tz[k + 1]) * nz[k]) / (2 * ds);
      kn[k] = clamp(k1 / KMAX, -1.5, 1.5);
    }
    kn[0] = kn[1]; kn[NS - 1] = kn[NS - 2];
  }

  function bendAt(s) {
    const u = clamp(s, 0, 1) * (NS - 1), k = Math.min(NS - 2, Math.floor(u)), f = u - k;
    return clamp(kn[k] * (1 - f) + kn[k + 1] * f, -1, 1);
  }

  // frame at position s along the body -> world point for local offset (lx = left, lz = dorsal)
  const tmp = { x: 0, y: 0, z: 0 };
  function bodyPoint(s, lx, lz, out) {
    const u = clamp(s, 0, 1) * (NS - 1), k = Math.min(NS - 2, Math.floor(u)), f = u - k;
    const x = px[k] + (px[k + 1] - px[k]) * f, z = pz[k] + (pz[k + 1] - pz[k]) * f;
    let ax = nx[k] + (nx[k + 1] - nx[k]) * f, az = nz[k] + (nz[k + 1] - nz[k]) * f;
    const m = Math.hypot(ax, az) || 1; ax /= m; az /= m;
    out.x = x + lz * ax; out.y = Y0 + lx; out.z = z + lz * az;
    return out;
  }

  function setLead(lead) {
    if (W.lead === lead) return;
    W.lead = lead;
    if (lead === 'tail') W.base = Math.atan2(pz[NS - 1] - pz[NS - 3], px[NS - 1] - px[NS - 3]);
    else W.base = Math.atan2(pz[0] - pz[2], px[0] - px[2]);
    W.phase = 0;
  }

  // ------------------------------------------------------------------ behaviour
  function log(msg) {
    const li = document.createElement('li');
    li.textContent = `${W.t.toFixed(1)}s · ${msg}`;
    const ul = $('log'); ul.prepend(li);
    while (ul.children.length > 30) ul.lastChild.remove();
  }
  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.style.opacity = 1;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.style.opacity = 0; }, 1800);
  }

  let lastOut = { back: 0, fwd: 0 };
  const DT = 0.01;

  function simStep() {
    W.t += DT;
    // smell: concentration at the nose
    const d = brain.drive; d.fill(0);
    if (W.food) {
      const c = Math.exp(-((px[0] - W.food.x) ** 2 + (pz[0] - W.food.z) ** 2) / (2 * 1100 * 1100));
      const rate = (c - W.lastC) / DT; W.lastC = c;
      W.dc += (rate - W.dc) * 0.05;
      const k = W.dc * 40;
      if (k > 0) { d[idx.ASEL] = clamp(k, 0, 1.2); d[idx.AIYL] = d[idx.AIYR] = clamp(k * 0.5, 0, 0.6); }
      else { d[idx.AWCL] = d[idx.AWCR] = clamp(-k, 0, 1.2); }
      if (Math.hypot(px[0] - W.food.x, pz[0] - W.food.z) < 45) {
        log('Found the food and ate it! 🍓'); toast('Yum! The worm found the food');
        W.food = null; foodMesh.visible = false;
      }
    }
    // spontaneous reversals, like real worms make every so often
    if (W.t > W.nextSpont) {
      brain.stimulate(['AIBL', 'AIBR', 'AVAL', 'AVAR', 'AVEL', 'AVER'], 2.2, 0.9);
      if (W.t > 1) log('AIB/AVA fired on their own (real worms reverse randomly now and then)');
      W.nextSpont = W.t + 15 + Math.random() * 30;
    }

    lastOut = brain.step(DT, bendAt);
    const B = lastOut.back, F = lastOut.fwd;

    // decide direction from the command neurons
    if (W.mode !== 'backward') {
      if (B > 0.3 && B > F + 0.1) {
        W.mode = 'backward'; W.revTime = 0; setLead('tail');
        log('Backward command neurons (AVA/AVD/AVE) won → reversing');
      }
    } else {
      W.revTime += DT;
      if (W.revTime > 1.2 && (B < 0.15 || F > B + 0.1)) {
        W.mode = 'forward'; setLead('head');
        if (W.revTime > 1.4 && Math.random() < 0.65) {
          W.turn = 1.8 + Math.random() * 1.0; W.turnSign = Math.random() < 0.5 ? -1 : 1;
          log('Reversal over → big turn (omega turn), then forward');
        } else log('Forward command neurons (AVB/PVC) took over → crawling forward');
      }
    }

    // speed and steering
    let v;
    if (W.mode === 'backward') v = 70 + 130 * B;
    else v = F < 0.08 ? 15 : 50 + 190 * F;
    W.speed += (v - W.speed) * 0.05;
    if (W.mode === 'forward') {
      if (W.turn > 0) { const a = Math.min(W.turn, 1.6 * DT); W.base += W.turnSign * a; W.turn -= a; }
      if (W.food) {
        const want = Math.atan2(W.food.z - pz[0], W.food.x - px[0]);
        W.base += clamp(angDiff(want, W.base), -1, 1) * 0.35 * DT;
      }
      if (Math.hypot(px[0], pz[0]) > PLATE_R - 250) {
        const want = Math.atan2(-pz[0], -px[0]);
        W.base += clamp(angDiff(want, W.base), -1, 1) * 1.2 * DT;
      }
      W.base += (Math.random() - 0.5) * 0.04;
    } else if (Math.hypot(px[NS - 1], pz[NS - 1]) > PLATE_R - 150) {
      W.revTime = Math.max(W.revTime, 1.3);
      brain.stimulate(TAIL, 1.5, 0.3);
    }
    advance(W.speed * DT);
    sampleBody();

    // tracks in the agar
    const tp = W.trail, hx = px[0], hz = pz[0];
    const last = tp[tp.length - 1];
    if (!last || Math.hypot(hx - last.x, hz - last.z) > 6) {
      tp.push({ x: hx, z: hz });
      if (tp.length > TRAIL_MAX) tp.shift();
    }
  }

  // ------------------------------------------------------------------ three.js scene
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#fff4f8');
  scene.fog = new THREE.Fog('#fff4f8', 2500, 6000);
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 20000);
  camera.position.set(-350, 620, 700);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 60;
  controls.maxDistance = 5000;
  controls.maxPolarAngle = Math.PI * 0.49;

  scene.add(new THREE.HemisphereLight('#ffffff', '#ffd3e3', 0.85));
  const sun = new THREE.DirectionalLight('#ffffff', 0.75);
  sun.position.set(300, 900, 400);
  scene.add(sun);

  // agar plate
  {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(256, 256, 30, 256, 256, 256);
    grd.addColorStop(0, '#ffeef5'); grd.addColorStop(0.9, '#ffe2ee'); grd.addColorStop(1, '#ffc9de');
    g.fillStyle = grd; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2500; i++) {
      g.fillStyle = `rgba(255,${180 + Math.random() * 60 | 0},${210 + Math.random() * 40 | 0},${Math.random() * 0.25})`;
      g.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
    }
    const tex = new THREE.CanvasTexture(c); tex.encoding = THREE.sRGBEncoding;
    const plate = new THREE.Mesh(new THREE.CircleGeometry(PLATE_R + 200, 96),
      new THREE.MeshLambertMaterial({ map: tex }));
    plate.rotation.x = -Math.PI / 2;
    plate.name = 'plate';
    scene.add(plate);
    var plateMesh = plate;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(PLATE_R + 200, 22, 12, 128),
      new THREE.MeshStandardMaterial({ color: '#ffd0e2', roughness: 0.3, transparent: true, opacity: 0.8 }));
    rim.rotation.x = -Math.PI / 2;
    scene.add(rim);
  }

  // tube helper: a ring mesh that follows the body
  function makeTube(rings, seg, material) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(rings * seg * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    const index = [];
    for (let k = 0; k < rings - 1; k++) for (let j = 0; j < seg; j++) {
      const a = k * seg + j, b = k * seg + (j + 1) % seg, c = (k + 1) * seg + j, d = (k + 1) * seg + (j + 1) % seg;
      index.push(a, c, b, b, c, d);
    }
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    return mesh;
  }
  const COS = [], SIN = [];
  function updateTube(mesh, rings, seg, s0, s1, radFn, offLz) {
    const pos = mesh.geometry.attributes.position.array;
    if (COS.length !== seg) { COS.length = SIN.length = 0; for (let j = 0; j < seg; j++) { COS.push(Math.cos(j / seg * 2 * Math.PI)); SIN.push(Math.sin(j / seg * 2 * Math.PI)); } }
    for (let k = 0; k < rings; k++) {
      const s = s0 + (s1 - s0) * k / (rings - 1);
      const u = clamp(s, 0, 1) * (NS - 1), kk = Math.min(NS - 2, Math.floor(u)), f = u - kk;
      const cx = px[kk] + (px[kk + 1] - px[kk]) * f, cz = pz[kk] + (pz[kk + 1] - pz[kk]) * f;
      let ax = nx[kk] + (nx[kk + 1] - nx[kk]) * f, az = nz[kk] + (nz[kk + 1] - nz[kk]) * f;
      const m = Math.hypot(ax, az) || 1; ax /= m; az /= m;
      const r = radFn(s);
      for (let j = 0; j < seg; j++) {
        const o = (k * seg + j) * 3, dz = offLz + COS[j] * r, dy = SIN[j] * r;
        pos[o] = cx + dz * ax; pos[o + 1] = Y0 + dy; pos[o + 2] = cz + dz * az;
      }
    }
    mesh.geometry.attributes.position.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  // skin
  const RS = 22;
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: '#ffb3cf', roughness: 0.35, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.25,
    transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, vertexColors: true });
  const skin = makeTube(NS, RS, skinMat);
  {
    const col = new Float32Array(NS * RS * 3);
    const a = new THREE.Color('#ffffff'), b = new THREE.Color('#ffd9e6');
    for (let k = 0; k < NS; k++) for (let j = 0; j < RS; j++) {
      const c = k % 2 ? a : b, o = (k * RS + j) * 3;
      col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b;
    }
    skin.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  skin.renderOrder = 10;
  scene.add(skin);

  // organs: pharynx (with its two bulbs), intestine, eggs
  const organs = new THREE.Group(); scene.add(organs);
  const pharMat = new THREE.MeshStandardMaterial({ color: '#ff9fb0', roughness: 0.5, transparent: true, opacity: 0.55 });
  const gutMat = new THREE.MeshStandardMaterial({ color: '#ffc6a8', roughness: 0.6, transparent: true, opacity: 0.42 });
  const pharynx = makeTube(40, 14, pharMat); organs.add(pharynx);
  const gut = makeTube(60, 14, gutMat); organs.add(gut);
  const pharR = s => 4.5 + 7 * Math.exp(-(((s - 0.068) / 0.016) ** 2)) + 8.5 * Math.exp(-(((s - 0.122) / 0.013) ** 2));
  const gutR = s => 11.5 * Math.min(1, (s - 0.14) / 0.04, (0.93 - s) / 0.08) + 1.5;
  const eggs = [];
  {
    const g = new THREE.SphereGeometry(1, 14, 10);
    const m = new THREE.MeshStandardMaterial({ color: '#fff0c9', roughness: 0.4, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 7; i++) {
      const e = new THREE.Mesh(g, m); e.scale.set(13, 8.5, 8.5);
      e.userData = { s: 0.43 + i * 0.022, lz: (i % 2 ? 7 : -5), lx: (i % 3 - 1) * 5 };
      organs.add(e); eggs.push(e);
    }
  }

  // muscles: 4 quadrants x ~24 cells
  const musNames = D.muscles;
  const musInfo = musNames.map(n => {
    const m = n.match(/^M([DV])([LR])(\d\d)$/);
    const dors = m[1] === 'D', left = m[2] === 'L', i = +m[3];
    return { dors, left, s: 0.115 + (i - 1) / 23.5 * 0.83 };
  });
  const musGeo = new THREE.BoxGeometry(1, 1, 1);
  const musMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 });
  const muscles = new THREE.InstancedMesh(musGeo, musMat, musNames.length);
  muscles.frustumCulled = false;
  scene.add(muscles);
  const MUS_REST = new THREE.Color('#ffc2d6'), MUS_ON = new THREE.Color('#e8336f');

  // neuron cell bodies
  const somaGeo = new THREE.SphereGeometry(1, 12, 10);
  const somaMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, emissive: '#331122', emissiveIntensity: 0.2 });
  const somas = new THREE.InstancedMesh(somaGeo, somaMat, NN);
  somas.frustumCulled = false;
  scene.add(somas);

  // nerve fibres (axons & dendrites) as line segments
  const fibOwner = [], fibLocal = [];
  D.neurons.forEach((n, i) => {
    for (const ln of n.l) for (let p = 0; p + 5 < ln.length; p += 3) {
      fibLocal.push(ln[p], ln[p + 1], ln[p + 2], ln[p + 3], ln[p + 4], ln[p + 5]);
      fibOwner.push(i);
    }
  });
  const NF = fibOwner.length;
  const fibGeo = new THREE.BufferGeometry();
  const fibPos = new Float32Array(NF * 6), fibCol = new Float32Array(NF * 6);
  fibGeo.setAttribute('position', new THREE.BufferAttribute(fibPos, 3).setUsage(THREE.DynamicDrawUsage));
  fibGeo.setAttribute('color', new THREE.BufferAttribute(fibCol, 3).setUsage(THREE.DynamicDrawUsage));
  const fibres = new THREE.LineSegments(fibGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 }));
  fibres.frustumCulled = false;
  scene.add(fibres);

  // connections of the selected neuron
  const conGeo = new THREE.BufferGeometry();
  const conPos = new Float32Array(600 * 6), conCol = new Float32Array(600 * 6);
  conGeo.setAttribute('position', new THREE.BufferAttribute(conPos, 3).setUsage(THREE.DynamicDrawUsage));
  conGeo.setAttribute('color', new THREE.BufferAttribute(conCol, 3).setUsage(THREE.DynamicDrawUsage));
  const conLines = new THREE.LineSegments(conGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthTest: false }));
  conLines.frustumCulled = false; conLines.renderOrder = 20;
  scene.add(conLines);

  // tracks
  const TRAIL_MAX = 3000;
  const trailGeo = new THREE.BufferGeometry();
  const trailPos = new Float32Array(TRAIL_MAX * 3);
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: '#f3a6c4', transparent: true, opacity: 0.7 }));
  trail.frustumCulled = false;
  scene.add(trail);

  // food
  const foodMesh = new THREE.Mesh(new THREE.CylinderGeometry(70, 80, 6, 40),
    new THREE.MeshStandardMaterial({ color: '#ffe08a', roughness: 0.8, transparent: true, opacity: 0.9 }));
  foodMesh.visible = false; scene.add(foodMesh);

  // touch ripple
  const ripple = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48),
    new THREE.MeshBasicMaterial({ color: '#e2588f', transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false }));
  ripple.rotation.x = -Math.PI / 2; ripple.renderOrder = 30; scene.add(ripple);
  let rippleT = 99;
  function showRipple(x, z) { ripple.position.set(x, Y0 * 2 + 4, z); rippleT = 0; }

  // ------------------------------------------------------------------ drawing per frame
  const M4 = new THREE.Matrix4(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3();
  const Q = new THREE.Vector3(), S = new THREE.Vector3(), COL = new THREE.Color();
  const somaWorld = new Float32Array(NN * 3);
  let selected = -1;
  const layers = { skin: true, mus: true, neu: true, fib: true, org: true, trk: true };

  function draw() {
    // skin & organs
    skin.visible = layers.skin;
    if (layers.skin) updateTube(skin, NS, RS, 0, 1, s => radius(s) * SKIN, 0);
    organs.visible = layers.org;
    if (layers.org) {
      updateTube(pharynx, 40, 14, 0.004, 0.135, pharR, 0);
      updateTube(gut, 60, 14, 0.14, 0.93, gutR, -1.5);
      for (const e of eggs) {
        const u = e.userData; bodyPoint(u.s, u.lx, u.lz, tmp); e.position.set(tmp.x, tmp.y, tmp.z);
        const k = Math.round(u.s * (NS - 1)); e.rotation.set(0, -Math.atan2(tz[k], tx[k]), 0);
      }
    }

    // muscles
    muscles.visible = layers.mus;
    if (layers.mus) {
      musInfo.forEach((m, i) => {
        const r = radius(m.s) * 0.84;
        const a = Math.PI / 4;
        const lz = (m.dors ? 1 : -1) * Math.cos(a) * r, lx = (m.left ? 1 : -1) * Math.sin(a) * r;
        bodyPoint(m.s, lx, lz, tmp);
        const k = Math.min(NS - 1, Math.round(m.s * (NS - 1)));
        const bend = bendAt(m.s) * (m.dors ? 1 : -1);
        const nmj = clamp(brain.muscle[i] / 1.2, 0, 1);
        const act = clamp(0.6 * Math.max(0, bend) + 0.4 * nmj, 0, 1);
        V1.set(tx[k], 0, tz[k]);                 // along the body
        V2.set(0, 1, 0);                         // left/right
        V3.set(nx[k], 0, nz[k]);                 // dorsal/ventral
        M4.makeBasis(V1, V2, V3);
        M4.scale(S.set(L * 0.83 / 24 * 0.92, 7 - 1.5 * act, 9 + 3 * act));
        M4.setPosition(tmp.x, tmp.y, tmp.z);
        muscles.setMatrixAt(i, M4);
        COL.copy(MUS_REST).lerp(MUS_ON, act);
        muscles.setColorAt(i, COL);
      });
      muscles.instanceMatrix.needsUpdate = true;
      muscles.instanceColor.needsUpdate = true;
    }

    // neurons
    for (let i = 0; i < NN; i++) {
      const s = D.neurons[i].s;
      bodyPoint(s[0], s[1], s[2], tmp);
      somaWorld[i * 3] = tmp.x; somaWorld[i * 3 + 1] = tmp.y; somaWorld[i * 3 + 2] = tmp.z;
    }
    somas.visible = layers.neu;
    if (layers.neu) {
      for (let i = 0; i < NN; i++) {
        const a = brain.activity(i), dead = brain.ablated[i];
        const sc = (kind[i] === 'sensory' ? 2.6 : 2.3) * (1 + 0.7 * a) * (i === selected ? 2.2 : 1) * (dead ? 0.7 : 1);
        M4.makeScale(sc, sc, sc);
        M4.setPosition(somaWorld[i * 3], somaWorld[i * 3 + 1], somaWorld[i * 3 + 2]);
        somas.setMatrixAt(i, M4);
        if (dead) COL.copy(DEAD); else COL.copy(KIND_COL[kind[i]]).lerp(GOLD, a);
        somas.setColorAt(i, COL);
      }
      somas.instanceMatrix.needsUpdate = true;
      somas.instanceColor.needsUpdate = true;
    }

    // fibres
    fibres.visible = layers.fib;
    if (layers.fib) {
      for (let f = 0; f < NF; f++) {
        const o = f * 6, own = fibOwner[f];
        bodyPoint(fibLocal[o], fibLocal[o + 1], fibLocal[o + 2], tmp);
        fibPos[o] = tmp.x; fibPos[o + 1] = tmp.y; fibPos[o + 2] = tmp.z;
        bodyPoint(fibLocal[o + 3], fibLocal[o + 4], fibLocal[o + 5], tmp);
        fibPos[o + 3] = tmp.x; fibPos[o + 4] = tmp.y; fibPos[o + 5] = tmp.z;
        const a = brain.activity(own);
        if (brain.ablated[own]) COL.copy(DEAD);
        else {
          COL.copy(KIND_COL[kind[own]]).lerp(GOLD, a);
          if (selected >= 0 && own !== selected) COL.lerp(MUS_REST, 0.6);
        }
        fibCol[o] = fibCol[o + 3] = COL.r; fibCol[o + 1] = fibCol[o + 4] = COL.g; fibCol[o + 2] = fibCol[o + 5] = COL.b;
      }
      fibGeo.attributes.position.needsUpdate = true;
      fibGeo.attributes.color.needsUpdate = true;
    }

    // selected neuron's connections
    let nc = 0;
    if (selected >= 0 && partnerCache) {
      const add = (j, color) => {
        if (nc >= 600 || j >= NN) return;
        const o = nc * 6;
        conPos[o] = somaWorld[selected * 3]; conPos[o + 1] = somaWorld[selected * 3 + 1]; conPos[o + 2] = somaWorld[selected * 3 + 2];
        conPos[o + 3] = somaWorld[j * 3]; conPos[o + 4] = somaWorld[j * 3 + 1]; conPos[o + 5] = somaWorld[j * 3 + 2];
        conCol[o] = conCol[o + 3] = color.r; conCol[o + 1] = conCol[o + 4] = color.g; conCol[o + 2] = conCol[o + 5] = color.b;
        nc++;
      };
      for (const [j, , sg] of partnerCache.out) add(j, sg < 0 ? C_INH : C_EXC);
      for (const [j, , sg] of partnerCache.inn) add(j, sg < 0 ? C_INH : C_IN);
      for (const [j] of partnerCache.gaps) add(j, C_GAP);
    }
    conGeo.setDrawRange(0, nc * 2);
    conGeo.attributes.position.needsUpdate = true;
    conGeo.attributes.color.needsUpdate = true;

    // tracks
    trail.visible = layers.trk;
    const tp = W.trail;
    for (let i = 0; i < tp.length; i++) { trailPos[i * 3] = tp[i].x; trailPos[i * 3 + 1] = 0.6; trailPos[i * 3 + 2] = tp[i].z; }
    trailGeo.setDrawRange(0, tp.length);
    trailGeo.attributes.position.needsUpdate = true;
  }
  const C_EXC = new THREE.Color('#e2588f'), C_IN = new THREE.Color('#ff9ec4'), C_INH = new THREE.Color('#6f6cff'), C_GAP = new THREE.Color('#1fae8a');

  // ------------------------------------------------------------------ chart
  const chart = $('chart'), cx2 = chart.getContext('2d');
  const TRACES = [
    { label: 'Backward (AVA)', ids: ['AVAL', 'AVAR'], color: '#e2588f' },
    { label: 'Forward (AVB)', ids: ['AVBL', 'AVBR'], color: '#23b893' },
    { label: 'Nose sensor (ASH)', ids: ['ASHL', 'ASHR'], color: '#9b7bff' },
    { label: 'Tail sensor (PLM)', ids: ['PLML', 'PLMR'], color: '#f5a623' },
  ];
  $('clegend').innerHTML = TRACES.map(t => `<span><i style="background:${t.color}"></i>${t.label}</span>`).join('') +
    '<span id="selLegend" style="display:none"><i style="background:#5b3448"></i><b id="selLegendName"></b></span>';
  const HIST = 240;                          // 12 s at 20 samples/s
  let hist = TRACES.map(() => []), selHist = [];
  let histClock = 0;
  function recordChart() {
    TRACES.forEach((t, k) => {
      const a = t.ids.reduce((s, n) => s + brain.activity(idx[n]), 0) / t.ids.length;
      hist[k].push(a); if (hist[k].length > HIST) hist[k].shift();
    });
    selHist.push(selected >= 0 ? brain.activity(selected) : 0);
    if (selHist.length > HIST) selHist.shift();
  }
  function drawChart() {
    const w = chart.clientWidth, h = chart.clientHeight, dpr = Math.min(2, window.devicePixelRatio);
    if (chart.width !== w * dpr) { chart.width = w * dpr; chart.height = h * dpr; }
    cx2.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx2.clearRect(0, 0, w, h);
    cx2.strokeStyle = '#f6cfe0'; cx2.lineWidth = 1;
    for (let g = 0; g <= 4; g++) { const y = 4 + (h - 8) * g / 4; cx2.beginPath(); cx2.moveTo(0, y); cx2.lineTo(w, y); cx2.stroke(); }
    const line = (arr, color, dash) => {
      cx2.strokeStyle = color; cx2.lineWidth = 2; cx2.setLineDash(dash || []);
      cx2.beginPath();
      arr.forEach((a, i) => { const x = w - (arr.length - 1 - i) * (w / (HIST - 1)), y = h - 4 - a * (h - 8); i ? cx2.lineTo(x, y) : cx2.moveTo(x, y); });
      cx2.stroke(); cx2.setLineDash([]);
    };
    TRACES.forEach((t, k) => line(hist[k], t.color));
    if (selected >= 0) line(selHist, '#5b3448', [4, 3]);
  }

  // ------------------------------------------------------------------ UI
  const status = {
    forward: ['Crawling forward', '#23b893'],
    backward: ['Reversing!', '#e2588f'],
  };
  function updateUI() {
    let label = status[W.mode][0], col = status[W.mode][1];
    if (W.mode === 'forward' && W.turn > 0) { label = 'Turning around'; col = '#9b7bff'; }
    if (W.mode === 'forward' && lastOut.fwd < 0.08) { label = 'Resting'; col = '#c9a0b4'; }
    if (W.mode === 'forward' && W.food && W.turn <= 0 && lastOut.fwd >= 0.08) label = 'Smelling food… heading there';
    if (paused) { label = 'Paused'; col = '#c9a0b4'; }
    $('mode').textContent = label; $('dot').style.background = col;
    $('spd').textContent = Math.round(W.speed);
    let n = 0; for (let i = 0; i < NN; i++) if (brain.activity(i) > 0.2) n++;
    $('nact').textContent = n;
    $('clock').textContent = W.t.toFixed(1);
    if (selected >= 0) $('iBar').style.width = (brain.activity(selected) * 100) + '%';
  }

  function touch(which) {
    if (which === 'nose') {
      brain.stimulate(NOSE, 1.5, 1.5);
      showRipple(px[0], pz[0]);
      log('You touched its nose → ASH, FLP, OLQ, ALM, AVM fire');
    } else {
      brain.stimulate(TAIL, 1.5, 1.5);
      showRipple(px[NS - 1], pz[NS - 1]);
      log('You touched its tail → PLM fires');
    }
  }

  let partnerCache = null;
  function select(i) {
    selected = i;
    const box = $('info');
    if (i < 0) { box.hidden = true; partnerCache = null; $('selLegend').style.display = 'none'; return; }
    const n = D.neurons[i];
    partnerCache = brain.partners(i);
    box.hidden = false;
    $('iName').textContent = n.n;
    const where = n.s[0] < 0.17 ? 'head' : n.s[0] > 0.85 ? 'tail' : 'body';
    const kc = { sensory: '#ff4f9a', inter: '#9b7bff', motor: '#23b893' }[kind[i]];
    const kname = { sensory: 'sensory', inter: 'interneuron', motor: 'motor' }[kind[i]];
    $('iTags').innerHTML = `<span class="tag" style="background:${kc}">${kname}</span>` +
      `<span class="tag" style="background:#c48aa6">${where}</span>` +
      (n.nt.length ? `<span class="tag" style="background:#b98a5e">${n.nt.join(', ')}</span>` : '') +
      (n.g ? '<span class="tag" style="background:#6f6cff">inhibitory</span>' : '');
    $('iNote').textContent = noteFor(n.n);
    const chips = (list, cls) => list.slice(0, 14).map(([j, w, sg]) => {
      const nm = j < NN ? D.neurons[j].n : D.muscles[j - NN] + ' (muscle)';
      return `<span class="chip ${cls || ''} ${sg < 0 ? 'inh' : ''}" data-j="${j}" title="${w} synapses">${nm} <small>${w}</small></span>`;
    }).join('') + (list.length > 14 ? `<span class="chip" style="cursor:default">+${list.length - 14} more</span>` : '') || '<small>none</small>';
    $('iOut').innerHTML = chips(partnerCache.out);
    $('iIn').innerHTML = chips(partnerCache.inn);
    $('iGap').innerHTML = chips(partnerCache.gaps, 'gap');
    $('iAblate').textContent = brain.ablated[i] ? 'Switch back on' : 'Switch off';
    $('iAblate').classList.toggle('on', !!brain.ablated[i]);
    $('selLegend').style.display = ''; $('selLegendName').textContent = n.n;
    selHist = [];
  }
  $('info').addEventListener('click', e => {
    const c = e.target.closest('.chip[data-j]');
    if (c && +c.dataset.j < NN) select(+c.dataset.j);
  });
  $('infoClose').onclick = () => select(-1);
  $('iZap').onclick = () => {
    if (selected < 0) return;
    brain.stimulate([D.neurons[selected].n], 2, 1.5);
    log(`You zapped ${D.neurons[selected].n} ⚡`);
  };
  $('iAblate').onclick = () => {
    if (selected < 0) return;
    const n = D.neurons[selected].n;
    brain.ablated[selected] = brain.ablated[selected] ? 0 : 1;
    log(brain.ablated[selected] ? `You switched off ${n}` : `You switched ${n} back on`);
    select(selected);
  };

  const dl = $('names');
  dl.innerHTML = D.neurons.map(n => `<option value="${n.n}">`).join('');
  $('search').addEventListener('change', e => {
    const q = e.target.value.trim().toUpperCase();
    let i = idx[q];
    if (i === undefined) i = D.neurons.findIndex(n => n.n.startsWith(q));
    if (i >= 0) { select(i); e.target.value = ''; }
  });

  let paused = false, simSpeed = 1, follow = true, foodMode = false;
  $('bNose').onclick = () => touch('nose');
  $('bTail').onclick = () => touch('tail');
  $('bPause').onclick = () => { paused = !paused; $('bPause').textContent = paused ? 'Play' : 'Pause'; $('bPause').classList.toggle('on', paused); };
  $('bFollow').onclick = () => { follow = !follow; $('bFollow').classList.toggle('on', follow); };
  $('bFood').onclick = () => {
    foodMode = !foodMode; $('bFood').classList.toggle('on', foodMode); canvas.classList.toggle('food', foodMode);
    if (foodMode) toast('Click anywhere on the plate to drop food');
  };
  $('bReset').onclick = () => {
    brain = WormBrain.createBrain(D);
    resetBody(); hist = TRACES.map(() => []); selHist = [];
    foodMesh.visible = false; $('log').innerHTML = '';
    if (selected >= 0) select(selected);
    log('New worm hatched');
  };
  $('speed').oninput = e => { simSpeed = +e.target.value; $('speedv').textContent = simSpeed + '×'; };
  for (const [id, key] of [['lSkin', 'skin'], ['lMus', 'mus'], ['lNeu', 'neu'], ['lFib', 'fib'], ['lOrg', 'org'], ['lTrk', 'trk']])
    $(id).onchange = e => { layers[key] = e.target.checked; };
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); $('bPause').click(); }
    if (e.key === 'n' || e.key === 'N') touch('nose');
    if (e.key === 't' || e.key === 'T') touch('tail');
    if (e.key === 'Escape') select(-1);
  });

  // picking: nearest neuron on screen, else the body, else the plate
  const raycaster = new THREE.Raycaster(), mouse = new THREE.Vector2();
  function nearestSoma(cx, cy, maxPx) {
    if (!layers.neu) return -1;
    const rect = canvas.getBoundingClientRect();
    let best = -1, bd = maxPx * maxPx;
    for (let i = 0; i < NN; i++) {
      Q.set(somaWorld[i * 3], somaWorld[i * 3 + 1], somaWorld[i * 3 + 2]).project(camera);
      if (Q.z > 1) continue;
      const sx = (Q.x + 1) / 2 * rect.width, sy = (1 - Q.y) / 2 * rect.height;
      const d = (sx - cx) ** 2 + (sy - cy) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  let down = null;
  canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
    down = null;
    const rect = canvas.getBoundingClientRect();
    const cxp = e.clientX - rect.left, cyp = e.clientY - rect.top;
    mouse.set(cxp / rect.width * 2 - 1, -(cyp / rect.height) * 2 + 1);
    raycaster.setFromCamera(mouse, camera);
    if (foodMode) {
      const hit = raycaster.intersectObject(plateMesh)[0];
      if (hit) {
        W.food = { x: hit.point.x, z: hit.point.z }; W.lastC = 0; W.dc = 0;
        foodMesh.position.set(hit.point.x, 3, hit.point.z); foodMesh.visible = true;
        log('You dropped some bacteria (worm food)');
        foodMode = false; $('bFood').classList.remove('on'); canvas.classList.remove('food');
      }
      return;
    }
    const i = nearestSoma(cxp, cyp, 9);
    if (i >= 0) { select(i); return; }
    const hit = layers.skin && raycaster.intersectObject(skin)[0];
    if (hit) {
      let bk = 0, bd = Infinity;
      for (let k = 0; k < NS; k++) { const d = (px[k] - hit.point.x) ** 2 + (pz[k] - hit.point.z) ** 2; if (d < bd) { bd = d; bk = k; } }
      touch(bk < NS / 2 ? 'nose' : 'tail');
    }
  });
  canvas.addEventListener('pointermove', e => {
    const tip = $('tip');
    if (e.buttons) { tip.style.display = 'none'; return; }
    const rect = canvas.getBoundingClientRect();
    const i = nearestSoma(e.clientX - rect.left, e.clientY - rect.top, 9);
    if (i >= 0) {
      tip.textContent = `${D.neurons[i].n} · ${({ sensory: 'sensory', inter: 'interneuron', motor: 'motor' })[kind[i]]}`;
      tip.style.left = e.clientX + 'px'; tip.style.top = e.clientY + 'px'; tip.style.display = 'block';
      canvas.style.cursor = 'pointer';
    } else { tip.style.display = 'none'; canvas.style.cursor = ''; }
  });

  // ------------------------------------------------------------------ main loop
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();

  resetBody();
  // let the worm settle into its crawl before showing it
  for (let i = 0; i < 400; i++) simStep();
  W.t = 0; W.trail.length = 0; W.nextSpont = 12 + Math.random() * 10;
  $('log').innerHTML = '';
  log('Worm is awake and crawling');
  {
    const c = L / 2 | 0, mx = px[NS >> 1], mz = pz[NS >> 1];
    controls.target.set(mx, Y0, mz);
    camera.position.set(mx - 350, 620, mz + 700);
    void c;
  }

  let lastT = performance.now(), acc = 0, chartAcc = 0;
  const prevTarget = new THREE.Vector3();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    if (!paused) {
      acc += dt * simSpeed;
      let steps = 0;
      while (acc >= DT && steps < 40) { simStep(); acc -= DT; steps++; chartAcc += DT; if (chartAcc >= 0.05) { chartAcc -= 0.05; recordChart(); } }
      if (steps >= 40) acc = 0;
    }
    draw();
    if (follow) {
      const k = NS >> 1;
      prevTarget.copy(controls.target);
      controls.target.lerp(V1.set(px[k], Y0, pz[k]), 0.06);
      camera.position.add(V2.copy(controls.target).sub(prevTarget));
    }
    if (rippleT < 1) {
      rippleT += dt * 1.3;
      const s = 20 + 160 * rippleT; ripple.scale.set(s, s, s); ripple.material.opacity = 0.8 * (1 - rippleT);
    } else ripple.material.opacity = 0;
    if (foodMesh.visible) foodMesh.rotation.y += dt * 0.3;
    controls.update();
    renderer.render(scene, camera);
    drawChart();
    updateUI();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
