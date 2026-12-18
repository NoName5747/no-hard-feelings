// NO HARD FEELINGS - client entry point.
// Owns the game loop: local prediction + reconciliation for you,
// snapshot interpolation for everybody else.
import RAPIER from 'rapier';
import { DT, INTERP_DELAY_MS, NAME_MAX } from '/shared/constants.js';
import { C2S, S2C, EV, PS, PR, PF, LF, BTN, r4, sanitizeName } from '/shared/protocol.js';
import { MAPS } from '/shared/maps.js';
import { buildMapColliders, buildDynamic, makeController, makePlayerCollider, newMoveState, eyeHeight } from '/shared/movement.js';
import { MODS, EVENTS, setMods, lavaLevel } from '/shared/mods.js';
import { simulateInput, worldRayDist } from '/shared/sim.js';
import { WEAPONS, WEAPON_LIST, weaponByIdx, initWeaponState, pelletDirs, sniperDir, MAX_HP, RESPAWN_TICKS } from '/shared/weapons-config.js';
import { aimDir, rayCapsule, v3 } from '/shared/hitmath.js';
import { PLAYER } from '/shared/constants.js';
import { Effects } from './effects.js';
import { RagdollSystem } from './ragdoll.js';
import { esc } from './hud.js';
import { Net } from './net.js';
import { Input, keyName } from './input.js';
const K = (action) => esc(keyName(input.binds[action]));
import { Renderer, Pedestals, Medkits, Crates } from './render.js';
import { Minimap } from './minimap.js';
import { MapHazards } from './hazards.js';
import { MARK_NAMES } from './looks.js';
import { Hud } from './hud.js';
import { initAudio, sfx, distVol, getVolume, setVolume } from './audio.js';
import { SettingsUI, LobbyUI, showAwards, savedFov, saveFov } from './ui.js';
import { MODES, JUG } from '/shared/modes.js';

const COLORS = ['#ff3b3b', '#3bff6f', '#3b8bff', '#ffe03b', '#ff3bf0', '#3bf7ff', '#ff9a3b', '#a03bff', '#b6ff3b', '#ff6f9f'];
const DUMB_NAMES = ['Sir Bonks', 'Wet Sock', 'Lil Noodle', 'Gary', 'Big Toe', 'Crouton', 'Moist Pete', 'Doug Prime'];
const $ = (id) => document.getElementById(id);

const net = new Net();
const renderer = new Renderer($('game'));
const input = new Input(renderer.canvas);
const hud = new Hud();
const fx = new Effects(renderer.scene);
const hudEl = document.getElementById('hud');
const pedestals = new Pedestals(renderer.scene);
const medkits = new Medkits(renderer.scene);
const crates = new Crates(renderer.scene);
const minimap = new Minimap($('minimap'));
const hazards = new MapHazards(renderer.scene);
const shotPings = new Map();   // id -> performance.now() of their last shot (red blip on the minimap)
let baseFov = savedFov();
const settingsUI = new SettingsUI({
  input, getVolume, setVolume,
  getFov: () => baseFov, setFov: (f) => { baseFov = f; saveFov(f); },
  onClose: () => renderControls(),
});
const lobbyUI = new LobbyUI({ send: (t, b) => net.send(t, b), maps: () => game.maps });

const game = {
  joined: false,
  myId: null,
  hostId: null,
  mapId: null,
  players: new Map(),   // id -> {id, name, color}
  snaps: [],            // [{tm, k, byId: Map(id -> stateArray), pr: [projectile...]}]
  scores: new Map(),    // id -> [id, kills, deaths, points]
  maps: [],             // [{id, name}] the server offers
  peds: [],             // pedestal has-weapon flags
  kits: [],             // medkit is-there flags
  crates: [],           // mystery crate is-there flags
  looks: new Map(),     // id -> {hats, marks, alias, flags, nemesis, underdog, nemesisOfMe}
  mev: null,            // current match event {e, ph, at, dur, ropes}
  match: null,          // lobby / match state from the server (see server/match.js)
  leader: 0,            // who the trapdoor is waiting for
};

// ---------- local prediction state ----------
let R = null, world = null, cc = null, col = null, ragdolls = null, simCtx = null, dyn = null;
let hitStop = 0;          // seconds of visual freeze-frame left (big hits)
let killcam = null;       // { t, dur, killer, w } while your own death replays in slow-mo
const KILLCAM_DUR = 2.2;
const me = {
  ready: false,
  st: Object.assign(newMoveState(), { slot: 0, cd: 0, mcd: 0, lb: 0, slots: ['chicken', 'egg'] }),
  hp: MAX_HP,
  dead: false,
  deathAt: 0,
  prev: { x: 0, y: 0, z: 0 },
  corr: { x: 0, y: 0, z: 0 },     // visual error offset, decays to zero
  pending: [],                     // inputs not yet acked by the server
  seq: 0,
  acc: 0,
  outbox: [],
  eye: 0.65,
  lastCorr: 0,
  corrCount: 0,
  respawnAt: 0,                    // performance.now() when you come back (carrying/dunking changes it)
  carrying: 0,                     // id of the body you're holding
  nemesis: 0,                      // who keeps killing you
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
input.actionHandlers.chat = () => {
  if (!game.joined || chatOpen) return;
  chatOpen = true;
  input.typing = true;
  input.buttons = 0;
  hud.openChat(sendChat, () => {
    chatOpen = false;
    input.typing = false;
    if (!input.locked) input.lock();
  });
};
// N: choose what your Rename Ray writes on people (opens the chat box with /rename)
input.actionHandlers.rename = () => {
  if (!game.joined || chatOpen) return;
  chatOpen = true;
  input.typing = true;
  input.buttons = 0;
  hud.openChat(sendChat, () => {
    chatOpen = false;
    input.typing = false;
    if (!input.locked) input.lock();
  }, '/rename ');
};
function sendChat(m) {
  const r = /^\/rename\s*(.*)$/i.exec(m);
  if (r) {
    const n = sanitizeName(r[1], NAME_MAX);
    net.send(C2S.RENAME, { n });
    hud.toast(n ? `Your Rename Ray now writes "${n}"` : 'Your Rename Ray picks a random insult');
    return;
  }
  net.send(C2S.CHAT, { m });
}
input.actionHandlers.third = () => { renderer.thirdPerson = !renderer.thirdPerson; };
input.keyHandlers.F3 = () => hud.toggleDebug();
input.actionHandlers.minimap = () => minimap.toggleSize();
input.keyHandlers.F7 = (e) => {
  e.preventDefault?.();
  const q = renderer.autoQuality ? 2 : (renderer.quality + 2) % 3;  // first press: leave auto, then cycle
  renderer.setQuality(q, true);
  hud.toast(`Graphics: ${renderer.qualityName()}`);
};
let boardOpen = false;
input.actionHandlers.scores = (down) => { boardOpen = down && game.joined; refreshBoard(); };
function refreshBoard() { hud.showBoard(boardOpen, game.players, game.hostId, game.myId, game.scores, game.looks, game.match?.st === 'playing' ? game.match.set.mode : 'ffa', game.match?.out || []); }

// Hats, doodles, signs, buckets, aliases, nemesis + underdog for everyone.
function applyLooks(rows) {
  if (!rows) return;
  game.looks.clear();
  const mine = rows.find((r) => r[0] === game.myId);
  me.nemesis = mine ? mine[5] : 0;
  for (const [id, hats, marks, alias, flags, nemesis] of rows) {
    game.looks.set(id, { hats, marks, alias, flags, nemesis, underdog: !!(flags & LF.UNDERDOG), nemesisOfMe: id === me.nemesis && id !== 0 });
  }
  for (const [id, av] of renderer.avatars) applyLook(id, av);
  const lk = game.looks.get(game.myId);
  hud.blind(lk && (lk.flags & LF.BUCKET) ? 'bucket' : lk && (lk.flags & LF.PLUNGER) ? 'plunger' : null, keyName(input.binds.interact).toUpperCase());
  hud.kickMeNote(!!(lk && lk.flags & LF.SIGN));
  refreshBoard();
}
function applyLook(id, av) {
  const lk = game.looks.get(id);
  if (lk) av.setLooks({ hats: lk.hats, marks: lk.marks, alias: lk.alias, flags: lk.flags, nemesis: lk.nemesisOfMe });
}
const displayName = (id) => { const a = game.looks.get(id)?.alias; return a ? `"${a}"` : nameOf(id); };

// ---------- network handlers ----------
net.on(S2C.WELCOME, (m) => {
  game.joined = true;
  game.myId = m.id;
  game.hostId = m.hostId;
  game.maps = m.maps || [];
  setupMap(m.map, m.peds, m.kits, m.crates, m.world, m.mev);
  renderer.setPeels(m.haz || []);
  updateMapPanel();
  for (const p of m.players) addPlayer(p);
  applyLooks(m.looks);
  onMatch(m.match, true);
  $('menu').classList.add('hidden');
  $('clickToPlay').classList.remove('hidden');
  hud.showGameHud(true);
  warmUpShaders();
  hud.chat(null, null, `You joined. ${m.players.length - 1} other victim(s) here.`);
  window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; }); // Ctrl+W crouch-walk safety net
});
net.on(S2C.JOIN, (m) => { addPlayer(m.p); hud.chat(null, null, `${m.p.name} has entered the arena. Be gentle.`); sfx.honk(0.5); updateMapPanel(); });
net.on(S2C.LEAVE, (m) => {
  const p = game.players.get(m.id);
  if (p) hud.chat(null, null, `${p.name} rage-quit (probably).`);
  game.players.delete(m.id);
  renderer.removeAvatar(m.id);
  refreshBoard();
  updateMapPanel();
});
net.on(S2C.MAP, (m) => {
  setupMap(m.map, m.peds, m.kits, m.crates, m.world, m.mev);
  updateMapPanel();
  hud.banner(MAPS[m.map].name.toUpperCase(), game.match?.st === 'lobby' ? 'Warm-up on the new map.' : 'Nobody is safe.');
  sfx.honk(0.6);
});
net.on(S2C.PEDS, (m) => { game.peds = m.peds; pedestals.setState(m.peds); });
net.on(S2C.KITS, (m) => { game.kits = m.kits; medkits.setState(m.kits); });
net.on(S2C.CRATES, (m) => { game.crates = m.crates; crates.setState(m.crates); });
net.on(S2C.HAZ, (m) => renderer.setPeels(m.h));
net.on(S2C.WORLD, applyWorld);
net.on(S2C.MATCHEV, (m) => onMatchEvent(m, false));
net.on(S2C.MATCH, (m) => onMatch(m, false));
net.on(S2C.LOOKS, (m) => applyLooks(m.l));
net.on(S2C.HOST, (m) => {
  game.hostId = m.id;
  updateMapPanel();
  const p = game.players.get(m.id);
  if (p) hud.chat(null, null, `${p.name} is now the host. Bow.`);
});
net.on(S2C.CHAT, (m) => {
  const p = game.players.get(m.id);
  if (p) { hud.chat(p.name, p.color, m.m); sfx.blip(); }
});
net.on(S2C.NOTICE, (m) => { $('status').textContent = m.m; hud.chat(null, null, m.m); });
net.on(S2C.SNAPSHOT, onSnapshot);
net.on(S2C.EVENTS, (m) => { for (const e of m.e) onEvent(e); });
net.on(S2C.SCORES, (m) => {
  game.scores = new Map(m.s.map((r) => [r[0], r]));
  refreshBoard();
  // same rule as the server: one clear leader with at least a point
  let best = null, tie = false;
  for (const r of m.s) { if (!best || r[3] > best[3]) { best = r; tie = false; } else if (r[3] === best[3]) tie = true; }
  game.leader = best && !tie && best[3] > 0 ? best[0] : 0;
  hazards.setLeader(game.leader === game.myId);
});
net.on('close', () => {
  game.joined = false;
  document.exitPointerLock?.();
  $('clickToPlay').classList.add('hidden');
  hud.showGameHud(false);
  hud.death(false);
  $('menu').classList.remove('hidden');
  $('join').disabled = true;
  $('status').textContent = 'Disconnected from the server. Refresh the page to rejoin.';
});

