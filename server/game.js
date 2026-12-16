// The authoritative game: owns players, runs the fixed-tick simulation,
// resolves damage/deaths, and broadcasts snapshots + events.
import { TICK_RATE, SNAPSHOT_RATE, HISTORY_MS, MAX_PLAYERS, PLAYER } from '../shared/constants.js';
import { C2S, S2C, EV, PF, BTN, encode, sanitizeName, r4, PROTOCOL_VERSION } from '../shared/protocol.js';
import { MAPS, DEFAULT_MAP } from '../shared/maps.js';
import { makeController, makePlayerCollider, newMoveState, stepMove } from '../shared/movement.js';
import { simulateInput } from '../shared/sim.js';
import { WEAPONS, MAX_HP, RESPAWN_TICKS, START_SLOTS, initWeaponState } from '../shared/weapons-config.js';
import { WeaponSystem } from './weapons.js';
import { createWorld } from './physics.js';

const PALETTE = ['#ff3b3b', '#3bff6f', '#3b8bff', '#ffe03b', '#ff3bf0', '#3bf7ff', '#ff9a3b', '#a03bff', '#b6ff3b', '#ff6f9f'];
const MAX_INPUTS_PER_TICK = 10;
const MAX_QUEUE = 120;
const STARVE_TICKS = 180; // 3 s of silence (frozen/crashed client) before the server moves you itself.
                          // Hidden tabs keep sending inputs, and stepping earlier would fight prediction.
const LAST_HIT_CREDIT_TICKS = 5 * TICK_RATE; // knocked into the void within 5 s = that player's kill
const MEDKIT_HEAL = 50;
const MEDKIT_RESPAWN_TICKS = 20 * TICK_RATE;
const MEDKIT_RADIUS = 1.2;

export class Game {
  constructor(R) {
    this.R = R;
    this.tick = 0;
    this.startMs = Date.now();
    this.players = new Map();
    this.nextId = 1;
    this.hostId = null;
    this.events = [];
    this.scoresDirty = false;
    this.weapons = new WeaponSystem(this);
    // Host-only secret cheats. Nobody else is ever told about any of this.
    this.godIds = new Set();    // can't be hurt
    this.missIds = new Set();   // everything these players shoot misses
    this.loadMap(DEFAULT_MAP);
  }

  // Server clock in ms, shared with clients. It's *simulation* time (tick-based), not wall time,
  // so snapshot/history timestamps are perfectly evenly spaced even when the OS wakes the
  // tick loop in bursts (Windows timers are ~15.6 ms coarse). Remote players move smoother.
  now() { return this.tick * 1000 / TICK_RATE; }

  loadMap(id) {
    this.mapId = id;
    this.map = MAPS[id];
    if (this.world) this.world.free();
    this.world = createWorld(this.R, this.map);
    this.cc = makeController(this.world);
    this.weapons.reset();
    this.killY = this.map.killY ?? PLAYER.killY;
    this.peds = this.map.pedestals.map(() => ({ ready: true, at: 0 }));
    this.kits = this.map.medkits.map(() => ({ ready: true, at: 0 }));
    for (const p of this.players.values()) {
      p.col = makePlayerCollider(this.R, this.world, [p.st.x, p.st.y, p.st.z]);
      this.respawn(p);
    }
  }

  // Host picked a new map: fresh round for everyone.
  setMap(id) {
    if (!MAPS[id]) return;
    this.loadMap(id);
    for (const p of this.players.values()) {
      p.kills = p.deaths = p.points = 0;
      for (const k in p.stats) p.stats[k] = 0;
      p.queue = [];       // inputs made in the old map make no sense here
    }
    this.events = [];
    this.broadcast(S2C.MAP, { map: id, peds: this.pedState(), kits: this.kitState() });
    this.scoresDirty = true;
    console.log(`[map] switched to ${this.map.name}`);
  }

  pedState() { return this.peds.map((s) => (s.ready ? 1 : 0)); }
  kitState() { return this.kits.map((s) => (s.ready ? 1 : 0)); }

