// NO HARD FEELINGS - client entry point.
// Owns the game loop: local prediction + reconciliation for you,
// snapshot interpolation for everybody else.
import RAPIER from 'rapier';
import { DT, INTERP_DELAY_MS, NAME_MAX } from '/shared/constants.js';
import { C2S, S2C, PS, PF, BTN, r4, sanitizeName } from '/shared/protocol.js';
import { MAPS } from '/shared/maps.js';
import { buildMapColliders, makeController, makePlayerCollider, newMoveState, stepMove, eyeHeight } from '/shared/movement.js';
import { Net } from './net.js';
import { Input } from './input.js';
import { Renderer } from './render.js';
import { Hud } from './hud.js';
import { initAudio, sfx } from './audio.js';

const COLORS = ['#ff3b3b', '#3bff6f', '#3b8bff', '#ffe03b', '#ff3bf0', '#3bf7ff', '#ff9a3b', '#a03bff', '#b6ff3b', '#ff6f9f'];
const DUMB_NAMES = ['Sir Bonks', 'Wet Sock', 'Lil Noodle', 'Gary', 'Big Toe', 'Crouton', 'Moist Pete', 'Doug Prime'];
const $ = (id) => document.getElementById(id);

const net = new Net();
const renderer = new Renderer($('game'));
const input = new Input(renderer.canvas);
const hud = new Hud();

const game = {
  joined: false,
  myId: null,
  hostId: null,
  mapId: null,
  players: new Map(),   // id -> {id, name, color}
  snaps: [],            // [{tm, k, byId: Map(id -> stateArray)}]
};

// ---------- local prediction state ----------
let R = null, world = null, cc = null, col = null;
const me = {
  ready: false,
  st: newMoveState(),
  prev: { x: 0, y: 0, z: 0 },
  corr: { x: 0, y: 0, z: 0 },     // visual error offset, decays to zero
  pending: [],                     // inputs not yet acked by the server
  seq: 0,
  acc: 0,
  outbox: [],
  eye: 0.65,
  lastCorr: 0,
  corrCount: 0,
};

// ---------- menu ----------
let chosenColor = localStorage.getItem('nhf.color') || COLORS[Math.floor(Math.random() * COLORS.length)];
$('name').value = localStorage.getItem('nhf.name') || DUMB_NAMES[Math.floor(Math.random() * DUMB_NAMES.length)];
$('name').maxLength = NAME_MAX;
for (const c of COLORS) {
  const d = document.createElement('div');
  d.className = 'sw' + (c === chosenColor ? ' on' : '');
  d.style.background = c;
  d.onclick = () => {
    chosenColor = c;
    document.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === d));
  };
  $('swatches').appendChild(d);
}
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });
$('join').onclick = async () => {
  const name = sanitizeName($('name').value, NAME_MAX);
  if (!name) { $('status').textContent = 'You need a name. Even a bad one.'; return; }
  localStorage.setItem('nhf.name', name);
  localStorage.setItem('nhf.color', chosenColor);
  initAudio();
  $('join').disabled = true;
  $('status').textContent = 'Connecting...';
  try {
    if (!R) { await RAPIER.init(); R = RAPIER; }
    await net.connect();
    net.send(C2S.HELLO, { name, color: chosenColor });
  } catch (e) {
    $('status').textContent = e.message || 'Connection failed.';
    $('join').disabled = false;
  }
};

$('clickToPlay').addEventListener('click', () => { initAudio(); input.lock(); });
input.onLockChange = (locked) => {
  if (!game.joined) return;
  $('clickToPlay').classList.toggle('hidden', locked || chatOpen);
};

// ---------- keys ----------
let chatOpen = false;
input.keyHandlers.KeyT = () => {
  if (!game.joined || chatOpen) return;
  chatOpen = true;
  input.typing = true;
  input.buttons = 0;
  hud.openChat((m) => net.send(C2S.CHAT, { m }), () => {
    chatOpen = false;
    input.typing = false;
    if (!input.locked) input.lock();
  });
};
input.keyHandlers.KeyV = () => { renderer.thirdPerson = !renderer.thirdPerson; };
input.keyHandlers.F3 = () => hud.toggleDebug();
input.keyHandlers.TabUp = (down) => hud.showBoard(down && game.joined, game.players, game.hostId, game.myId);