// Draw every effect once, out of sight, so the first chicken blast doesn't
// stall the game while the GPU compiles shaders.
function warmUpShaders() {
  const far = [0, -200, 0];
  fx.stars(far, 1); fx.feathers(far, { x: 0, z: 0 }, 1); fx.splat(far, 1); fx.tracer(far, [0, -199, 0]); fx.text(far, '!');
  renderer.setProjectile(-1, 2, 0, -200, 0);
  for (const w of WEAPON_LIST) { if (w.id !== 'pan' && !w.hazard) { renderer.vm.setWeapon(w.id); renderer.render(0, true); } }
  for (const w of [2, 4, 6, 8, 11, 13]) renderer.setProjectile(-10 - w, w, 0, -200, 0);
  fx.leaves(far, { x: 0, y: 0, z: 1 }, 1); fx.sparks(far, { x: 0, y: 0, z: 1 }, 1); fx.puff(far, 0.3);
  renderer.vm.pan.visible = true;
  renderer.renderer.compile(renderer.scene, renderer.camera);
  renderer.render(0, true);
  renderer.vm.pan.visible = false;
}

function addPlayer(p) {
  game.players.set(p.id, p);
  if (!renderer.avatars.has(p.id)) applyLook(p.id, renderer.addAvatar(p, p.id === game.myId));
}

// Lobby / match panel on the pause (click to play) screen: host picks mode, map, limit and starts.
function updateMapPanel() {
  const el = $('lobbyPanel');
  if (!game.match) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  lobbyUI.render(game.match, game.players, game.hostId, game.myId, MAPS[game.mapId]?.name ?? game.mapId);
}

// The controls cheat sheet on the pause screen follows your key binds.
function renderControls() {
  const k = (a) => `<b>${K(a)}</b>`;
  $('controlsText').innerHTML =
    `${k('forward')}${k('left')}${k('back')}${k('right')} move · Mouse look · ${k('jump')} jump · ${k('sprint')} sprint · ${k('crouch')} crouch<br>` +
    `Left click fire · ${k('swap')} swap weapon · ${k('melee')} frying pan (hit them from behind!) · Right click scope<br>` +
    `${k('interact')} pick up weapon / open ? crate · ${k('minimap')} bigger minimap · Walk over a medkit to heal<br>` +
    `<b>Bullying:</b> ${k('interact')} behind someone = KICK ME sign · ${k('interact')} on a body = pick it up, near a bin/toilet = DUNK · ${k('draw')} on a body = draw on their face<br>` +
    `Bucket on your head? Mash ${k('interact')} · ${k('rename')} = what your Rename Ray writes · ${k('emote1')}-${k('emote4')} taunts<br>` +
    `${k('chat')} chat · ${k('scores')} scores · ${k('third')} 3rd person · F3 debug · F7 graphics quality`;
}
renderControls();

function setupMap(mapId, peds, kits, crateState, worldState, mev) {
  game.mapId = mapId;
  const map = MAPS[mapId];
  renderer.buildMap(map);
  pedestals.build(map.pedestals);
  game.peds = peds || map.pedestals.map(() => 1);
  pedestals.setState(game.peds);
  medkits.build(map.medkits);
  game.kits = kits || map.medkits.map(() => 1);
  medkits.setState(game.kits);
  crates.build(map.crates);
  game.crates = crateState || map.crates.map(() => 1);
  crates.setState(game.crates);
  renderer.setPeels([]);
  minimap.setMap(map);
  shotPings.clear();
  game.snaps = [];
  rClock = null;
  endKillcam();
  hud.death(false);
  renderer.sweepProjectiles(); renderer.sweepProjectiles();
  if (world) world.free();
  world = new R.World({ x: 0, y: -22, z: 0 });
  buildMapColliders(R, world, map);
  dyn = buildDynamic(R, world, map);
  world.step();
  cc = makeController(world);
  col = makePlayerCollider(R, world, [0, 5, 0]);
  simCtx = { cc, col, pads: map.pads, zones: map.zones, push: map.push };
  ragdolls = new RagdollSystem(R, world);
  hazards.build(map);
  hazards.setLeader(game.leader === game.myId);
  applyWorld(worldState);
  onMatchEvent(mev || { e: null, ph: 'off' }, true);
  for (const av of renderer.avatars.values()) av.rag = null;
  me.ready = false;
  me.pending = [];
}

// Barrels that blew up / trapdoors that are open: drawing + our prediction colliders.
function applyWorld(w) {
  if (!w || !dyn) return;
  hazards.setWorld(w);
  (w.b || []).forEach((up, i) => dyn.barrels[i]?.setEnabled(!!up));
  (w.d || []).forEach((open, i) => dyn.traps[i]?.setEnabled(!open));
}

// ---------- lobby / matches ----------
function onMatch(m, quiet) {
  if (!m) return;
  const prev = game.match;
  game.match = m;
  const mode = MODES[m.set.mode];
  const changed = !prev || prev.st !== m.st;
  if (changed && !quiet) {
    if (m.st === 'countdown') { sfx.airhorn(0.7); hud.banner(mode.name.toUpperCase(), esc(mode.desc), 3200); }
    if (m.st === 'playing') {
      sfx.fanfare(0.8);
      hud.banner('GO!', m.set.mode === 'potato' ? `${m.set.limit} ${m.set.limit === 1 ? 'life' : 'lives'}. Don't hold the bomb.` : `First to ${m.set.limit} ${esc(mode.unit)}.`, 1800);
    }
    if (m.st === 'awards') { sfx.fanfare(1); setTimeout(() => sfx.clap(0.8), 600); }
    if (m.st === 'lobby' && prev) hud.toast('Back in the lobby. Warm-up time.', 2500);
  }
  showAwards(m.st === 'awards' ? m.result : null, game.players, game.myId);
  if (m.st === 'awards' && m.result) {
    const back = $('awardsBack');
    if (back) back.textContent = 'Back to the lobby in a few seconds...';
  }
  // who's out (Hot Potato)
  const wasOut = prev?.out?.includes(game.myId);
  const isOut = m.out?.includes(game.myId);
  if (isOut && !wasOut && !quiet) hud.banner('YOU\'RE OUT', 'Spectating. Cheer (or heckle) from the afterlife.', 2600);
  updateMapPanel();
  refreshBoard();
}

