// All sound is synthesised with Web Audio. No files, no copyright lawyers.
let ctx = null;
let master = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = Number(localStorage.getItem('nhf.vol') ?? 0.6);
  master.connect(ctx.destination);
}

function env(g, t, a, peak, d) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

let noiseBuf = null;
function noise() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  return s;
}

function partials(freqs, t, vol, decay, type = 'sine') {
  const out = ctx.createGain();
  out.connect(master);
  freqs.forEach(([f, a, dk], i) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    env(g, t, 0.002, a * vol, decay * (dk ?? 1));
    o.connect(g).connect(out);
    o.start(t); o.stop(t + decay * (dk ?? 1) + 0.05);
  });
}

// Distance attenuation helper: vol 0..1 based on distance in metres.
export function distVol(d) { return Math.max(0, Math.min(1, 1 - d / 40)); }

export function getVolume() { return Number(localStorage.getItem('nhf.vol') ?? 0.6); }
export function setVolume(v) {
  localStorage.setItem('nhf.vol', String(v));
  if (master) master.gain.value = v;
}

export const sfx = {
  // frying pan meets skull: inharmonic metal partials + a thunk
  bonk(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    partials([[210, 0.5], [580, 0.35, 0.8], [1134, 0.25, 0.6], [1876, 0.15, 0.4], [2790, 0.08, 0.3]], t, vol * 0.6, 1.4);
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 900;
    env(g, t, 0.001, 0.6 * vol, 0.06);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.1);
  },
  // the global backstab DING
  ding(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    partials([[1568, 0.4], [3136, 0.2, 0.7], [4704, 0.1, 0.5], [2093, 0.15, 0.8]], t, vol, 2.2);
  },
  // rubber chicken: squeaky vibrato scream through two formants, plus a pop
  chicken(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), lfo = ctx.createOscillator(), lfoG = ctx.createGain();
    o.type = 'sawtooth';
    const base = 650 + Math.random() * 200;
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * 2.1, t + 0.07);
    o.frequency.exponentialRampToValueAtTime(base * 0.7, t + 0.45);
    lfo.frequency.value = 28; lfoG.gain.value = 90;
    lfo.connect(lfoG).connect(o.frequency);
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 1400; f1.Q.value = 4;
    const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2600; f2.Q.value = 6;
    const g = ctx.createGain();
    env(g, t, 0.01, 0.9 * vol, 0.45);
    o.connect(f1).connect(g); o.connect(f2).connect(g);
    g.connect(master);
    o.start(t); lfo.start(t); o.stop(t + 0.5); lfo.stop(t + 0.5);
    const n = noise(), nf = ctx.createBiquadFilter(), ng = ctx.createGain();
    nf.type = 'lowpass'; nf.frequency.value = 1800;
    env(ng, t, 0.001, 0.7 * vol, 0.12);
    n.connect(nf).connect(ng).connect(master); n.start(t); n.stop(t + 0.15);
  },
  // egg launcher: hollow "fwoomp" + rising whistle
  eggLaunch(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(260, t + 0.12);
    env(g, t, 0.005, 0.6 * vol, 0.18);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.22);
    const w = ctx.createOscillator(), wg = ctx.createGain();
    w.type = 'sine';
    w.frequency.setValueAtTime(900, t + 0.05); w.frequency.exponentialRampToValueAtTime(1700, t + 0.5);
    env(wg, t + 0.05, 0.05, 0.06 * vol, 0.4);
    w.connect(wg).connect(master); w.start(t + 0.05); w.stop(t + 0.6);
  },
  splat(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(2400, t); f.frequency.exponentialRampToValueAtTime(250, t + 0.35);
    env(g, t, 0.003, 0.9 * vol, 0.35);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.4);
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25);
    env(og, t, 0.003, 0.7 * vol, 0.25);
    o.connect(og).connect(master); o.start(t); o.stop(t + 0.3);
  },
  // hit confirmation for the attacker: tiny wooden tick
  hitTick(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    partials([[1800, 0.25], [2700, 0.12]], t, vol, 0.06, 'triangle');
  },
  // cartoon "oof" when you get hurt
  oof(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth';
    const b = 190 + Math.random() * 60;
    o.frequency.setValueAtTime(b, t); o.frequency.exponentialRampToValueAtTime(b * 0.6, t + 0.22);
    f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 3;
    env(g, t, 0.01, 0.7 * vol, 0.22);
    o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + 0.26);
  },
  swish(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.15);
    env(g, t, 0.02, 0.35 * vol, 0.14);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.2);
  },
  // wah wah wah wahhhhh
  trombone(vol = 1) {
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.05;
    const notes = [[196, 0.42], [185, 0.42], [174.6, 0.42], [164.8, 1.5]];
    let t = t0;
    const out = ctx.createGain();
    out.gain.value = 0.5 * vol;
    out.connect(master);
    for (const [f, d] of notes) {
      const o = ctx.createOscillator(), o2 = ctx.createOscillator(), filt = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o2.type = 'sawtooth';
      o.frequency.value = f; o2.frequency.value = f * 1.005;
      filt.type = 'lowpass'; filt.Q.value = 5;
      // the "wah": filter opens then closes on every note
      filt.frequency.setValueAtTime(300, t);
      filt.frequency.exponentialRampToValueAtTime(1500, t + 0.12);
      filt.frequency.exponentialRampToValueAtTime(450, t + d);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9, t + 0.04);
      g.gain.setValueAtTime(0.9, t + d - 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      if (d > 1) {
        // sad wobbly vibrato on the last note
        const lfo = ctx.createOscillator(), lg = ctx.createGain();
        lfo.frequency.value = 5.5; lg.gain.value = 5;
        lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency);
        lfo.start(t); lfo.stop(t + d);
      }
      o.connect(filt); o2.connect(filt); filt.connect(g).connect(out);
      o.start(t); o2.start(t); o.stop(t + d + 0.02); o2.stop(t + d + 0.02);
      t += d;
    }
  },
  // falling-over slide whistle
  slide(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1900, t);
    o.frequency.exponentialRampToValueAtTime(380, t + 0.55);
    env(g, t, 0.03, 0.22 * vol, 0.55);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.62);
  },
  pop(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(400, t); o.frequency.exponentialRampToValueAtTime(1200, t + 0.08);
    env(g, t, 0.003, 0.3 * vol, 0.1);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.12);
  },
  // Long Boi: a big crack, then a silly descending "pew" whistle
  sniper(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), nf = ctx.createBiquadFilter(), ng = ctx.createGain();
    nf.type = 'lowpass'; nf.frequency.setValueAtTime(5000, t); nf.frequency.exponentialRampToValueAtTime(300, t + 0.35);
    env(ng, t, 0.001, 1.0 * vol, 0.4);
    n.connect(nf).connect(ng).connect(master); n.start(t); n.stop(t + 0.45);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(1800, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.5);
    env(g, t, 0.005, 0.18 * vol, 0.5);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.55);
  },
  zoom(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(400, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.12);
    env(g, t, 0.005, 0.12 * vol, 0.14);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.16);
  },
  plunger(vol = 1) {   // "thwop"
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(420, t + 0.06); o.frequency.exponentialRampToValueAtTime(90, t + 0.2);
    env(g, t, 0.005, 0.6 * vol, 0.22);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.25);
  },
  suction(vol = 1) {   // plunger sticks
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.Q.value = 8; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(1200, t + 0.15);
    env(g, t, 0.005, 0.7 * vol, 0.18);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.2);
  },
  blow(vol = 1) {      // one puff of the leaf blower
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 900 + Math.random() * 300;
    env(g, t, 0.01, 0.35 * vol, 0.12);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.15);
  },
  hum(vol = 1) {       // magnet
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = 110 + Math.random() * 6;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    env(g, t, 0.01, 0.15 * vol, 0.1);
    o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + 0.12);
  },
  throwIt(vol = 1) {   // banana toss
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(2400, t + 0.2);
    env(g, t, 0.02, 0.4 * vol, 0.2);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.25);
  },
  yeet(vol = 1) {      // big cartoon cannon
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.4);
    env(g, t, 0.005, 0.5 * vol, 0.45);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.5);
    const n = noise(), f = ctx.createBiquadFilter(), ng = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 1500;
    env(ng, t, 0.002, 0.9 * vol, 0.35);
    n.connect(f).connect(ng).connect(master); n.start(t); n.stop(t + 0.4);
  },
  paper(vol = 1) {     // sticky note "fwip"
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'highpass'; f.frequency.value = 2500;
    env(g, t, 0.003, 0.35 * vol, 0.07);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.1);
  },
  heal(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(330, t); o.frequency.exponentialRampToValueAtTime(990, t + 0.35);
    env(g, t, 0.01, 0.25 * vol, 0.4);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.45);
  },
  pickup(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    [523, 659, 784, 1046].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = f;
      env(g, t + i * 0.06, 0.005, 0.12 * vol, 0.12);
      o.connect(g).connect(master); o.start(t + i * 0.06); o.stop(t + i * 0.06 + 0.14);
    });
  },
  boing(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(520, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(300, t + 0.25);
    env(g, t, 0.01, 0.25 * vol, 0.25);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.3);
  },
  thud(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    env(g, t, 0.005, 0.5 * vol, 0.18);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.2);
  },
  blip() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(880, t);
    o.frequency.setValueAtTime(1320, t + 0.05);
    env(g, t, 0.005, 0.08, 0.1);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.15);
  },
  // ---------- bullying ----------
  clang(vol = 1) {     // bucket on a head (or the floor)
    if (!ctx) return;
    partials([[520, 0.3, 1], [1310, 0.18, 0.7], [2090, 0.1, 0.5], [3120, 0.06, 0.3]], ctx.currentTime, vol, 0.6, 'triangle');
  },
  slap(vol = 1) {      // KICK ME sign slapped on
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'highpass'; f.frequency.value = 1500;
    env(g, t, 0.002, 0.6 * vol, 0.07);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.1);
  },
  squeak(vol = 1) {    // permanent marker on a face
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square';
      const s = t + i * 0.09;
      o.frequency.setValueAtTime(1800 + i * 300, s); o.frequency.linearRampToValueAtTime(2600 - i * 200, s + 0.07);
      env(g, s, 0.005, 0.05 * vol, 0.07);
      o.connect(g).connect(master); o.start(s); o.stop(s + 0.09);
    }
  },
  flush(vol = 1) {     // toilet dunk
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.Q.value = 1.5;
    f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(1600, t + 0.4); f.frequency.exponentialRampToValueAtTime(250, t + 1.4);
    env(g, t, 0.08, 0.5 * vol, 1.4);
    n.loop = true; n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 1.6);
  },
  trash(vol = 1) {     // bin/dumpster dunk: lid crash
    if (!ctx) return;
    const t = ctx.currentTime;
    partials([[180, 0.5, 1], [410, 0.3, 0.7], [900, 0.15, 0.5]], t, vol, 0.5, 'square');
    const n = noise(), g = ctx.createGain();
    env(g, t, 0.003, 0.4 * vol, 0.3);
    n.connect(g).connect(master); n.start(t); n.stop(t + 0.35);
  },
  clap(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 0.8;
    env(g, t, 0.001, 0.7 * vol, 0.09);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.12);
  },
  // tiny triumphant tune: REVENGE
  fanfare(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    [[392, 0], [523, 0.12], [659, 0.24], [784, 0.36], [659, 0.52], [784, 0.62]].forEach(([f, d]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = f;
      env(g, t + d, 0.01, 0.12 * vol, d > 0.5 ? 0.45 : 0.12);
      o.connect(g).connect(master); o.start(t + d); o.stop(t + d + 0.6);
    });
  },
  // ominous: you have a NEMESIS now
  sting(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    [[220, 0], [207, 0.25], [196, 0.5], [185, 0.75]].forEach(([f, d]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = f;
      env(g, t + d, 0.02, 0.1 * vol, 0.3);
      o.connect(g).connect(master); o.start(t + d); o.stop(t + d + 0.35);
    });
  },
  dance(vol = 1) {     // 2 bars of something extremely catchy
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = [523, 659, 784, 659, 587, 698, 880, 698, 523, 659, 784, 1046];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      const s = t + i * 0.18;
      env(g, s, 0.01, 0.12 * vol, 0.14);
      o.connect(g).connect(master); o.start(s); o.stop(s + 0.18);
    });
  },
  zap(vol = 1) {       // rename ray
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(1600, t); o.frequency.exponentialRampToValueAtTime(200, t + 0.25);
    env(g, t, 0.005, 0.15 * vol, 0.25);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.3);
  },
  // clown-car honk: two detuned saws through a bandpass
  // explosive barrel: big low boom with a long rumble
  kaboom(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(90, t + 0.9);
    env(g, t, 0.004, 1.1 * vol, 0.9);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 1);
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.6);
    env(og, t, 0.004, 0.9 * vol, 0.6);
    o.connect(og).connect(master); o.start(t); o.stop(t + 0.7);
  },
  // announcer air horn before a match event: BWAAA BWAAA
  airhorn(vol = 1) {
    if (!ctx) return;
    const t0 = ctx.currentTime;
    for (const [dt, len] of [[0, 0.22], [0.3, 0.22], [0.6, 0.55]]) {
      const t = t0 + dt;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 1.2;
      const g = ctx.createGain();
      for (const fr of [415, 420, 830]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth';
        o.frequency.setValueAtTime(fr * 0.94, t); o.frequency.linearRampToValueAtTime(fr, t + 0.05);
        o.connect(f); o.start(t); o.stop(t + len + 0.05);
      }
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.32 * vol, t + 0.02);
      g.gain.setValueAtTime(0.32 * vol, t + len - 0.04); g.gain.linearRampToValueAtTime(0, t + len);
      f.connect(g).connect(master);
    }
  },
  // lava sizzle
  sizzle(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const n = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'highpass'; f.frequency.value = 3000;
    env(g, t, 0.01, 0.35 * vol, 0.5);
    n.connect(f).connect(g).connect(master); n.start(t); n.stop(t + 0.55);
  },
  // printer: zzzt-chk
  printer(vol = 1) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square'; o.frequency.setValueAtTime(220, t); o.frequency.linearRampToValueAtTime(260, t + 0.25);
    env(g, t, 0.01, 0.12 * vol, 0.25);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.3);
    const n = noise(), ng = ctx.createGain();
    env(ng, t + 0.25, 0.002, 0.4 * vol, 0.06);
    n.connect(ng).connect(master); n.start(t + 0.25); n.stop(t + 0.35);
  },
  // Hot Potato fuse: tick (faster and higher near the end)
  tick(vol = 1, urgent = false) {
    if (!ctx || vol <= 0) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = urgent ? 1500 : 1000;
    env(g, t, 0.001, 0.12 * vol, 0.04);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.06);
  },
  honk(vol = 1) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 2;
    const g = ctx.createGain();
    for (const det of [0, 7]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(330 + det, t);
      o.frequency.linearRampToValueAtTime(300 + det, t + 0.35);
      o.connect(f); o.start(t); o.stop(t + 0.4);
    }
    env(g, t, 0.02, 0.35 * vol, 0.35);
    f.connect(g).connect(master);
  },
};
