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

// Distance attenuation helper: vol 0..1 based on distance in metres.
export function distVol(d) { return Math.max(0, Math.min(1, 1 - d / 40)); }

export const sfx = {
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
  // clown-car honk: two detuned saws through a bandpass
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