// Every frame: match bar, countdown, the bomb, spectating, roles on avatars.
let lastTick = 0, lastPanel = 0;
function updateMatchHud(now) {
  const m = game.match;
  const bar = $('matchbar'), cd = $('countdown'), bn = $('bombnote'), sp = $('spectate');
  const sNow = net.serverNow();
  if (!m) { bar.classList.add('hidden'); return; }
  const mode = MODES[m.set.mode];
  const name = (id) => esc(nameOf(id));
  // countdown 3, 2, 1
  if (m.st === 'countdown') {
    const left = Math.ceil((m.at - sNow) / 1000);
    cd.classList.toggle('hidden', left <= 0 || left > 3);
    if (cd.textContent !== String(left)) { cd.textContent = String(left); if (left > 0 && left <= 3) sfx.blip(); }
  } else cd.classList.add('hidden');

  let txt = '', hot = false;
  if (m.st === 'lobby') txt = `WARM-UP · next: ${esc(mode.name)} on ${esc(MAPS[m.set.map]?.name ?? '')} · ${game.myId === game.hostId ? 'press Esc to start it' : 'waiting for the host'}`;
  else if (m.st === 'countdown') txt = `${esc(mode.name)} starting...`;
  else if (m.st === 'awards') txt = 'MATCH OVER';
  else {
    const left = Math.max(0, Math.ceil((m.at - sNow) / 1000));
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    txt = `${esc(mode.short)} · ${clock}`;
    if (m.set.mode === 'potato') {
      if (m.bomb) {
        const fl = Math.max(0, (m.fuse - sNow) / 1000);
        txt += ` · 💣 ${m.bomb === game.myId ? 'YOU have' : `${name(m.bomb)} has`} the bomb`;
        hot = fl < 5;
        // ticking: faster as the fuse runs out (louder if it's yours)
        const every = fl < 3 ? 150 : fl < 6 ? 300 : 600;
        if (now - lastTick > every) {
          lastTick = now;
          const av = renderer.avatars.get(m.bomb);
          const vol = m.bomb === game.myId ? 0.8 : av ? distVol(distTo([av.root.position.x, av.root.position.y, av.root.position.z])) * 0.6 : 0;
          sfx.tick(vol, fl < 3);
        }
      } else txt += ' · 💣 a new bomb is coming...';
      const alive = [...game.players.keys()].filter((id) => !m.out?.includes(id)).length;
      txt += ` · ${alive} left`;
    } else if (m.set.mode === 'kott') {
      txt += m.king ? ` · 🚽 ${m.king === game.myId ? 'YOU are' : `${name(m.king)} is`} the king` : m.contested ? ' · 🚽 CONTESTED' : ' · 🚽 the throne is free!';
    } else if (m.set.mode === 'jug' && m.jug) {
      const s = game.snaps[game.snaps.length - 1]?.byId.get(m.jug);
      const hp = m.jug === game.myId ? me.hp : s ? s[PS.HP] : m.jugMax;
      txt += ` · ${m.jug === game.myId ? 'YOU are' : `${name(m.jug)} is`} the JUGGERNAUT <span class="bar"><i style="width:${Math.round(100 * hp / (m.jugMax || 1))}%"></i></span>`;
    } else {
      const top = [...game.scores.values()].sort((a, b) => b[3] - a[3])[0];
      if (top) txt += ` · leader: ${name(top[0])} (${top[3]}/${m.set.limit})`;
    }
  }
  bar.classList.remove('hidden');
  bar.classList.toggle('hot', hot);
  if (bar.dataset.t !== txt) { bar.dataset.t = txt; bar.innerHTML = txt; }
  // you have the bomb!
  const mine = m.st === 'playing' && m.set.mode === 'potato' && m.bomb === game.myId && !me.dead;
  bn.classList.toggle('hidden', !mine);
  if (mine) bn.textContent = `YOU HAVE THE BOMB! HIT SOMEONE! ${Math.max(0, (m.fuse - sNow) / 1000).toFixed(1)}`;
  const out = m.st === 'playing' && m.out?.includes(game.myId);
  sp.classList.toggle('hidden', !out);
  if (out) sp.textContent = `You're out. Spectating ${nameOf(spectateTarget() ?? 0)}.`;
  // roles on everyone's avatar
  for (const [id, av] of renderer.avatars) {
    const playing = m.st === 'playing';
    av.setRole(playing && m.set.mode === 'potato' && m.bomb === id, playing && m.set.mode === 'jug' && m.jug === id, playing && m.set.mode === 'kott' && m.king === id);
    if (playing && m.out?.includes(id) && (id !== game.myId || !killcam)) av.root.visible = false;
  }
  hazards.setThrone(m.set.mode === 'kott' && (m.st === 'playing' || m.st === 'countdown' || m.st === 'lobby'), m.king ? 'king' : m.contested ? 'contested' : '');
  if (!input.locked && now - lastPanel > 250) { lastPanel = now; updateMapPanel(); }
}

// Out of the match: watch someone who isn't
function spectateTarget() {
  const m = game.match;
  if (m?.set.mode === 'potato' && m.bomb && m.bomb !== game.myId) return m.bomb;
  for (const id of game.players.keys()) if (id !== game.myId && !m?.out?.includes(id)) return id;
  return null;
}
const jugScale = (id) => (game.match?.st === 'playing' && game.match.set.mode === 'jug' && game.match.jug === id ? JUG.scale : 1);
const myMaxHp = () => (game.match?.st === 'playing' && game.match.set.mode === 'jug' && game.match.jug === game.myId ? game.match.jugMax : MAX_HP);

// ---------- random match events ----------
function onMatchEvent(m, quiet) {
  const prev = game.mev;
  game.mev = m;
  const ev = m.e && EVENTS[m.e];
  if (m.ph === 'on' && ev) {
    setMods(m.e);
    input.invert = m.e === 'invert' ? -1 : 1;
    hazards.setRopes(m.ropes || null);
    if (!quiet) {
      hud.banner(ev.name, esc(ev.sub), 2600);
      sfx.fanfare(0.7);
      if (m.e === 'friends' && m.ropes) {
        const r = m.ropes.find((x) => x.includes(game.myId));
        const buddy = r && (r[0] === game.myId ? r[1] : r[0]);
        if (buddy) hud.toast(`You're tied to ${nameOf(buddy)}. Best friends now.`, 3000);
      }
    }
  } else {
    setMods(null);
    input.invert = 1;
    hazards.setRopes(null);
    if (m.ph === 'warn' && ev && !quiet) { hud.banner('UH OH', `${esc(ev.name)} in 3...`, 2200); sfx.airhorn(0.8); }
    if (m.ph === 'off' && prev?.ph === 'on' && !quiet) hud.toast('Back to normal. For now.');
  }
  if (world) world.gravity = { x: 0, y: -22 * MODS.gravity, z: 0 };   // ragdolls float too
}

// Event HUD: countdown, time left, lava level. Called every frame.
function updateMatchEvent() {
  const m = game.mev;
  const ev = m?.e && EVENTS[m.e];
  const t = (net.serverNow() - (m?.at || 0)) / 1000;
  let lava = -Infinity;
  if (!ev || m.ph === 'off') hud.eventBar(null);
  else if (m.ph === 'warn') hud.eventBar(`${esc(ev.name)}<small>in ${Math.max(0, Math.ceil(-t))}...</small>`, true);
  else {
    hud.eventBar(`${esc(ev.name)}<small>${Math.max(0, Math.ceil(m.dur - t))}s</small>`);
    if (m.e === 'lava') lava = lavaLevel(MAPS[game.mapId], t, m.dur);
  }
  return lava;
}

// ---------- snapshots: reconciliation ----------
function onSnapshot(m) {
  const byId = new Map();
  for (const e of m.p) byId.set(e[PS.ID], e);
  game.snaps.push({ tm: m.tm, k: m.k, byId, pr: m.pr || [] });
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
  // replay what the server hasn't seen yet (unless someone is carrying your body around: then the server decides)
  if (!(st.flags & PF.CARRIED)) for (const inp of me.pending) simulateInput(st, inp, simCtx);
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
  st.slot = e[PS.SLOT]; st.cd = e[PS.CD]; st.mcd = e[PS.MCD]; st.lb = e[PS.LB];
  st.slots = [weaponByIdx(e[PS.S0]).id, weaponByIdx(e[PS.S1]).id];
  st.stun = e[PS.STUN] | 0;
  st.scope = e[PS.SCOPE] | 0;
  me.hp = e[PS.HP];
}

// ---------- local fixed-step prediction ----------
// A smooth clock for drawing other players. It runs at real speed and gently
// drifts (±8%) toward the target, so network bursts never make remotes stutter.
let rClock = null;
function advanceRenderClock(dt) {
  const target = net.serverNow() - net.interpDelay();
  if (rClock == null || Math.abs(target - rClock) > 250) { rClock = target; return; }
  const drift = Math.max(-0.08, Math.min(0.08, (target - rClock) / 300));
  rClock += dt * 1000 * (1 + drift);
}
function renderTime() { return rClock ?? net.serverNow() - INTERP_DELAY_MS; }

function localTick() {
  const st = me.st;
  const b = input.locked && !chatOpen ? input.buttons : 0;
  const inp = { seq: ++me.seq, b, yaw: r4(input.yaw), pitch: r4(input.pitch) };
  const wasGrounded = (st.flags & PF.GROUNDED) !== 0;
  const vyBefore = st.vy;
  me.prev = { x: st.x, y: st.y, z: st.z };
  const carried = (st.flags & PF.CARRIED) !== 0;
  simulateInput(st, inp, simCtx, (res) => onLocalAction(res, inp));
  if (carried) { st.x = me.prev.x; st.y = me.prev.y; st.z = me.prev.z; }
  if (st.impact === -1) sfx.boing(1);
  me.pending.push(inp);
  window.__nhfTrace?.(inp, st);
  if (me.pending.length > 600) me.pending.shift();
  me.outbox.push([inp.seq, inp.b, inp.yaw, inp.pitch, Math.round(renderTime())]);

  const grounded = (st.flags & PF.GROUNDED) !== 0;
  if (wasGrounded && st.vy > 1 && (b & BTN.JUMP)) sfx.boing(0.5);
  if (!wasGrounded && grounded && vyBefore < -9) sfx.thud(Math.min(1, -vyBefore / 25));
}