  // Walk over a medkit to heal (only if you're actually hurt).
  stepMedkits() {
    let changed = false;
    for (let i = 0; i < this.kits.length; i++) {
      const k = this.kits[i];
      if (!k.ready) {
        if (this.tick >= k.at) { k.ready = true; changed = true; }
        continue;
      }
      const m = this.map.medkits[i];
      for (const p of this.players.values()) {
        if (p.dead || p.hp >= MAX_HP) continue;
        const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
        if (Math.hypot(p.st.x - m.p[0], p.st.z - m.p[2]) > MEDKIT_RADIUS || Math.abs(feet - m.p[1]) > 1.2) continue;
        const a = Math.min(MEDKIT_HEAL, MAX_HP - p.hp);
        p.hp += a;
        k.ready = false; k.at = this.tick + MEDKIT_RESPAWN_TICKS;
        this.event({ k: EV.HEAL, id: p.id, i, a });
        changed = true;
        break;
      }
    }
    if (changed) this.broadcast(S2C.KITS, { kits: this.kitState() });
  }

  // ---------- host cheats (shh) ----------
  cheat(h, msg) {
    const target = this.players.get(msg.id | 0);
    switch (msg.c) {
      case 'god':
        if (this.godIds.has(h.id)) this.godIds.delete(h.id); else this.godIds.add(h.id);
        break;
      case 'miss':
        if (!target) return;
        if (this.missIds.has(target.id)) this.missIds.delete(target.id); else this.missIds.add(target.id);
        break;
      case 'give': {
        const w = WEAPONS[msg.w];
        if (!w || h.dead) return;
        const st = h.st;
        if (st.slots.includes(w.id)) st.slot = st.slots.indexOf(w.id);
        else st.slots[st.slot] = w.id;
        st.cd = Math.max(st.cd, 10);
        break;
      }
      case 'heal':
        if (!h.dead) h.hp = MAX_HP;
        break;
      case 'yeet': {
        // launch someone into orbit. No kill credit, so it just looks like bad luck.
        if (!target || target.dead) return;
        const a = Math.random() * Math.PI * 2;
        target.st.vx += Math.cos(a) * 7; target.st.vz += Math.sin(a) * 7;
        target.st.vy = 21;
        target.st.flags &= ~PF.GROUNDED;
        break;
      }
      case 'state':
        break;
      default:
        return;
    }
    this.sendCheats(h);
  }
  sendCheats(h) {
    this.send(h, S2C.CHEATS, { god: this.godIds.has(h.id), miss: [...this.missIds] });
  }

  // E near a loaded pedestal: swap the weapon in your hands for it.
  tryPickup(p) {
    if (p.dead || p.st.flags & PF.RAGDOLL) return;
    const st = p.st;
    let best = -1, bestD = 1.8;
    this.map.pedestals.forEach((pd, i) => {
      if (!this.peds[i].ready) return;
      const d = Math.hypot(st.x - pd.p[0], (st.y - PLAYER.halfHeight) - (pd.p[1] + 0.6), st.z - pd.p[2]);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best < 0) return;
    const pd = this.map.pedestals[best];
    if (st.slots.includes(pd.w)) { st.slot = st.slots.indexOf(pd.w); return; }  // already have one
    st.slots[st.slot] = pd.w;
    st.cd = Math.max(st.cd, 20);
    this.peds[best] = { ready: false, at: this.tick + Math.round((pd.respawn || 25) * TICK_RATE) };
    this.event({ k: EV.PICKUP, id: p.id, w: pd.w, i: best });
    this.broadcast(S2C.PEDS, { peds: this.pedState() });
  }

  // ---------- connections ----------
  onConnect(ws) {
    if (this.players.size >= MAX_PLAYERS) {
      ws.send(encode(S2C.NOTICE, { m: `Lobby is full (${MAX_PLAYERS} max). Go outside.` }));
      ws.close();
      return null;
    }
    return { ws, joined: false };
  }

  onMessage(conn, msg) {
    if (!conn.joined) {
      if (msg.t === C2S.HELLO) this.join(conn, msg);
      return;
    }
    const p = conn.player;
    switch (msg.t) {
      case C2S.INPUT: {
        if (!Array.isArray(msg.c)) return;
        for (const c of msg.c) {
          if (!Array.isArray(c) || c.length < 5) continue;
          const seq = c[0] | 0;
          if (seq <= p.lastQueuedSeq) continue;
          const yaw = +c[2], pitch = +c[3], vt = +c[4];
          if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) continue;
          p.lastQueuedSeq = seq;
          p.queue.push({ seq, b: c[1] | 0, yaw, pitch, vt: Number.isFinite(vt) ? vt : this.now() });
        }
        if (p.queue.length > MAX_QUEUE) p.queue.splice(0, p.queue.length - MAX_QUEUE);
        break;
      }
      case C2S.PING:
        this.send(p, S2C.PONG, { c: msg.c, s: this.now() });
        break;
      case C2S.SET_MAP:
        if (p.id === this.hostId && typeof msg.map === 'string' && MAPS[msg.map] && this.tick - (this.lastMapSwitch ?? -1e9) > TICK_RATE) {
          this.lastMapSwitch = this.tick;
          this.setMap(msg.map);
        }
        break;
      case C2S.CHEAT:
        if (p.id === this.hostId) this.cheat(p, msg);   // everyone else: silently ignored
        break;
      case C2S.CHAT: {
        const m = typeof msg.m === 'string' ? msg.m.replace(/[\u0000-\u001f]/g, '').slice(0, 140).trim() : '';
        if (m) this.broadcast(S2C.CHAT, { id: p.id, m });
        break;
      }
    }
  }