// ---------- network handlers ----------
net.on(S2C.WELCOME, (m) => {
  game.joined = true;
  game.myId = m.id;
  game.hostId = m.hostId;
  setupMap(m.map);
  for (const p of m.players) addPlayer(p);
  $('menu').classList.add('hidden');
  $('clickToPlay').classList.remove('hidden');
  hud.chat(null, null, `You joined. ${m.players.length - 1} other victim(s) here.`);
  window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; }); // Ctrl+W crouch-walk safety net
});
net.on(S2C.JOIN, (m) => { addPlayer(m.p); hud.chat(null, null, `${m.p.name} has entered the arena. Be gentle.`); sfx.honk(0.5); });
net.on(S2C.LEAVE, (m) => {
  const p = game.players.get(m.id);
  if (p) hud.chat(null, null, `${p.name} rage-quit (probably).`);
  game.players.delete(m.id);
  renderer.removeAvatar(m.id);
});
net.on(S2C.HOST, (m) => {
  game.hostId = m.id;
  const p = game.players.get(m.id);
  if (p) hud.chat(null, null, `${p.name} is now the host. Bow.`);
});
net.on(S2C.CHAT, (m) => {
  const p = game.players.get(m.id);
  if (p) { hud.chat(p.name, p.color, m.m); sfx.blip(); }
});
net.on(S2C.NOTICE, (m) => { $('status').textContent = m.m; hud.chat(null, null, m.m); });
net.on(S2C.SNAPSHOT, onSnapshot);
net.on('close', () => {
  game.joined = false;
  document.exitPointerLock?.();
  $('clickToPlay').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('join').disabled = true;
  $('status').textContent = 'Disconnected from the server. Refresh the page to rejoin.';
});

function addPlayer(p) {
  game.players.set(p.id, p);
  if (!renderer.avatars.has(p.id)) renderer.addAvatar(p, p.id === game.myId);
}

function setupMap(mapId) {
  game.mapId = mapId;
  const map = MAPS[mapId];
  renderer.buildMap(map);
  if (world) world.free();
  world = new R.World({ x: 0, y: -22, z: 0 });
  buildMapColliders(R, world, map);
  world.step();
  cc = makeController(world);
  col = makePlayerCollider(R, world, [0, 5, 0]);
  me.ready = false;
  me.pending = [];
}

// ---------- snapshots: reconciliation ----------
function onSnapshot(m) {
  const byId = new Map();
  for (const e of m.p) byId.set(e[PS.ID], e);
  game.snaps.push({ tm: m.tm, k: m.k, byId });
  while (game.snaps.length > 2 && game.snaps[0].tm < m.tm - 1000) game.snaps.shift();

  const e = byId.get(game.myId);
  if (!e || !world) return;
  const st = me.st;
  if (!me.ready || e[PS.TELE]) {
    // first state or respawn: snap hard, adopt server view direction
    copyFromServer(st, e);
    col.setTranslation({ x: st.x, y: st.y, z: st.z });
    me.pending = me.pending.filter((i) => i.seq > e[PS.ACK]);
    me.prev = { x: st.x, y: st.y, z: st.z };
    me.corr = { x: 0, y: 0, z: 0 };
    input.yaw = st.yaw; input.pitch = st.pitch;
    me.ready = true;
    return;
  }
  me.pending = me.pending.filter((i) => i.seq > e[PS.ACK]);
  const old = { x: st.x, y: st.y, z: st.z };
  copyFromServer(st, e);
  col.setTranslation({ x: st.x, y: st.y, z: st.z });
  const ctx = { cc, col };
  for (const inp of me.pending) stepMove(st, inp, ctx);   // replay what the server hasn't seen yet
  const dx = old.x - st.x, dy = old.y - st.y, dz = old.z - st.z;
  const err = Math.hypot(dx, dy, dz);
  me.lastCorr = err;
  if (err > 0.001) { me.corrCount++; me.maxCorr = Math.max(me.maxCorr || 0, err); }
  if (err > 3) { me.corr = { x: 0, y: 0, z: 0 }; me.prev = { x: st.x, y: st.y, z: st.z }; return; }
  // keep what's on screen where it was, then bleed the error away over a few frames
  me.corr.x += dx; me.corr.y += dy; me.corr.z += dz;
  me.prev.x -= dx; me.prev.y -= dy; me.prev.z -= dz;
}