// Predicted feedback for your own shots: instant sound, recoil, tracers.
// The server decides what actually got hit.
function onLocalAction(res, inp) {
  const st = me.st;
  if (res.swapped) sfx.pop(0.4);
  if (res.melee || res.fire === 'pan') { renderer.vm.melee(); sfx.swish(0.8); }
  if (res.fire === 'chicken') {
    sfx.chicken(0.9);
    renderer.vm.fire('chicken');
    renderer.addShake(0.25);
    const o = v3(st.x, st.y + eyeHeight(st), st.z);
    const f = aimDir(inp.yaw, inp.pitch);
    const right = v3(Math.cos(inp.yaw), 0, -Math.sin(inp.yaw));
    const muzzle = [o.x + f.x * 0.7 + right.x * 0.25, o.y + f.y * 0.7 - 0.22, o.z + f.z * 0.7 + right.z * 0.25];
    const w = WEAPONS.chicken;
    for (const d of pelletDirs(inp.seq, inp.yaw, inp.pitch)) {
      let best = Math.min(w.range, worldRayDist(R, world, o, d, w.range));
      for (const [id, av] of renderer.avatars) {
        if (id === game.myId || !av.root.visible) continue;
        const c = av.root.position;
        const t = rayCapsule(o, d, v3(c.x, c.y - PLAYER.halfHeight, c.z), v3(c.x, c.y + PLAYER.halfHeight, c.z), PLAYER.radius);
        if (t >= 0 && t < best) best = t;
      }
      fx.tracer(muzzle, [o.x + d.x * best, o.y + d.y * best, o.z + d.z * best]);
    }
    fx.feathers(muzzle, f, 5);
  }
  if (res.fire === 'sniper') {
    sfx.sniper(1);
    renderer.vm.fire('sniper');
    renderer.addShake(0.35);
    const o = v3(st.x, st.y + eyeHeight(st), st.z);
    const d = sniperDir(inp.seq, inp.yaw, inp.pitch, (st.flags & PF.STEADY) !== 0);
    const w = WEAPONS.sniper;
    let best = Math.min(w.range, worldRayDist(R, world, o, d, w.range));
    for (const [id, av] of renderer.avatars) {
      if (id === game.myId || !av.root.visible) continue;
      const c = av.root.position;
      const t = rayCapsule(o, d, v3(c.x, c.y - PLAYER.halfHeight, c.z), v3(c.x, c.y + PLAYER.halfHeight, c.z), PLAYER.radius);
      if (t >= 0 && t < best) best = t;
    }
    const right = v3(Math.cos(inp.yaw), 0, -Math.sin(inp.yaw));
    const from = st.flags & PF.SCOPED ? [o.x + d.x * 0.5, o.y - 0.15 + d.y * 0.5, o.z + d.z * 0.5]
      : [o.x + d.x * 1.2 + right.x * 0.3, o.y + d.y * 1.2 - 0.25, o.z + d.z * 1.2 + right.z * 0.3];
    const end = [o.x + d.x * best, o.y + d.y * best, o.z + d.z * best];
    fx.tracer(from, end, 0xff5a5a, 0.5);
    if (best < w.range) fx.stars(end, 3, 0.7);
  }
  if (res.fire && !['pan', 'chicken', 'sniper', 'egg'].includes(res.fire)) {
    const id = res.fire;
    const o = v3(st.x, st.y + eyeHeight(st), st.z);
    const f = aimDir(inp.yaw, inp.pitch);
    const right = v3(Math.cos(inp.yaw), 0, -Math.sin(inp.yaw));
    const muzzle = [o.x + f.x * 0.8 + right.x * 0.25, o.y + f.y * 0.8 - 0.22, o.z + f.z * 0.8 + right.z * 0.25];
    renderer.vm.fire(id);
    if (id === 'plunger') sfx.plunger(0.9);
    else if (id === 'blower') { if (inp.seq % 2 === 0) sfx.blow(0.7); fx.leaves(muzzle, f, 3); }
    else if (id === 'magnet') { if (inp.seq % 2 === 0) sfx.hum(0.8); fx.sparks(muzzle, f, 3); }
    else if (id === 'banana') sfx.throwIt(0.8);
    else if (id === 'ball') sfx.boing(0.35);
    else if (id === 'yeet') { sfx.yeet(1); renderer.addShake(0.5); fx.puff(muzzle, 1.2); }
    else if (id === 'bucket') sfx.throwIt(0.9);
    else if (id === 'rename') {
      sfx.zap(0.9);
      const w = WEAPONS.rename;
      const best = Math.min(w.range, worldRayDist(R, world, o, f, w.range));
      fx.tracer(muzzle, [o.x + f.x * best, o.y + f.y * best, o.z + f.z * best], 0x7dff5a, 0.3);
    }
    else if (id === 'sticky') {
      sfx.paper(0.9);
      const w = WEAPONS.sticky;
      let best = Math.min(w.range, worldRayDist(R, world, o, f, w.range));
      for (const [pid, av] of renderer.avatars) {
        if (pid === game.myId || !av.root.visible) continue;
        const c = av.root.position;
        const t = rayCapsule(o, f, v3(c.x, c.y - PLAYER.halfHeight, c.z), v3(c.x, c.y + PLAYER.halfHeight, c.z), PLAYER.radius);
        if (t >= 0 && t < best) best = t;
      }
      fx.tracer(muzzle, [o.x + f.x * best, o.y + f.y * best, o.z + f.z * best], 0xff7fbf, 0.2);
    }
  }
  if (res.fire === 'egg') {
    sfx.eggLaunch(0.9);
    renderer.vm.fire('egg');
    renderer.addShake(0.12);
  }
}

// ---------- gameplay events from the server ----------
const COMIC = ['POW!', 'WHAM!', 'OOF!', 'KAPOW!', 'BOINK!', 'THWACK!', 'YEET!'];
const nameOf = (id) => game.players.get(id)?.name ?? 'Someone';
const tagOf = (id) => {
  const p = game.players.get(id);
  return p ? `<b style="color:${p.color}">${esc(p.name)}</b>` : '<b>a ghost</b>';
};
const FEED = {
  pan: ['{v} got PANNED by {a}', '{a} served {v} a hot pan', '{v} was flattened into a pancake by {a}'],
  back: ['{v} got BONKED by {a} (from behind, cowardly)', '{a} BONKED {v} from behind. No honour.'],
  chicken: ['{v} was clucked to death by {a}', '{a} chickened {v} into next week', '{v} got pecked out of existence by {a}'],
  egg: ['{a} made an omelette out of {v}', '{v} got egg on their face, courtesy of {a}', '{v} was poached by {a}'],
  sniper: ['{a} sniped {v} from {d} m away', '{v} got domed by {a} ({d} m)', '{a} reached out and touched {v} ({d} m)'],
  noscope: ['{a} NO-SCOPED {v}. Disgusting.', '{v} got no-scoped by {a}. Uninstall.'],
  plunger: ['{a} plunged {v} into the afterlife', '{v} got unclogged by {a}', '{a} plunger-sniped {v}'],
  blower: ['{a} blew {v} away. Literally.', '{v} was gone with the wind, thanks to {a}'],
  magnet: ['{a} magnetised {v} to their doom', '{v} was too attracted to {a}'],
  banana: ['{v} slipped on {a}\'s banana. Classic.', '{a} got {v} with the oldest trick in the book', '{v} fell for {a}\'s banana'],
  ball: ['{a} bounced {v} to death', '{v} was dribbled out of existence by {a}', '{a} ball-pitted {v}'],
  yeet: ['{a} YEETED {v}', '{v} was yeeted into next week by {a}', '{a} sent {v} to another postcode'],
  sticky: ['{a} sticky-noted {v} to death. Humiliating.', '{v} got paperworked by {a}', '{a} left {v} a final reminder'],
  bucket: ['{a} bucketed {v} to death. Clonk.', '{v} died with a bucket on their head, thanks to {a}', '{a} kicked {v}\'s bucket. Literally.'],
  crate: ['{v} opened the wrong crate', '{v} got pranked by a box', '{v} should not have opened that'],
  selfegg: ['{v} egged themselves. Classic.', '{v} scrambled their own brain', '{v} forgot which end of the egg launcher is which'],
  self: ['{v} defeated themselves. Impressive.'],
  voidby: ['{a} yeeted {v} into the void', '{v} was sent to the shadow realm by {a}', '{a} helped {v} find the exit'],
  void: ['{v} fell out of the world', '{v} forgot how floors work', '{v} went to look for the floor'],
  fallby: ['{a} spiked {v} into the floor', '{v} hit the ground at {a}\'s request', '{a} introduced {v} to the floor'],
  fall: ['{v} forgot about gravity', '{v} tried to fly. Could not.', '{v} lost a fight with the floor'],
  lava: ['{v} melted', '{v} touched the floor. The floor was lava.', '{v} became soup'],
  lavaby: ['{a} pushed {v} into the lava', '{a} served {v} extra crispy', '{v} was melted by {a}'],
  trap: ['{v} was winning. Then the trapdoor opened.', 'The trapdoor ate {v}. Stay humble.', '{v} fell through the floor (the leader always does)'],
  printer: ['{v} was killed by a printer. PC LOAD LETTER.', '{v} died of paper cuts', 'The printer finally won against {v}'],
  barrel: ['{v} stood next to the red barrel', '{v} found out what the red barrels do', '{v} got barrelled'],
  potato: ['{v} was holding the bomb. Classic {v}.', 'The hot potato went off in {v}\'s hands', '{v} is now mashed potato'],
  barrelby: ['{a} blew up a barrel next to {v}', '{a} turned {v} into fireworks', '{v} was barrel-bombed by {a}'],
};
function feedLine(e) {
  let key = e.how === 'back' ? 'back' : e.w;
  if (e.w === 'sniper' && e.scoped === 0) key = 'noscope';
  if (e.how === 'void') key = e.a ? 'voidby' : 'void';
  else if (e.how === 'fall') key = e.a && e.a !== e.v ? 'fallby' : 'fall';
  else if (e.w === 'crate') key = 'crate';
  else if (e.how === 'lava') key = e.a && e.a !== e.v ? 'lavaby' : 'lava';
  else if (e.how === 'trap') key = 'trap';
  else if (e.w === 'printer') key = 'printer';
  else if (e.w === 'barrel') key = e.a && e.a !== e.v ? 'barrelby' : 'barrel';
  else if (e.w === 'potato') key = 'potato';
  else if (e.how === 'self' || e.a === e.v) key = e.w === 'egg' ? 'selfegg' : 'self';
  const opts = FEED[key] || FEED.pan;
  const line = opts[Math.floor(e.r * opts.length) % opts.length];
  return line.replaceAll('{a}', tagOf(e.a)).replaceAll('{v}', tagOf(e.v)).replace('{d}', e.dist ?? '?');
}

function distTo(p) {
  const c = renderer.camera.position;
  return Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z);
}