  onClose(conn) {
    if (!conn.joined) return;
    const p = conn.player;
    this.players.delete(p.id);
    this.godIds.delete(p.id);
    this.missIds.delete(p.id);
    if (p.col) this.world.removeCollider(p.col, false);
    this.broadcast(S2C.LEAVE, { id: p.id });
    if (this.hostId === p.id) {
      const next = this.players.keys().next();
      this.hostId = next.done ? null : next.value;
      this.broadcast(S2C.HOST, { id: this.hostId });
    }
    this.scoresDirty = true;
    console.log(`[-] ${p.name} left (${this.players.size} online)`);
  }

  join(conn, msg) {
    if (this.players.size >= MAX_PLAYERS) {
      conn.ws.send(encode(S2C.NOTICE, { m: `Lobby is full (${MAX_PLAYERS} max). Go outside.` }));
      conn.ws.close();
      return;
    }
    const id = this.nextId++;
    let name = sanitizeName(msg.name) || `Victim${id}`;
    // no duplicate names, that's confusing for the kill feed
    const names = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    let base = name.slice(0, 13), n = 2;
    while (names.has(name.toLowerCase())) name = `${base}${n++}`;
    const used = new Set([...this.players.values()].map((p) => p.color));
    let color = /^#[0-9a-f]{6}$/i.test(msg.color) && !used.has(msg.color) ? msg.color : null;
    if (!color) color = PALETTE.find((c) => !used.has(c)) || PALETTE[id % PALETTE.length];

    const p = {
      id, name, color, ws: conn.ws,
      st: newMoveState(),
      col: null,
      queue: [], lastQueuedSeq: -1, ackSeq: -1,
      starve: 0,
      history: [],     // [{tm, x, y, z, yaw, flags}] for lag compensation
      hp: MAX_HP, dead: false, respawnTick: 0,
      lastHit: null,   // {id, w, tick} who last hurt you, for void-kill credit
      kills: 0, deaths: 0, points: 0,
      stats: { backstabs: 0, selfDamage: 0, voidDeaths: 0, fallDeaths: 0, damageTaken: 0, ragdolls: 0, corpseKicks: 0 },
      kickCd: new Map(),  // corpseId -> tick when we may kick it again
    };
    initWeaponState(p.st);
    p.col = makePlayerCollider(this.R, this.world, [0, 2, 0]);
    this.respawn(p);
    conn.joined = true;
    conn.player = p;
    this.players.set(id, p);
    if (this.hostId == null) this.hostId = id;

    this.send(p, S2C.WELCOME, {
      version: PROTOCOL_VERSION,
      id, hostId: this.hostId, tick: this.tick, time: this.now(), map: this.mapId, peds: this.pedState(), kits: this.kitState(),
      maps: Object.values(MAPS).map((m) => ({ id: m.id, name: m.name })),
      players: [...this.players.values()].map(info),
    });
    this.broadcast(S2C.JOIN, { p: info(p) }, p.id);
    this.scoresDirty = true;
    console.log(`[+] ${p.name} joined (${this.players.size} online)`);
  }

  respawn(p) {
    // pick the spawn furthest from everyone else so you don't spawn inside a frying pan
    const others = [...this.players.values()].filter((o) => o !== p && !o.dead);
    let best = this.map.spawns[0], bestD = -1;
    for (const s of this.map.spawns) {
      let d = 1e9;
      for (const o of others) d = Math.min(d, Math.hypot(o.st.x - s[0], o.st.z - s[2]));
      d += Math.random() * 3;
      if (d > bestD) { bestD = d; best = s; }
    }
    const st = p.st;
    st.x = best[0]; st.y = best[1] + PLAYER.halfHeight + PLAYER.radius; st.z = best[2];
    st.vx = st.vy = st.vz = 0;
    st.yaw = best[3]; st.pitch = 0;
    st.flags = 0;
    st.stun = 0;
    st.cd = 0; st.mcd = 0;
    st.slots = START_SLOTS.slice(); st.slot = 0;   // pedestal loot doesn't survive death
    p.hp = MAX_HP;
    p.dead = false;
    p.lastHit = null;
    p.col.setTranslation({ x: st.x, y: st.y, z: st.z });
    p.history = [];
    p.teleported = true; // tells the client to snap instead of smoothing
  }