function copyFromServer(st, e) {
  st.x = e[PS.X]; st.y = e[PS.Y]; st.z = e[PS.Z];
  st.vx = e[PS.VX]; st.vy = e[PS.VY]; st.vz = e[PS.VZ];
  st.yaw = e[PS.YAW]; st.pitch = e[PS.PITCH];
  st.flags = e[PS.FLAGS];
}

// ---------- local fixed-step prediction ----------
function renderTime() { return net.serverNow() - INTERP_DELAY_MS; }

function localTick() {
  const st = me.st;
  const b = input.locked && !chatOpen ? input.buttons : 0;
  const inp = { seq: ++me.seq, b, yaw: r4(input.yaw), pitch: r4(input.pitch) };
  const wasGrounded = (st.flags & PF.GROUNDED) !== 0;
  const vyBefore = st.vy;
  me.prev = { x: st.x, y: st.y, z: st.z };
  stepMove(st, inp, { cc, col });
  me.pending.push(inp);
  window.__nhfTrace?.(inp, st);
  if (me.pending.length > 600) me.pending.shift();
  me.outbox.push([inp.seq, inp.b, inp.yaw, inp.pitch, Math.round(renderTime())]);

  const grounded = (st.flags & PF.GROUNDED) !== 0;
  if (wasGrounded && st.vy > 1 && (b & BTN.JUMP)) sfx.boing(0.5);
  if (!wasGrounded && grounded && vyBefore < -9) sfx.thud(Math.min(1, -vyBefore / 25));
}

// ---------- remote interpolation ----------
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function sampleRemote(id, rt) {
  const s = game.snaps;
  if (!s.length) return null;
  let i = s.length - 1;
  while (i > 0 && s[i - 1].tm > rt) i--;
  // s[i] is the first snapshot newer than rt (or the newest)
  const b = s[i], a = i > 0 ? s[i - 1] : null;
  const eb = b.byId.get(id);
  if (!eb) return null;
  const ea = a?.byId.get(id);
  if (!ea || eb[PS.TELE] || rt >= b.tm) {
    // past newest snapshot: extrapolate a tiny bit using velocity
    const ex = Math.min(0.1, Math.max(0, (rt - b.tm) / 1000));
    return pack(eb, ex);
  }
  const t = Math.max(0, Math.min(1, (rt - a.tm) / (b.tm - a.tm || 1)));
  const L = (k) => ea[k] + (eb[k] - ea[k]) * t;
  return {
    pos: { x: L(PS.X), y: L(PS.Y), z: L(PS.Z) },
    vel: { x: L(PS.VX), y: L(PS.VY), z: L(PS.VZ) },
    yaw: lerpAngle(ea[PS.YAW], eb[PS.YAW], t),
    pitch: L(PS.PITCH),
    flags: t < 0.5 ? ea[PS.FLAGS] : eb[PS.FLAGS],
  };
}
function pack(e, ex) {
  return {
    pos: { x: e[PS.X] + e[PS.VX] * ex, y: e[PS.Y] + e[PS.VY] * ex, z: e[PS.Z] + e[PS.VZ] * ex },
    vel: { x: e[PS.VX], y: e[PS.VY], z: e[PS.VZ] },
    yaw: e[PS.YAW], pitch: e[PS.PITCH], flags: e[PS.FLAGS],
  };
}