function onEvent(e) {
  const mine = game.myId;
  switch (e.k) {
    case EV.SHOT: {
      if (e.id === mine) return;
      shotPings.set(e.id, performance.now());
      const vol = distVol(distTo(e.o));
      renderer.avatars.get(e.id)?.kick();
      if (e.w === 'chicken') {
        sfx.chicken(vol);
        const start = [e.o[0], e.o[1] - 0.25, e.o[2]];
        for (const end of e.e || []) fx.tracer(start, end);
        fx.feathers(start, { x: 0, z: 0 }, 4);
      } else if (e.w === 'egg') sfx.eggLaunch(vol);
      else if (e.w === 'plunger') sfx.plunger(vol);
      else if (e.w === 'banana') sfx.throwIt(vol);
      else if (e.w === 'ball') { if (Math.random() < 0.5) sfx.boing(vol * 0.4); }
      else if (e.w === 'bucket') sfx.throwIt(vol);
      else if (e.w === 'rename') { sfx.zap(vol); if (e.e?.[0]) fx.tracer([e.o[0], e.o[1] - 0.2, e.o[2]], e.e[0], 0x7dff5a, 0.3); }
      else if (e.w === 'sticky') { sfx.paper(vol); if (e.e?.[0]) fx.tracer([e.o[0], e.o[1] - 0.2, e.o[2]], e.e[0], 0xff7fbf, 0.2); }
      else if (e.w === 'blower' || e.w === 'magnet' || e.w === 'yeet') {
        const av = renderer.avatars.get(e.id);
        const s = av ? remoteAim(e.id) : null;
        const f = s ? aimDir(s.yaw, s.pitch) : { x: 0, y: 0, z: 0 };
        const m = [e.o[0] + f.x * 0.8, e.o[1] - 0.2 + f.y * 0.8, e.o[2] + f.z * 0.8];
        if (e.w === 'blower') { if (Math.random() < 0.4) sfx.blow(vol); fx.leaves(m, f, 2); }
        else if (e.w === 'magnet') { if (Math.random() < 0.4) sfx.hum(vol); fx.sparks(m, f, 2); }
        else { sfx.yeet(vol); fx.puff(m, 1.2); }
      }
      else if (e.w === 'sniper') {
        sfx.sniper(Math.max(0.35, vol));   // you hear a sniper from everywhere
        if (e.e?.[0]) { fx.tracer([e.o[0], e.o[1] - 0.2, e.o[2]], e.e[0], 0xff5a5a, 0.6); fx.stars(e.e[0], 3, 0.7); }
      }
      break;
    }
    case EV.SWING:
      if (e.id === mine) return;
      renderer.avatars.get(e.id)?.swing();
      break;
    case EV.HIT: {
      const vol = distVol(distTo(e.p));
      const av = renderer.avatars.get(e.v);
      if (av?.rag) {
        // extra slapstick for whoever is already flopping
        const t = av.rag.torso.translation();
        const d = { x: t.x - e.p[0], y: t.y - e.p[1] + 0.3, z: t.z - e.p[2] };
        const l = Math.hypot(d.x, d.y, d.z) || 1;
        ragdolls.punch(av.rag, { x: d.x / l, y: d.y / l, z: d.z / l }, e.big ? 9 : 4);
      }
      if (e.w === 'kick') { sfx.thud(Math.max(0.3, vol)); fx.stars(e.p, 3); fx.text(e.p, 'BOOT!', '#7dff5a', 0.7); break; }
      if (e.w === 'lava') {
        sfx.sizzle(Math.max(0.3, vol)); fx.puff(e.p, 0.8, 0x777777);
        fx.text([e.p[0], e.p[1] + 1.4, e.p[2]], Math.random() < 0.5 ? 'HOT HOT HOT' : 'OW OW OW', '#ff7a00', 0.9);
        if (e.v === mine) { hud.hurt(); sfx.oof(0.8); renderer.addShake(0.3); }
        break;
      }
      if (e.w === 'printer') { fx.text(e.p, 'PAPER CUT', '#ffffff', 0.7); }
      if (e.w === 'fall') {
        sfx.thud(Math.max(0.3, vol)); fx.stars(e.p, 6);
        fx.text(e.p, 'SPLAT!', '#ff9a3b', 1);
        if (e.v === mine) { hud.hurt(); sfx.oof(0.9); renderer.addShake(0.6); }
        break;
      }
      fx.stars(e.p, e.w === 'pan' ? 9 : Math.min(8, 2 + Math.round(e.d / 10)), e.w === 'pan' ? 1.3 : 1);
      if (e.w === 'pan') { sfx.bonk(Math.max(0.25, vol)); fx.text(e.p, e.back ? 'BONK!!' : 'BONK', e.back ? '#ff3b3b' : '#ffe03b', e.back ? 1.4 : 0.9); }
      else if (e.big && e.d > 0) fx.text(e.p, COMIC[Math.floor(Math.random() * COMIC.length)], '#ff3bf0', 1.1);
      if ((e.a === mine || e.v === mine) && (e.big || e.back) && e.a !== e.v) hitStop = Math.max(hitStop, e.back ? 0.12 : 0.07);
      if (e.a === mine && e.v !== mine && e.d > 0) {
        hud.hit(false); sfx.hitTick();
        // floating damage number: bigger and redder the more it hurt
        const col = e.d >= 60 ? '#ff3b3b' : e.d >= 30 ? '#ff9a3b' : e.d >= 15 ? '#ffe03b' : '#ffffff';
        fx.text([e.p[0], e.p[1] + 0.5, e.p[2]], String(e.d), col, Math.min(1.4, 0.55 + e.d / 80), true);
      }
      if (e.w === 'sticky' && e.v === mine) hud.stickyNote(e.n ?? 0);
      if (e.w === 'banana' && e.d > 0) fx.text(e.p, 'SPLAT', '#ffd21f', 0.6);
      if (e.w === 'yeet' && e.d > 0) fx.text([e.p[0], e.p[1] + 1, e.p[2]], 'YEET!', '#8a3bff', 1.3);
      if (e.v === mine) {
        hud.hurt();
        sfx.oof(0.8);
        renderer.addShake(Math.min(0.8, 0.15 + e.d / 60));
        if (e.w === 'egg') hud.yolk(e.d > 40 ? 4 : 2);
      }
      if (e.back) {
        sfx.ding();
        hud.banner('BONK!', `${esc(nameOf(e.a))} bonked ${esc(nameOf(e.v))} from behind. Coward.`);
      }
      break;
    }
    case EV.KILL: {
      hud.feed(feedLine(e), e.a === mine || e.v === mine);
      if (e.v === mine) {
        me.deathAt = performance.now();
        me.respawnAt = me.deathAt + (RESPAWN_TICKS / 60) * 1000;
        me.carrying = 0;
        killcam = { t: 0, dur: KILLCAM_DUR, killer: e.a, w: e.w };
        sfx.trombone(0.9);
        renderer.canvas.classList.add('killcam');
        const mineAv = renderer.avatars.get(mine);
        if (mineAv?.rag) mineAv.rag.follow = false;
        const WORLD_KILL = { lava: 'by the floor (it was lava)', trap: 'by being too good. Stay humble.', printer: 'by a printer. A PRINTER.', barrel: 'by a red barrel', crate: 'by a box', potato: 'by the hot potato. You were holding it.' };
        const wname = e.w === 'barrel' ? 'Red Barrel' : e.w === 'potato' ? 'Hot Potato' : e.w === 'lava' ? 'Lava' : WEAPONS[e.w]?.name ?? 'void';
        const by = e.a && e.a !== mine ? `by ${tagOf(e.a)} with the ${esc(wname)}` : WORLD_KILL[e.how] || WORLD_KILL[e.w] || (e.how === 'void' ? 'by gravity' : 'by yourself. Wow.');
        const title = e.how === 'back' ? 'YOU GOT BONKED' : e.how === 'void' ? 'YOU FELL OFF' : e.how === 'fall' ? 'GRAVITY WINS' : e.how === 'trap' ? 'TRAPDOORED'
          : e.how === 'lava' ? 'YOU MELTED' : e.w === 'printer' ? 'PAPER JAM' : e.w === 'barrel' ? 'KABOOM' : e.how === 'self' ? 'YOU PLAYED YOURSELF'
          : e.w === 'crate' ? 'THE BOX WON' : e.w === 'potato' ? 'MASHED POTATO'
          : { pan: 'YOU GOT PANNED', chicken: 'YOU GOT CLUCKED', egg: 'YOU GOT EGGED', sniper: e.scoped === 0 ? 'NO-SCOPED. OUCH.' : 'YOU GOT SNIPED',
              plunger: 'YOU GOT PLUNGED', blower: 'GONE WITH THE WIND', magnet: 'TOO ATTRACTIVE', banana: 'BANANA\'D', ball: 'DRIBBLED',
              yeet: 'YOU GOT YEETED', sticky: 'DEATH BY PAPERWORK', bucket: 'KICKED THE BUCKET' }[e.w] || 'YOU DIED (LOL)';
        hud.death(true, by, title);
        hud.killcam(true, e.a && e.a !== mine ? `${tagOf(e.a)} got you with the ${esc(wname)}` : WORLD_KILL[e.how] || WORLD_KILL[e.w] || 'you did this to yourself');
        hitStop = 0.15;
      } else if (e.a === mine) {
        hud.hit(true);
        const pts = !game.match || game.match.st !== 'playing' || game.match.set.mode === 'ffa' ? '+1  ' : '';
        hud.toast(e.w === 'sniper' ? `${pts}${e.scoped === 0 ? 'NO-SCOPE! ' : ''}${e.dist} m sniped ${nameOf(e.v)}` : `${pts}${nameOf(e.v)} is sad now`);
      }
      break;
    }
    case EV.BOOM: {
      const d = distTo(e.p);
      if (e.w === 'bucket') { sfx.clang(distVol(d) * 0.8); fx.text(e.p, 'CLANG', '#c0c8d0', 0.6); break; }
      if (e.w === 'barrel' || e.w === 'potato') {
        sfx.kaboom(Math.max(0.35, distVol(d)));
        fx.puff(e.p, 3, 0xff7a00); fx.puff([e.p[0], e.p[1] + 1, e.p[2]], 2.2, 0x555555); fx.stars(e.p, 10, 1.4);
        fx.text([e.p[0], e.p[1] + 1.8, e.p[2]], e.w === 'potato' ? 'MASHED!' : 'KABOOM!', '#ff3b3b', 1.6);
        if (d < 16) renderer.addShake((1 - d / 16) * 0.9);
        break;
      }
      fx.splat(e.p, e.r);
      sfx.splat(distVol(d));
      if (d < 10) renderer.addShake((1 - d / 10) * 0.5);
      break;
    }
    case EV.PICKUP: {
      const pd = MAPS[game.mapId].pedestals[e.i];
      if (e.id === mine) { sfx.pickup(0.9); hud.toast(`You got the ${WEAPONS[e.w].name}. Be responsible.`); }
      else {
        if (pd) sfx.pickup(distVol(distTo(pd.p)) * 0.7);
        hud.chat(null, null, `${nameOf(e.id)} grabbed the ${WEAPONS[e.w].name}. Uh oh.`);
      }
      break;
    }
    case EV.HEAL: {
      const mk = MAPS[game.mapId].medkits[e.i];
      if (e.id === mine) { sfx.heal(0.9); hud.toast(`+${e.a} self-esteem`); }
      else if (mk) sfx.heal(distVol(distTo(mk.p)) * 0.6);
      if (mk) fx.text([mk.p[0], mk.p[1] + 1.2, mk.p[2]], `+${e.a}`, '#3bff6f', 0.8);
      break;
    }
    case EV.PLUNGE: {
      sfx.suction(distVol(distTo(e.p)));
      const av = renderer.avatars.get(e.id);
      if (av) {
        const c = av.root.position;
        fx.tracer([c.x, c.y + 0.3, c.z], e.p, 0x7a4a22, 0.35);
      }
      fx.text(e.p, 'THWOOP!', '#ff3b3b', 0.7);
      break;
    }
    case EV.SLIP: {
      sfx.slide(Math.max(0.3, distVol(distTo(e.p))));
      fx.text([e.p[0], e.p[1] + 1.5, e.p[2]], 'WHOOPS!', '#ffd21f', 1);
      renderer.avatars.get(e.id)?.spin?.();
      if (e.id === mine) renderer.addShake(0.5);
      break;
    }
    case EV.CRATE: {
      const c = MAPS[game.mapId].crates[e.i];
      if (!c) break;
      const at = [c.p[0], c.p[1] + 0.6, c.p[2]];
      if (e.w === 'trap') {
        sfx.splat(Math.max(0.3, distVol(distTo(at)))); fx.puff(at, 2, 0x8a3bff); fx.text([at[0], at[1] + 1, at[2]], 'IT WAS A TRAP', '#ff3bf0', 1.1);
        if (e.id === mine) hud.toast('The crate was a trap. Obviously.');
      } else {
        sfx.pickup(Math.max(0.3, distVol(distTo(at)))); fx.puff(at, 1, 0xffe03b);
        if (e.id === mine) hud.toast(`Mystery crate: ${WEAPONS[e.w].name}!`);
        else hud.chat(null, null, `${nameOf(e.id)} got the ${WEAPONS[e.w].name} from a mystery crate.`);
      }
      break;
    }
    case EV.BOMB: {
      if (e.v === mine) {
        sfx.ding(); renderer.addShake(0.2);
        hud.toast(e.a ? `${nameOf(e.a)} gave you the bomb! Hit someone, fast!` : 'You got the bomb! Hit someone, fast!', 2200);
      } else if (e.a === mine) { sfx.pickup(0.8); hud.toast(`Bomb passed to ${nameOf(e.v)}. Run!`, 1600); }
      else hud.feed(e.a ? `${tagOf(e.a)} passed the bomb to ${tagOf(e.v)}` : `${tagOf(e.v)} got the bomb`, false);
      break;
    }
    case EV.OUT: {
      hud.feed(`${tagOf(e.id)} is OUT`, e.id === mine);
      if (e.id !== mine) hud.toast(`${nameOf(e.id)} is out!`, 1600);
      break;
    }
    case EV.JUG: {
      sfx.airhorn(0.6);
      if (e.id === mine) hud.banner('YOU ARE THE JUGGERNAUT', 'Big, tanky, and everyone is coming for you.', 2600);
      else hud.banner('NEW JUGGERNAUT', `${esc(nameOf(e.id))}${e.by === e.id ? ' took the crown' : ''}. Bully them.`, 2000);
      break;
    }
    case EV.THRONE: {
      if (e.id === mine) { sfx.flush(0.35); hud.toast('+1 on the throne', 700); }
      break;
    }
    case EV.TRAP: {
      const t = MAPS[game.mapId].trapdoors[e.i];
      if (t) { sfx.trombone(Math.max(0.4, distVol(distTo(t.p)))); fx.text([t.p[0], t.p[1] + 1.5, t.p[2]], 'TRAPDOOR!', '#ff3b3b', 1.3); }
      if (e.id === mine) hud.banner('TRAPDOOR', 'The leader always falls. Those are the rules.', 2200);
      else hud.chat(null, null, `The trapdoor opened under ${nameOf(e.id)}. Justice.`);
      break;
    }
    case EV.PRINT: {
      const pr = MAPS[game.mapId].printers[e.i];
      if (pr) sfx.printer(distVol(distTo(pr.p)) * 0.8);
      break;
    }
    case EV.ROPE:
      if (e.a === mine || e.b === mine) { sfx.squeak?.(0.6); hud.toast('Your buddy is dragging you. Teamwork!', 1400); }
      break;
    case EV.SPAWN:
      if (e.id === mine) { endKillcam(); hud.death(false); hud.clearYolk(); hud.clearNotes(); sfx.pop(0.7); me.carrying = 0; }
      break;
    default:
      onBullyEvent(e);
  }
}