  // ---------- combat ----------
  /** Hurt someone. attacker may be null (world). opts: {point, knock:{x,y,z}, back} */
  damage(v, attacker, amount, w, opts = {}) {
    // host cheats: god mode, and jinxed players whose shots never land
    if (this.godIds.has(v.id) && !v.dead) return;
    if (attacker && attacker !== v && this.missIds.has(attacker.id)) return;
    const st = v.st;
    let big = false;
    if (opts.knock) {
      const k = opts.knock;
      st.vx += k.x; st.vz += k.z;
      if (k.y > 0) st.vy = Math.max(st.vy, 0) + k.y;
      st.flags &= ~PF.GROUNDED;   // airborne: no ground friction eating the knockback
      // huge hits turn you into a ragdoll for a bit
      // big hits get comic text and hit-stop, but you keep control: only the dead ragdoll
      if (Math.hypot(k.x, k.z) >= PLAYER.knockStun || k.y >= 7) big = true;
    }
    const pt = opts.point || st;
    const P3 = [r4(pt.x), r4(pt.y), r4(pt.z)];
    if (v.dead) {
      // corpses don't take damage, but they do fly. Kick them around, it's fine.
      this.event({ k: EV.HIT, a: attacker ? attacker.id : 0, v: v.id, d: 0, w, p: P3, big: big ? 1 : 0 });
      return;
    }
    const dmg = Math.min(v.hp, Math.round(amount));
    v.hp -= dmg;
    v.stats.damageTaken += dmg;
    if (attacker === v) v.stats.selfDamage += dmg;
    if (attacker && attacker !== v) v.lastHit = { id: attacker.id, w, tick: this.tick };
    this.event({ k: EV.HIT, a: attacker ? attacker.id : 0, v: v.id, d: dmg, w, p: P3, back: opts.back ? 1 : 0, big: big ? 1 : 0 });
    if (v.hp <= 0) this.kill(v, attacker, w, opts.how || (opts.back ? 'back' : attacker === v ? 'self' : 'normal'), opts.extra);
  }

  kill(v, attacker, w, how, extra) {
    v.dead = true;
    v.hp = 0;
    v.st.flags |= PF.DEAD;
    v.respawnTick = this.tick + RESPAWN_TICKS;
    v.deaths++;
    if (how === 'void') v.stats.voidDeaths++;
    if (how === 'fall') v.stats.fallDeaths++;
    if (attacker && attacker !== v) {
      attacker.kills++;
      attacker.points++;
      if (how === 'back') attacker.stats.backstabs++;
    } else if (how === 'self' || how === 'void' || how === 'fall') {
      v.points = Math.max(0, v.points - 1);
    }
    this.event({ k: EV.KILL, a: attacker ? attacker.id : 0, v: v.id, w, how, r: Math.random(), ...extra });
    this.scoresDirty = true;
    console.log(`[x] ${v.name} died (${how}, ${w}${attacker && attacker !== v ? ` by ${attacker.name}` : ''})`);
  }

