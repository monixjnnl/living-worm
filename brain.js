// brain.js - a simplified simulation of the C. elegans nervous system.
// Wiring (who connects to whom, how many synapses, chemical vs electrical)
// is the real hermaphrodite connectome from OpenWorm's c302 data
// (Cook et al. 2019). The neuron model itself is simplified: each neuron is a
// single number (activity 0..1) instead of a detailed electrical cell.
(function (root) {
  'use strict';

  const MOTOR_RE = /^(DA|DB|DD|VA|VB|VD|AS|VC)\d\d$/;
  const BACK_CMD = ['AVAL', 'AVAR', 'AVDL', 'AVDR', 'AVEL', 'AVER'];
  const FWD_CMD = ['AVBL', 'AVBR', 'PVCL', 'PVCR'];

  function createBrain(D, opts) {
    const P = Object.assign({
      gain: 0.2,    // chemical synapse strength
      gap: 0.25,    // gap junction (electrical synapse) strength
      th: 0.5,      // firing threshold
      mi: 2,        // forward vs backward command competition
      tonic: 0.8,   // resting forward drive (worms crawl forward by default)
      noise: 0.05,
      tau: 0.1,     // seconds
      prop: 1.2,    // stretch-receptor feedback onto motor neurons
      motorBack: 0.1, // how strongly motor neurons talk back to the brain
      sensory: 2,   // extra strength of sensory neuron outputs
      globalInh: 3, // stand-in for the many inhibitory synapses: busier brain -> more inhibition
      adapt: 0.3,     // neurons tire when they fire for a long time
      adaptTau: 2,  // seconds
    }, opts || {});

    const N = D.neurons.length;
    const NM = D.muscles.length;
    const names = D.neurons.map(n => n.n);
    const idx = {};
    names.forEach((n, i) => { idx[n] = i; });

    // ---- build the synapse lists ----
    const chemPre = [], chemPost = [], chemW = [];
    const inAbs = new Float64Array(N);
    const gapRaw = new Map();
    const nmjM = [], nmjPre = [], nmjW = [];
    const mAbs = new Float64Array(NM);
    for (const [a, b, w, sg] of D.edges) {
      if (b >= N) { nmjM.push(b - N); nmjPre.push(a); nmjW.push(w * sg); mAbs[b - N] += Math.abs(w); continue; }
      if (w < 0) {
        const k = a < b ? a * 1000 + b : b * 1000 + a;
        gapRaw.set(k, Math.max(gapRaw.get(k) || 0, -w));
      } else {
        chemPre.push(a); chemPost.push(b); chemW.push(w * sg); inAbs[b] += w;
      }
    }
    const isMotorName = i => MOTOR_RE.test(D.neurons[i].n);
    const isSensory = i => (D.neurons[i].t || []).includes('sensory') && !isMotorName(i);
    const back = (pre, post) => (isMotorName(pre) && !isMotorName(post)) ? P.motorBack : (isSensory(pre) ? P.sensory : 1);
    for (let e = 0; e < chemW.length; e++) chemW[e] *= back(chemPre[e], chemPost[e]) * P.gain / Math.sqrt(inAbs[chemPost[e]] + 1);
    const gsum = new Float64Array(N);
    const gapA = [], gapB = [], gapW = [];
    for (const [k, w] of gapRaw) {
      const a = Math.floor(k / 1000), b = k % 1000;
      gapA.push(a); gapB.push(b); gapW.push(w); gsum[a] += w; gsum[b] += w;
    }
    // each gap junction pushes both ways
    const gI = [], gJ = [], gW = [];
    for (let e = 0; e < gapW.length; e++) {
      const a = gapA[e], b = gapB[e], w = gapW[e];
      gI.push(a); gJ.push(b); gW.push(back(b, a) * P.gap * w / Math.sqrt(gsum[a] + 1));
      gI.push(b); gJ.push(a); gW.push(back(a, b) * P.gap * w / Math.sqrt(gsum[b] + 1));
    }
    for (let e = 0; e < nmjW.length; e++) nmjW[e] /= Math.sqrt(mAbs[nmjM[e]] + 1);

    // typed arrays for speed
    const cPre = Int32Array.from(chemPre), cPost = Int32Array.from(chemPost), cW = Float64Array.from(chemW);
    const GI = Int32Array.from(gI), GJ = Int32Array.from(gJ), GW = Float64Array.from(gW);
    const mM = Int32Array.from(nmjM), mPre = Int32Array.from(nmjPre), mW = Float64Array.from(nmjW);

    const B = BACK_CMD.map(n => idx[n]);
    const F = FWD_CMD.map(n => idx[n]);
    const isF = new Uint8Array(N); F.forEach(i => { isF[i] = 1; });
    const isB = new Uint8Array(N); B.forEach(i => { isB[i] = 1; });

    // motor neurons: class + position along the body for stretch feedback
    const motorCls = new Array(N).fill(null);
    const somaS = new Float64Array(N);
    D.neurons.forEach((n, i) => {
      somaS[i] = n.s[0];
      const m = n.n.match(MOTOR_RE);
      if (m) motorCls[i] = m[1];
    });

    const v = new Float64Array(N), r = new Float64Array(N), fatigue = new Float64Array(N);
    const inp = new Float64Array(N), ext = new Float64Array(N);
    const ablated = new Uint8Array(N);
    const drive = new Float64Array(N); // steady outside input (e.g. smell), set by the page
    const muscle = new Float64Array(NM);
    let stims = [];
    let t = 0;

    let spare = null;
    function gauss() {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u = 0, w = 0;
      while (u === 0) u = Math.random();
      w = Math.random();
      const m = Math.sqrt(-2 * Math.log(u));
      spare = m * Math.sin(2 * Math.PI * w);
      return m * Math.cos(2 * Math.PI * w);
    }

    function stimulate(list, amount, duration, label) {
      const ids = list.map(n => idx[n]).filter(i => i !== undefined);
      stims.push({ ids, amount, until: t + duration, label });
    }

    // bend(s) -> body curvature at position s (0 = nose, 1 = tail), -1..1, + = dorsal bend
    function step(dt, bend) {
      t += dt;
      ext.fill(0);
      stims = stims.filter(s => s.until > t);
      for (const s of stims) for (const i of s.ids) ext[i] += s.amount;
      for (let i = 0; i < N; i++) ext[i] += drive[i];

      for (let i = 0; i < N; i++) r[i] = ablated[i] ? 0 : Math.min(1, Math.max(0, v[i]));
      inp.fill(0);
      for (let e = 0; e < cW.length; e++) inp[cPost[e]] += cW[e] * r[cPre[e]];
      for (let e = 0; e < GW.length; e++) inp[GI[e]] += GW[e] * r[GJ[e]];

      let Bm = 0, Fm = 0;
      for (const i of B) Bm += r[i];
      for (const i of F) Fm += r[i];
      Bm /= B.length; Fm /= F.length;
      let mean = 0;
      for (let i = 0; i < N; i++) mean += r[i];
      mean /= N;
      const gInh = P.globalInh * mean;

      for (let i = 0; i < N; i++) {
        let x = inp[i] - P.th + P.noise * gauss() + ext[i] - gInh - P.adapt * fatigue[i];
        fatigue[i] += dt / P.adaptTau * (r[i] - fatigue[i]);
        if (isB[i]) x -= P.mi * Fm;
        if (isF[i]) x -= P.mi * Bm;
        if (isF[i]) x += P.tonic;
        const c = motorCls[i];
        if (c && bend) {
          const k = bend(somaS[i]);
          const g = P.prop;
          switch (c) {
            case 'DB': x += g * k * Fm * 2; break;
            case 'VB': x -= g * k * Fm * 2; break;
            case 'DA': case 'AS': x += g * k * Bm * 2; break;
            case 'VA': x -= g * k * Bm * 2; break;
            case 'DD': x -= g * k * (Fm + Bm) * 2; break;
            case 'VD': case 'VC': x += g * k * (Fm + Bm) * 2; break;
          }
        }
        v[i] += dt / P.tau * (-v[i] + Math.tanh(x));
        if (ablated[i]) v[i] = 0;
      }

      muscle.fill(0);
      for (let e = 0; e < mW.length; e++) muscle[mM[e]] += mW[e] * r[mPre[e]];
      return { back: Bm, fwd: Fm };
    }

    function activity(i) { return ablated[i] ? 0 : Math.min(1, Math.max(0, v[i])); }

    // partners for the info panel
    function partners(i) {
      const out = [], inn = [], gaps = [];
      for (const [a, b, w, sg] of D.edges) {
        if (w < 0) {
          if (a === i && b < N) gaps.push([b, -w]);
        } else if (a === i) out.push([b, w, sg]);
        else if (b === i) inn.push([a, w, sg]);
      }
      const merge = arr => {
        const m = new Map();
        for (const [j, w, sg] of arr) {
          const o = m.get(j) || [j, 0, sg]; o[1] += w; m.set(j, o);
        }
        return [...m.values()].sort((x, y) => y[1] - x[1]);
      };
      return { out: merge(out), inn: merge(inn), gaps: merge(gaps) };
    }

    return {
      N, NM, names, idx, v, ablated, muscle, drive, P,
      step, stimulate, activity, partners,
      get time() { return t; },
      get stims() { return stims; },
      BACK_CMD, FWD_CMD,
    };
  }

  root.WormBrain = { createBrain };
})(typeof window !== 'undefined' ? window : globalThis);