// GIANT MODE: everyone is drawn 1.8x bigger, scaled from the feet (bodies stay normal-sized).
function giantify(av, flags, extra = 1) {
  const g = flags & PF.DEAD ? 1 : MODS.giant * extra;
  if (av.root.scale.x !== g) av.root.scale.setScalar(g);
  if (g !== 1) av.root.position.y += (g - 1) * (PLAYER.halfHeight + PLAYER.radius);
}

// ---------- bullying events ----------
const BIN_NAMES = { bin: 'trash bin', dumpster: 'dumpster', toilet: 'toilet' };
function headOf(id, up = 1.2) {
  const av = renderer.avatars.get(id);
  if (!av) return null;
  const p = av.rag ? av.rag.torso.translation() : av.root.position;
  return [p.x, p.y + up, p.z];
}
function onBullyEvent(e) {
  const mine = game.myId;
  switch (e.k) {
    case EV.SIGN: {
      const at = headOf(e.v, 0);
      if (at) { sfx.slap(Math.max(0.3, distVol(distTo(at)))); fx.text([at[0], at[1] + 0.5, at[2]], 'SLAP', '#fffbe8', 0.6); }
      if (e.a === mine) hud.toast(`KICK ME sign stuck on ${displayName(e.v)}. Now someone has to kick them.`);
      else if (e.v === mine) { hud.toast('Someone stuck a KICK ME sign on your back!'); sfx.slap(1); }
      break;
    }
    case EV.KICKED: {
      const at = headOf(e.v, 0.2);
      if (at) { sfx.thud(Math.max(0.4, distVol(distTo(at)))); fx.text(at, 'KICKED!', '#ff3b3b', 1.2); fx.stars(at, 6); }
      hud.feed(`${tagOf(e.a)} kicked ${tagOf(e.v)}'s KICK ME sign <b>+1</b>`, e.a === mine || e.v === mine);
      if (e.a === mine) hud.toast('+1  They asked for it. It said so on the sign.');
      break;
    }
    case EV.BLIND: {
      const at = headOf(e.v, 0.8);
      const vol = at ? Math.max(0.3, distVol(distTo(at))) : 0.5;
      if (e.b === 'bucket') {
        sfx.clang(vol);
        if (at) fx.text(at, 'CLONK!', '#c0c8d0', 1);
        hud.feed(`${tagOf(e.a)} put a bucket on ${tagOf(e.v)}'s head`, e.a === mine || e.v === mine);
      } else { sfx.suction(vol); if (at) fx.text(at, 'SHLORP', '#ff3b3b', 0.8); }
      if (e.v === mine) renderer.addShake(0.4);
      break;
    }
    case EV.UNBLIND:
      if (e.v === mine) { sfx.pop(0.8); hud.toast(`Got the ${e.b} off. Freedom.`); }
      break;
    case EV.CARRY:
      if (e.a === mine) { me.carrying = e.v; hud.toast(`You picked up ${nameOf(e.v)}. Find a bin or a toilet and press ${keyName(input.binds.interact)}.`); sfx.pop(0.6); }
      if (e.v === mine) { me.respawnAt = performance.now() + e.r * 1000; hud.toast('Someone picked up your body. This is fine.'); }
      break;
    case EV.DROP:
      if (e.a === mine) me.carrying = 0;
      if (e.thrown) { const at = headOf(e.v, 0); if (at) sfx.swish(Math.max(0.3, distVol(distTo(at)))); }
      break;
    case EV.DUNK: {
      const b = MAPS[game.mapId].bins[e.i];
      if (e.a === mine) me.carrying = 0;
      if (b) {
        const at = [b.p[0], b.top + 0.3, b.p[2]];
        const vol = Math.max(0.35, distVol(distTo(at)));
        if (b.kind === 'toilet') sfx.flush(vol); else sfx.trash(vol);
        fx.puff(at, 1.2, b.kind === 'toilet' ? 0x9fd4ff : 0x6b8f3a);
        fx.text([at[0], at[1] + 1.2, at[2]], 'DUNKED!', '#3bf7ff', 1.4);
        fx.stars(at, 8);
      }
      const where = BIN_NAMES[b?.kind] || 'bin';
      hud.feed(`${tagOf(e.a)} DUNKED ${tagOf(e.v)} into the ${where} <b>+1</b>`, e.a === mine || e.v === mine);
      if (e.a === mine) { hud.toast(`+1  DUNK! ${nameOf(e.v)} is in the ${where} now.`); renderer.addShake(0.3); }
      if (e.v === mine) { me.respawnAt = performance.now() + e.r * 1000; hud.banner('DUNKED', `${esc(nameOf(e.a))} put you in the ${where}.`, 1800); }
      break;
    }
    case EV.DRAW: {
      const at = headOf(e.v, 0.3);
      if (at) { sfx.squeak(Math.max(0.3, distVol(distTo(at)))); fx.text(at, 'SCRIBBLE', '#222222', 0.7); }
      const what = MARK_NAMES[e.m] || 'something';
      hud.feed(`${tagOf(e.a)} drew ${what} on ${tagOf(e.v)}'s face`, e.a === mine || e.v === mine);
      if (e.v === mine) hud.toast(`Someone drew ${what} on your face. It stays until the map changes.`, 3000);
      break;
    }
    case EV.RENAMED: {
      const at = headOf(e.v, 1.3);
      if (at) fx.text(at, `"${e.n}"`, '#7dff5a', 0.9);
      hud.feed(`${tagOf(e.a)} renamed ${tagOf(e.v)} to "<b>${esc(e.n)}</b>"`, e.a === mine || e.v === mine);
      if (e.v === mine) hud.toast(`You're now called "${e.n}". Until you die.`, 3000);
      break;
    }
    case EV.HATS: {
      const at = headOf(e.a, 1.6);
      if (at) fx.text(at, `+${e.n} HAT${e.n > 1 ? 'S' : ''}`, '#ffe03b', 0.8);
      const total = game.looks.get(e.a)?.hats.length;
      if (e.a === mine) hud.toast(`You stole ${e.n} hat${e.n > 1 ? 's' : ''} from ${nameOf(e.v)}.`);
      else if (e.v === mine) hud.chat(null, null, `${nameOf(e.a)} stole your hat${e.n > 1 ? 's' : ''}. Get them back.`);
      if (e.n >= 3 && total) hud.chat(null, null, `${nameOf(e.a)} is wearing a tower of hats. Take them down.`);
      break;
    }
    case EV.NEMESIS:
      if (e.v === mine) { sfx.sting(1); hud.banner('NEMESIS', `${esc(nameOf(e.a))} killed you 3 times. Kill them back for DOUBLE points.`, 2600); }
      else if (e.a === mine) hud.toast(`You're ${nameOf(e.v)}'s nemesis now. Watch your back.`, 3000);
      else hud.chat(null, null, `${nameOf(e.a)} is now ${nameOf(e.v)}'s nemesis.`);
      break;
    case EV.REVENGE:
      sfx.fanfare(e.a === mine ? 1 : 0.5);
      hud.banner('REVENGE!', `${esc(nameOf(e.a))} got revenge on ${esc(nameOf(e.v))}. Double points!`, 2200);
      break;
    case EV.UNDERDOG:
      if (e.id === mine) hud.banner('UNDERDOG', 'You\'re in last place. Your hits knock people further now.', 2200);
      else hud.chat(null, null, `${nameOf(e.id)} is the UNDERDOG. Their hits knock you further.`);
      break;
    case EV.EMOTE: {
      const av = renderer.avatars.get(e.id);
      av?.emote(e.e);
      const at = headOf(e.id, 1.4);
      const vol = e.id === mine ? 0.8 : at ? distVol(distTo(at)) : 0;
      if (e.e === 1) { for (let i = 0; i < 4; i++) setTimeout(() => sfx.boing(vol * 0.5), i * 280); if (at) fx.text(at, '*crouch crouch*', '#ffffff', 0.6); }
      else if (e.e === 2) { sfx.dance(vol); if (at) fx.text(at, '~DANCE~', '#ff3bf0', 0.8); }
      else if (e.e === 3) { for (let i = 0; i < 3; i++) setTimeout(() => sfx.clap(vol), 300 + i * 600); if (at) fx.text(at, 'clap... clap...', '#ffffff', 0.6); }
      else if (e.e === 4) { sfx.honk(vol); if (at) fx.text(at, 'HONK!', '#ffe03b', 0.9); }
      break;
    }
  }
}