  // ---------- simulation ----------
  step() {
    this.tick++;
    const tm = this.now();
    for (const p of this.players.values()) {
      const ctx = { cc: this.cc, col: p.col, pads: this.map.pads, zones: this.map.zones };
      let n = 0;
      // Inputs arrive in bursts (network/timer jitter). Consume them at a steady pace so other
      // players see you move smoothly, but speed up when a backlog builds so latency stays low.
      const q = p.queue.length;
      const budget = q > 8 ? MAX_INPUTS_PER_TICK : q > 5 ? 3 : q > 2 ? 2 : 1;
      while (p.queue.length && n < budget) {
        const inp = p.queue.shift();
        const pressedE = inp.b & BTN.INTERACT & ~p.st.lb;
        simulateInput(p.st, inp, ctx, (res) => this.weapons.onAction(p, inp, res));
        p.ackSeq = inp.seq;
        n++;
        if (pressedE) this.tryPickup(p);
      }
      if (n === 0) {
        // Client went quiet (frozen / crashed): keep gravity going so nobody hovers.
        if (++p.starve > STARVE_TICKS) { stepMove(p.st, { b: 0, yaw: p.st.yaw, pitch: p.st.pitch }, ctx); if (process.env.NHF_DEBUG) console.log('[debug] starve step', p.name); }
      } else p.starve = 0;

      if (p.st.y < this.killY) {
        if (!p.dead) {
          const lh = p.lastHit && this.tick - p.lastHit.tick < LAST_HIT_CREDIT_TICKS ? this.players.get(p.lastHit.id) : null;
          this.kill(p, lh || null, lh ? p.lastHit.w : 'void', 'void');
        }
        // park the body somewhere harmless until respawn
        p.st.y = this.killY; p.st.vy = 0; p.st.vx = 0; p.st.vz = 0;
        p.col.setTranslation({ x: p.st.x, y: p.st.y, z: p.st.z });
      }
      if (p.dead && this.tick >= p.respawnTick) {
        this.respawn(p);
        this.event({ k: EV.SPAWN, id: p.id });
      }

      p.history.push({ tm, x: p.st.x, y: p.st.y, z: p.st.z, yaw: p.st.yaw, flags: p.st.flags });
      while (p.history.length && p.history[0].tm < tm - HISTORY_MS) p.history.shift();
    }
    this.kickCorpses();
    this.stepMedkits();
    for (let i = 0; i < this.peds.length; i++) {
      if (!this.peds[i].ready && this.tick >= this.peds[i].at) {
        this.peds[i].ready = true;
        this.broadcast(S2C.PEDS, { peds: this.pedState() });
      }
    }
    this.weapons.stepProjectiles();
    this.world.step();

    if (this.events.length) {
      this.broadcast(S2C.EVENTS, { e: this.events });
      this.events = [];
    }
    if (this.scoresDirty) {
      this.scoresDirty = false;
      this.broadcast(S2C.SCORES, { s: this.scores() });
    }
    if (this.tick % Math.round(TICK_RATE / SNAPSHOT_RATE) === 0) this.sendSnapshot(tm);
  }

  // Running into a corpse punts it.
  kickCorpses() {
    for (const v of this.players.values()) {
      if (!v.dead) continue;
      for (const a of this.players.values()) {
        if (a === v || a.dead) continue;
        const dx = v.st.x - a.st.x, dz = v.st.z - a.st.z, dy = v.st.y - a.st.y;
        const d = Math.hypot(dx, dz);
        const speed = Math.hypot(a.st.vx, a.st.vz);
        if (d > 0.95 || Math.abs(dy) > 1.3 || speed < 2) continue;
        if ((a.kickCd.get(v.id) || 0) > this.tick) continue;
        a.kickCd.set(v.id, this.tick + 20);
        const nx = d > 0.01 ? dx / d : a.st.vx / speed, nz = d > 0.01 ? dz / d : a.st.vz / speed;
        const k = 4 + speed * 0.6;
        a.stats.corpseKicks++;
        this.damage(v, a, 0, 'kick', { point: { x: v.st.x, y: v.st.y, z: v.st.z }, knock: { x: nx * k, y: 3.5, z: nz * k } });
      }
    }
  }

  event(e) { this.events.push(e); }

  scores() {
    return [...this.players.values()].map((p) => [p.id, p.kills, p.deaths, p.points]);
  }

  sendSnapshot(tm) {
    const ps = [];
    for (const p of this.players.values()) {
      const s = p.st;
      ps.push([
        p.id, r4(s.x), r4(s.y), r4(s.z), r4(s.vx), r4(s.vy), r4(s.vz), r4(s.yaw), r4(s.pitch), s.flags, p.ackSeq, p.teleported ? 1 : 0,
        p.hp, s.slot, s.cd, s.mcd, s.lb, WEAPONS[s.slots[0]].idx, WEAPONS[s.slots[1]].idx, s.stun | 0,
      ]);
      p.teleported = false;
    }
    this.broadcast(S2C.SNAPSHOT, { k: this.tick, tm, p: ps, pr: this.weapons.snapshot() });
  }

  // ---------- send helpers ----------
  send(p, type, body) {
    if (p.ws.readyState === 1) p.ws.send(encode(type, body));
  }
  broadcast(type, body, exceptId) {
    const data = encode(type, body);
    for (const p of this.players.values()) {
      if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
    }
  }
}

function info(p) {
  return { id: p.id, name: p.name, color: p.color };
}