// ---------- main loop ----------
// Run fixed 1/60 s ticks for the real time that passed, then flush inputs.
// The server simulates exactly the ticks we send, so we must not "lose" time.
const MAX_CATCHUP = 30;
function simulate(dt) {
  if (!game.joined || !me.ready) return;
  me.acc += dt;
  let n = 0;
  while (me.acc >= DT && n < MAX_CATCHUP) { me.acc -= DT; localTick(); n++; }
  if (n === MAX_CATCHUP) me.acc = 0;
  if (me.outbox.length) { net.send(C2S.INPUT, { c: me.outbox }); me.outbox = []; }
}

// requestAnimationFrame stops in background tabs. Keep ticking (with no buttons
// held) so you don't hover mid-air for everyone else while you check Discord.
let hiddenLast = 0;
setInterval(() => {
  if (!document.hidden) { hiddenLast = 0; return; }
  const now = performance.now();
  if (hiddenLast) simulate(Math.min(0.5, (now - hiddenLast) / 1000));
  hiddenLast = now;
}, 100);

let lastFrame = performance.now();
let fps = 0, fpsAcc = 0, fpsFrames = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.5, (now - lastFrame) / 1000);
  lastFrame = now;
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }

  simulate(dt);

  if (game.joined) {
    // you: predicted position, smoothed between ticks, plus decaying correction
    const st = me.st;
    const a = me.acc / DT;
    const k = Math.exp(-dt * 12);
    me.corr.x *= k; me.corr.y *= k; me.corr.z *= k;
    const pos = {
      x: me.prev.x + (st.x - me.prev.x) * a + me.corr.x,
      y: me.prev.y + (st.y - me.prev.y) * a + me.corr.y,
      z: me.prev.z + (st.z - me.prev.z) * a + me.corr.z,
    };
    me.eye += (eyeHeight(st) - me.eye) * Math.min(1, dt * 14);
    const cam = renderer.camera;
    cam.rotation.set(input.pitch, input.yaw, 0);
    if (renderer.thirdPerson) {
      const back = 4;
      cam.position.set(
        pos.x + Math.sin(input.yaw) * Math.cos(input.pitch) * back,
        pos.y + me.eye + 0.4 - Math.sin(input.pitch) * back,
        pos.z + Math.cos(input.yaw) * Math.cos(input.pitch) * back);
    } else {
      cam.position.set(pos.x, pos.y + me.eye, pos.z);
    }
    const mine = renderer.avatars.get(game.myId);
    if (mine) {
      mine.setLocalVisible(renderer.thirdPerson);
      mine.update(pos, { x: st.vx, y: st.vy, z: st.vz }, input.yaw, input.pitch, st.flags, dt);
    }

    // everybody else: ~100 ms in the past, interpolated
    const rt = renderTime();
    for (const [id, av] of renderer.avatars) {
      if (id === game.myId) continue;
      const s = sampleRemote(id, rt);
      av.root.visible = !!s;
      if (s) av.update(s.pos, s.vel, s.yaw, s.pitch, s.flags, dt);
    }

    const newest = game.snaps.length ? game.snaps[game.snaps.length - 1].tm : 0;
    hud.setDebug([
      `fps        ${fps}`,
      `ping       ${net.rtt.toFixed(0)} ms${net.fakeLag ? ` (fake +${net.fakeLag})` : ''}`,
      `interp buf ${(newest - rt).toFixed(0)} ms ahead of render`,
      `pending    ${me.pending.length} inputs`,
      `correction ${(me.lastCorr * 100).toFixed(1)} cm  (${me.corrCount} >1mm, max ${((me.maxCorr || 0) * 100).toFixed(1)} cm)`,
      `players    ${game.players.size}`,
      `pos        ${st.x.toFixed(2)} ${st.y.toFixed(2)} ${st.z.toFixed(2)}`,
      `net in     ${(net.bytesIn / 1024).toFixed(0)} KB`,
    ]);
  }
  renderer.render();
}
requestAnimationFrame(frame);

// expose for debugging / automated tests
window.__nhf = { game, me, net, input };