function endKillcam() {
  if (!killcam) return;
  killcam = null;
  renderer.canvas.classList.remove('killcam');
  hud.killcam(false);
  if (ragdolls) ragdolls.timeScale = 1;
  const av = renderer.avatars.get(game.myId);
  if (av?.rag) av.rag.follow = true;
}

// Turn an avatar into a ragdoll (or back) when the server says it's flopping.
function syncRagdoll(id, av, pos, vel, yaw, flags) {
  const want = (flags & (PF.DEAD | PF.RAGDOLL)) !== 0;
  if (want && !av.rag) {
    av.rag = ragdolls.spawn(pos, vel, yaw, (flags & PF.DEAD) ? 1.5 : 1);
    if (id === game.myId && killcam) av.rag.follow = false;
    if (!(flags & PF.DEAD)) sfx.slide(id === game.myId ? 0.8 : distVol(distTo([pos.x, pos.y, pos.z])));
  } else if (!want && av.rag) {
    ragdolls.remove(av.rag);
    av.rag = null;
    av.getUp = 0.3;
  }
  if (av.rag) {
    av.rag.target = pos;
    av.rag.targetVel = vel;
  }
}

// "[E] grab the Long Boi 3000" when you stand next to a loaded pedestal.
const promptEl = $('prompt');
let promptText = '';
function binNear(st) {
  const feet = st.y - PLAYER.halfHeight - PLAYER.radius;
  return MAPS[game.mapId].bins.find((b) => Math.hypot(st.x - b.p[0], st.z - b.p[2]) - Math.max(b.hw, b.hd) <= 1.7 && feet >= b.p[1] - 1 && feet <= b.top + 1.5);
}
function bullyPrompt(st) {
  const lk = game.looks.get(game.myId);
  if (lk && (lk.flags & (LF.BUCKET | LF.PLUNGER))) return '';
  if (me.carrying) {
    const b = binNear(st);
    return b ? `<b>${K('interact')}</b> DUNK ${esc(nameOf(me.carrying))} into the ${BIN_NAMES[b.kind]}!` : `<b>${K('interact')}</b> throw the body · take it to a bin or toilet to dunk it`;
  }
  let body = null, back = null, bodyD = 2.0;
  for (const [id, av] of renderer.avatars) {
    if (id === game.myId || !av.s) continue;
    const p = av.s.pos;
    if (av.s.flags & PF.DEAD) {
      const d = Math.hypot(p.x - st.x, (p.y - st.y) * 0.6, p.z - st.z);
      if (d < bodyD && !(av.s.flags & PF.CARRIED)) { bodyD = d; body = id; }
    } else if (!back) {
      const dx = st.x - p.x, dz = st.z - p.z, d = Math.hypot(dx, dz);
      if (d > 1.8 || d < 0.01 || Math.abs(st.y - p.y) > 1.2 || (game.looks.get(id)?.flags & LF.SIGN)) continue;
      if ((-Math.sin(av.s.yaw) * dx - Math.cos(av.s.yaw) * dz) / d < -0.2) back = id;
    }
  }
  if (body) return `<b>${K('interact')}</b> pick up ${esc(nameOf(body))} · <b>${K('draw')}</b> draw on their face`;
  if (back) return `<b>${K('interact')}</b> stick a KICK ME sign on ${esc(displayName(back))}'s back`;
  return '';
}
function updatePrompt(st) {
  let txt = '';
  if (!me.dead) {
    const bully = bullyPrompt(st);
    const isCarry = !!me.carrying || (game.looks.get(game.myId)?.flags & (LF.BUCKET | LF.PLUNGER));
    if (isCarry) txt = bully;
    MAPS[game.mapId].crates.forEach((c, i) => {
      if (!txt && game.crates[i] && Math.hypot(st.x - c.p[0], (st.y - PLAYER.halfHeight) - (c.p[1] + 0.6), st.z - c.p[2]) < 1.9) txt = `<b>${K('interact')}</b> open the mystery crate`;
    });
    const list = MAPS[game.mapId].pedestals;
    for (let i = 0; i < list.length; i++) {
      const pd = list[i];
      if (!game.peds[i]) continue;
      const d = Math.hypot(st.x - pd.p[0], (st.y - PLAYER.halfHeight) - (pd.p[1] + 0.6), st.z - pd.p[2]);
      if (d < 1.8 && !txt) { txt = st.slots.includes(pd.w) ? '' : `<b>${K('interact')}</b> grab the ${esc(WEAPONS[pd.w].name)}`; break; }
    }
    if (!isCarry && bully && !txt.includes('crate')) txt = bully;   // bodies and backs beat pedestals (same order as the server)
  }
  if (txt !== promptText) { promptText = txt; promptEl.innerHTML = txt; promptEl.style.display = txt ? 'block' : 'none'; }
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
    w: heldWeapon(eb),
  };
}
// latest known aim of a remote player (for drawing their blower/magnet effects)
function remoteAim(id) {
  const snap = game.snaps[game.snaps.length - 1];
  const e = snap?.byId.get(id);
  return e ? { yaw: e[PS.YAW], pitch: e[PS.PITCH] } : null;
}
function heldWeapon(e) { return weaponByIdx(e[PS.SLOT] ? e[PS.S1] : e[PS.S0]).id; }
function pack(e, ex) {
  return {
    pos: { x: e[PS.X] + e[PS.VX] * ex, y: e[PS.Y] + e[PS.VY] * ex, z: e[PS.Z] + e[PS.VZ] * ex },
    vel: { x: e[PS.VX], y: e[PS.VY], z: e[PS.VZ] },
    yaw: e[PS.YAW], pitch: e[PS.PITCH], flags: e[PS.FLAGS],
    w: heldWeapon(e),
  };
}

// Eggs are ballistic, so extrapolating from the newest snapshot is basically exact
// and keeps them in sync with the explosion events.
function renderProjectiles() {
  const snap = game.snaps[game.snaps.length - 1];
  if (snap) {
    const t = Math.max(0, Math.min(0.15, (net.serverNow() - snap.tm) / 1000));
    for (const p of snap.pr) {
      const g = (weaponByIdx(p[PR.W]).gravity || 0) * MODS.gravity;
      renderer.setProjectile(p[PR.ID], p[PR.W],
        p[PR.X] + p[PR.VX] * t, p[PR.Y] + p[PR.VY] * t - 0.5 * g * t * t, p[PR.Z] + p[PR.VZ] * t,
        p[PR.VX], p[PR.VY] - g * t, p[PR.VZ]);
    }
  }
  renderer.sweepProjectiles();
}

// Put the camera `back` metres behind a point, pulled in if a wall is in the way.
function orbitCamera(cam, pos, up, yaw, pitch, back) {
  const o = v3(pos.x, pos.y + up, pos.z);
  const d = v3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  const dist = Math.min(back, worldRayDist(R, world, o, d, back) - 0.3);
  const k = Math.max(0.3, dist);
  cam.position.set(o.x + d.x * k, o.y + d.y * k, o.z + d.z * k);
}

// ---------- main loop ----------
// Run fixed 1/60 s ticks for the real time that passed, then flush inputs.
// The server simulates exactly the ticks we send, so we must not "lose" time.
const MAX_CATCHUP = 30;
function simulate(dt) {
  if (!game.joined || !me.ready) return;
  advanceRenderClock(dt);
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
  // hit-stop freezes the *visuals* for a moment; the simulation keeps ticking underneath
  const vdt = hitStop > 0 ? 0 : dt;
  hitStop = Math.max(0, hitStop - dt);
  if (killcam) {
    killcam.t += dt;
    if (killcam.t >= killcam.dur) endKillcam();
  }
  if (ragdolls) ragdolls.timeScale = killcam ? 0.3 : 1;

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
    me.dead = (st.flags & PF.DEAD) !== 0;
    const stunned = (st.flags & PF.RAGDOLL) !== 0;
    const mineAv = renderer.avatars.get(game.myId);
    if (mineAv) syncRagdoll(game.myId, mineAv, pos, { x: st.vx, y: st.vy, z: st.vz }, input.yaw, st.flags);
    const ragPos = mineAv?.rag ? mineAv.rag.torso.translation() : pos;
    if (killcam && me.dead) {
      // slow-motion orbit around your own flopping body
      const a = killcam.t * 0.7 + input.yaw;
      const look = v3(ragPos.x, ragPos.y + 0.2, ragPos.z);
      orbitCamera(cam, look, 0.9, a, -0.4, 3.4);
      cam.lookAt(look.x, look.y, look.z);
    } else if (me.dead && game.match?.st === 'playing' && game.match.out?.includes(game.myId) && spectateTarget()) {
      // out of the match: orbit whoever is still in it
      const av = renderer.avatars.get(spectateTarget());
      const p = av ? av.root.position : pos;
      const pitch = Math.min(-0.25, input.pitch);
      cam.rotation.set(pitch, input.yaw, 0);
      orbitCamera(cam, p, 1.0, input.yaw, pitch, 5);
      if (performance.now() - (me.deathAt || 0) > 3000) hud.death(false);
      else hud.deathTimer(0);
    } else if (me.dead) {
      // look at your own sad corpse from above
      const pitch = Math.min(-0.35, input.pitch);
      cam.rotation.set(pitch, input.yaw, 0);
      orbitCamera(cam, ragPos, 0.6, input.yaw, pitch, 4.5);
      hud.deathTimer(Math.max(0, (me.respawnAt - performance.now()) / 1000));
    } else if (stunned) {
      // you're a noodle right now: watch yourself flop
      const pitch = Math.min(-0.2, input.pitch);
      cam.rotation.set(pitch, input.yaw, 0);
      orbitCamera(cam, ragPos, 0.5, input.yaw, pitch, 3.5);
    } else if (renderer.thirdPerson) {
      orbitCamera(cam, pos, me.eye + 0.4, input.yaw, input.pitch, 4);
    } else {
      cam.position.set(pos.x, pos.y + me.eye, pos.z);
    }
    const mine = renderer.avatars.get(game.myId);
    const held = st.slots[st.slot];
    if (mine) {
      mine.setLocalVisible(renderer.thirdPerson || me.dead || stunned);
      mine.setWeapon(held);
      mine.update(pos, { x: st.vx, y: st.vy, z: st.vz }, input.yaw, input.pitch, st.flags, vdt);
      giantify(mine, st.flags, jugScale(game.myId));
    }
    // sniper scope: zoom the world camera, slow the mouse, hide the gun
    const scoped = (st.flags & PF.SCOPED) !== 0 && !me.dead && !stunned && !killcam;
    if (scoped && !me.wasScoped) sfx.zoom(0.8);
    me.wasScoped = scoped;
    const fov = renderer.setZoom(scoped ? WEAPONS.sniper.zoomFov : baseFov, dt);
    input.zoom = fov / baseFov;
    hudEl.classList.toggle('scoped', fov < 45);
    renderer.followShadow(pos.x, pos.z);
    updatePrompt(st);
    renderer.vm.setWeapon(MODS.pans ? null : held);
    renderer.vm.update(vdt, Math.hypot(st.vx, st.vz), !(st.flags & PF.GROUNDED));
    hud.setHealth(me.hp, myMaxHp());
    hudEl.classList.toggle('dead', me.dead);
    hud.setWeapons(MODS.pans ? [{ id: 'pan', key: 'LMB', name: 'Frying Pan (only)', on: true, cd: st.mcd / WEAPONS.pan.cooldown }] : [
      ...st.slots.map((id, i) => ({ id, key: i === st.slot ? 'LMB' : keyName(input.binds.swap), name: WEAPONS[id].name, on: i === st.slot, cd: i === st.slot ? st.cd / WEAPONS[id].cooldown : 0 })),
      { id: 'pan', key: keyName(input.binds.melee), name: 'Frying Pan', on: false, cd: st.mcd / WEAPONS.pan.cooldown },
    ]);

    // everybody else: slightly in the past (adaptive delay), interpolated
    const rt = renderTime();
    for (const [id, av] of renderer.avatars) {
      if (id === game.myId) continue;
      const s = sampleRemote(id, rt);
      av.s = s;
      av.root.visible = !!s;
      if (!s) { av.setLaser(false); continue; }
      syncRagdoll(id, av, s.pos, s.vel, s.yaw, s.flags);
      if (vdt > 0) { av.setWeapon(MODS.pans ? 'pan' : s.w); av.update(s.pos, s.vel, s.yaw, s.pitch, s.flags, vdt); giantify(av, s.flags, jugScale(id)); }
      if (s.flags & PF.SCOPED && !(s.flags & (PF.DEAD | PF.RAGDOLL))) {
        const o = v3(s.pos.x, s.pos.y + PLAYER.eyeOffset, s.pos.z);
        const d = aimDir(s.yaw, s.pitch);
        const L = Math.min(120, worldRayDist(R, world, o, d, 120));
        av.setLaser(true, o, d, L);
      } else av.setLaser(false);
    }
    ragdolls?.step(vdt);
    pedestals.update(vdt);
    medkits.update(vdt);
    crates.update(vdt);
    if (me.nemesis && game.players.has(me.nemesis)) shotPings.set(me.nemesis, performance.now());   // your nemesis is always on the minimap
    minimap.draw(pos, input.yaw, st, game, renderer.avatars, shotPings, dt);
    renderProjectiles();
    const lavaY = updateMatchEvent();
    updateMatchHud(now);
    hazards.update(vdt, lavaY, (id) => {
      const av = renderer.avatars.get(id);
      if (!av || !av.root.visible) return id === game.myId ? pos : null;
      return av.rag ? av.rag.torso.translation() : id === game.myId ? pos : av.root.position;
    });
    hud.lavaGlow(Number.isFinite(lavaY) && !me.dead && st.y - 0.9 < lavaY + 1.5);

    const newest = game.snaps.length ? game.snaps[game.snaps.length - 1].tm : 0;
    hud.setDebug([
      `fps        ${fps}`,
      `ping       ${net.rtt.toFixed(0)} ms${net.fakeLag ? ` (fake +${net.fakeLag})` : ''}`,
      `interp     ${net.interpDelay().toFixed(0)} ms delay, jitter ${net.jitter.toFixed(1)} ms, buf ${(newest - rt).toFixed(0)} ms`,
      `quality    ${renderer.qualityName()}  (F7 to change)`,
      `pending    ${me.pending.length} inputs`,
      `correction ${(me.lastCorr * 100).toFixed(1)} cm  (${me.corrCount} >1mm, max ${((me.maxCorr || 0) * 100).toFixed(1)} cm)`,
      `players    ${game.players.size}`,
      `pos        ${st.x.toFixed(2)} ${st.y.toFixed(2)} ${st.z.toFixed(2)}`,
      `net in     ${(net.bytesIn / 1024).toFixed(0)} KB`,
    ]);
  }
  fx.update(vdt * (killcam ? 0.35 : 1));
  const stunnedNow = (me.st.flags & PF.RAGDOLL) !== 0;
  renderer.autoTune(fps, dt);
  renderer.render(dt, game.joined && !renderer.thirdPerson && !me.dead && !stunnedNow && renderer.camera.fov > 45);
}
requestAnimationFrame(frame);

// expose for debugging / automated tests
window.__nhf = { game, me, net, input, renderer };
