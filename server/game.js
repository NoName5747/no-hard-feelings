// The authoritative game: owns players, runs the fixed-tick simulation,
// resolves damage/deaths, and broadcasts snapshots + events.
import { TICK_RATE, SNAPSHOT_RATE, HISTORY_MS, MAX_PLAYERS, PLAYER } from '../shared/constants.js';
import { C2S, S2C, EV, PF, BTN, encode, sanitizeName, r4, PROTOCOL_VERSION } from '../shared/protocol.js';
import { MAPS, DEFAULT_MAP } from '../shared/maps.js';
import { makeController, makePlayerCollider, newMoveState, stepMove } from '../shared/movement.js';
import { simulateInput } from '../shared/sim.js';
import { WEAPONS, MAX_HP, RESPAWN_TICKS, START_SLOTS, CRATE_LOOT, initWeaponState } from '../shared/weapons-config.js';
import { WeaponSystem } from './weapons.js';
import { Bullying } from './bullying.js';
import { Hazards } from './hazards.js';
import { MatchEvents } from './events.js';
import { Match } from './match.js';
import { createWorld } from './physics.js';

const PALETTE = ['#ff3b3b', '#3bff6f', '#3b8bff', '#ffe03b', '#ff3bf0', '#3bf7ff', '#ff9a3b', '#a03bff', '#b6ff3b', '#ff6f9f'];
const MAX_INPUTS_PER_TICK = 10;
const MAX_QUEUE = 60;            // 1 s of inputs; anything older is dropped
const MAX_INPUTS_PER_MSG = 64;   // the real client sends at most 30 at once (after a long frame)
// Every player earns one input of "simulation time" per server tick and can bank up to
// INPUT_BANK of it. That pays for catching up after a lag spike (the client kept playing
// while its inputs were stuck), but nobody can be simulated faster than real time: a
// modified client that floods inputs just fills its own queue, it doesn't run or shoot faster.
const INPUT_BANK = 60;           // 1 s: covers real hiccups (Wi-Fi, GC, alt-tab) without corrections. A cheat
                                 // faking lag can at most freeze for a second, then cover that second's path
const BACKLOG_TRIM_TICKS = 60;   // a backlog that hasn't drained after 1 s (long lag spike, clock drift)
const BACKLOG_TRIM_EVERY = 15;   // ...loses its oldest input 4 times a second until it's gone
const STARVE_TICKS = 180; // 3 s of silence (frozen/crashed client) before the server moves you itself.
                          // Hidden tabs keep sending inputs, and stepping earlier would fight prediction.
const r3 = (v) => Math.round(v * 1000) / 1000;
const r2 = (v) => Math.round(v * 100) / 100;
const LAST_HIT_CREDIT_TICKS = 5 * TICK_RATE; // knocked into the void within 5 s = that player's kill
const MEDKIT_HEAL = 50;
const MEDKIT_RESPAWN_TICKS = 20 * TICK_RATE;
const MEDKIT_RADIUS = 1.2;
const CRATE_RESPAWN_TICKS = 30 * TICK_RATE;
const MAX_PEELS = 8;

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
    this.bully = new Bullying(this);
    this.hazards = new Hazards(this);
    this.matchEv = new MatchEvents(this);
    this.loadMap(DEFAULT_MAP);
    this.match = new Match(this);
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
    this.hazards.load(this.map, this.world);
    this.world.step();
    this.cc = makeController(this.world);
    this.weapons.reset();
    this.matchEv.reset();
    this.killY = this.map.killY ?? PLAYER.killY;
    this.peds = this.map.pedestals.map(() => ({ ready: true, at: 0 }));
    this.kits = this.map.medkits.map(() => ({ ready: true, at: 0 }));
    this.crates = this.map.crates.map(() => ({ ready: true, at: 0 }));
    this.peels = [];     // banana peels on the floor: {id, x, y, z, owner, until}
    this.nextPeelId = 1;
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
    this.bully.resetMatch();
    this.events = [];
    this.broadcast(S2C.MAP, { map: id, peds: this.pedState(), kits: this.kitState(), crates: this.crateState(), world: this.hazards.state(), mev: this.matchEv.state() });
    this.scoresDirty = true;
    console.log(`[map] switched to ${this.map.name}`);
  }

  pedState() { return this.peds.map((s) => (s.ready ? 1 : 0)); }
  kitState() { return this.kits.map((s) => (s.ready ? 1 : 0)); }
  crateState() { return this.crates.map((s) => (s.ready ? 1 : 0)); }
  hazState() { return this.peels.map((h) => [h.id, r4(h.x), r4(h.y), r4(h.z)]); }

  // Push/pull without damage (leaf blower, magnet). Still counts for void-kill credit.
  shove(v, attacker, w, k) {
    if (v.dead && v.carriedBy) return;
    if (v.dead) { v.st.vx += k.x; v.st.vz += k.z; return; }
    const m = this.bully.knockMul(attacker) * (this.match ? this.match.knockMul(v) : 1);   // underdog pushes harder, the Juggernaut barely moves
    if (m !== 1) k = { x: k.x * m, y: k.y, z: k.z * m };
    v.st.vx += k.x; v.st.vz += k.z;
    // cap the sideways speed so holding the trigger doesn't reach light speed
    const hs = Math.hypot(v.st.vx, v.st.vz);
    if (hs > 14) { v.st.vx *= 14 / hs; v.st.vz *= 14 / hs; }
    if (k.y > 0) v.st.vy = Math.max(v.st.vy, k.y);
    if (k.y > 0.2) v.st.flags &= ~PF.GROUNDED;
    if (attacker && attacker !== v) v.lastHit = { id: attacker.id, w, tick: this.tick };
  }

  addPeel(x, y, z, owner) {
    this.peels.push({ id: this.nextPeelId++, x, y, z, owner, until: this.tick + Math.round(WEAPONS.banana.peelLife * TICK_RATE), armAt: this.tick + 30 });
    if (this.peels.length > MAX_PEELS) this.peels.shift();
    this.broadcast(S2C.HAZ, { h: this.hazState() });
  }

  // Step on a peel: you go sliding (fast, a bit up) wherever you were heading. You keep control.
  stepPeels() {
    if (!this.peels.length) return;
    let changed = false;
    const w = WEAPONS.banana;
    for (let i = this.peels.length - 1; i >= 0; i--) {
      const h = this.peels[i];
      if (this.tick > h.until) { this.peels.splice(i, 1); changed = true; continue; }
      for (const p of this.players.values()) {
        if (p.dead) continue;
        if (p.id === h.owner && this.tick < h.armAt) continue;
        const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
        if (Math.hypot(p.st.x - h.x, p.st.z - h.z) > 0.75 || Math.abs(feet - h.y) > 0.6) continue;
        const sp = Math.hypot(p.st.vx, p.st.vz);
        const dx = sp > 0.5 ? p.st.vx / sp : -Math.sin(p.st.yaw), dz = sp > 0.5 ? p.st.vz / sp : -Math.cos(p.st.yaw);
        p.st.vx = dx * w.slipSpeed; p.st.vz = dz * w.slipSpeed; p.st.vy = 5;
        p.st.flags &= ~PF.GROUNDED;
        this.event({ k: EV.SLIP, id: p.id, p: [r4(h.x), r4(h.y), r4(h.z)], by: h.owner });
        const thrower = this.players.get(h.owner) || null;
        this.damage(p, thrower, w.slipDamage, 'banana', { point: { x: h.x, y: h.y + 0.2, z: h.z }, how: thrower === p ? 'self' : undefined });
        this.peels.splice(i, 1); changed = true;
        break;
      }
    }
    if (changed) this.broadcast(S2C.HAZ, { h: this.hazState() });
  }

  // E on a mystery crate: random weapon, or a nasty surprise.
  tryCrate(p) {
    if (p.dead || !this.match.canPickUp(p)) return false;
    const st = p.st;
    for (let i = 0; i < this.crates.length; i++) {
      if (!this.crates[i].ready) continue;
      const c = this.map.crates[i];
      if (Math.hypot(st.x - c.p[0], (st.y - PLAYER.halfHeight) - (c.p[1] + 0.6), st.z - c.p[2]) > 1.9) continue;
      let total = 0;
      for (const [, wt] of CRATE_LOOT) total += wt;
      let r = Math.random() * total, pick = 'trap';
      for (const [id, wt] of CRATE_LOOT) { if ((r -= wt) < 0) { pick = id; break; } }
      this.crates[i] = { ready: false, at: this.tick + CRATE_RESPAWN_TICKS };
      this.event({ k: EV.CRATE, id: p.id, i, w: pick });
      if (pick === 'trap') {
        const d = norm2(st.x - c.p[0], st.z - c.p[2]);
        this.damage(p, null, 35, 'crate', { point: { x: c.p[0], y: c.p[1] + 0.6, z: c.p[2] }, knock: { x: d.x * 9, y: 9, z: d.z * 9 } });
      } else if (st.slots.includes(pick)) st.slot = st.slots.indexOf(pick);
      else { st.slots[st.slot] = pick; st.cd = Math.max(st.cd, 20); }
      this.broadcast(S2C.CRATES, { crates: this.crateState() });
      return true;
    }
    return false;
  }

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
        const max = this.match.maxHp(p);
        if (p.dead || p.hp >= max) continue;
        const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
        if (Math.hypot(p.st.x - m.p[0], p.st.z - m.p[2]) > MEDKIT_RADIUS || Math.abs(feet - m.p[1]) > 1.2) continue;
        const a = Math.min(MEDKIT_HEAL, max - p.hp);
        p.hp += a;
        k.ready = false; k.at = this.tick + MEDKIT_RESPAWN_TICKS;
        this.event({ k: EV.HEAL, id: p.id, i, a });
        changed = true;
        break;
      }
    }
    if (changed) this.broadcast(S2C.KITS, { kits: this.kitState() });
  }



  // E near a loaded pedestal: swap the weapon in your hands for it.
  tryPickup(p) {
    if (p.dead || p.st.flags & PF.RAGDOLL || !this.match.canPickUp(p)) return;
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
        if (!Array.isArray(msg.c) || msg.c.length > MAX_INPUTS_PER_MSG) return;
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
      case C2S.LOBBY:
        if (this.tick - (this.lastLobbyMsg ?? -1e9) < 6) break;   // no spamming map reloads
        this.lastLobbyMsg = this.tick;
        this.match.setSettings(p, msg);
        break;
      case C2S.START:
        this.match.start(p);
        break;
      case C2S.ABORT:
        this.match.abort(p);
        break;
      case C2S.RENAME:
        if (typeof msg.n === 'string') this.bully.setRenameText(p, msg.n);
        break;
      case C2S.CHAT: {
        // 5 messages in a burst, then one every 1.5 s: enough to trash-talk, not to spam
        const t = this.tick;
        p.chatTokens = Math.min(5, (p.chatTokens ?? 5) + (t - (p.chatAt ?? t)) / (1.5 * TICK_RATE));
        p.chatAt = t;
        if (p.chatTokens < 1) { this.send(p, S2C.NOTICE, { m: 'Slow down. Chat is cooling off.' }); break; }
        p.chatTokens--;
        const m = typeof msg.m === 'string' ? msg.m.replace(/[\u0000-\u001f]/g, '').slice(0, 140).trim() : '';
        if (m) this.broadcast(S2C.CHAT, { id: p.id, m });
        break;
      }
    }
  }

  onClose(conn) {
    if (!conn.joined) return;
    const p = conn.player;
    if (p.carrying) this.bully.drop(p, false);
    this.players.delete(p.id);
    this.bully.onLeave(p);
    this.match.onLeave(p);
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
      queue: [], lastQueuedSeq: -1, ackSeq: -1, credits: INPUT_BANK, backlog: 0,
      starve: 0,
      history: [],     // [{tm, x, y, z, yaw, flags}] for lag compensation
      hp: MAX_HP, dead: false, respawnTick: 0,
      lastHit: null,   // {id, w, tick} who last hurt you, for void-kill credit
      kills: 0, deaths: 0, points: 0,
      stats: { backstabs: 0, selfDamage: 0, voidDeaths: 0, fallDeaths: 0, damageTaken: 0, ragdolls: 0, corpseKicks: 0 },
      kickCd: new Map(),  // corpseId -> tick when we may kick it again
    };
    initWeaponState(p.st);
    this.bully.initPlayer(p);
    p.col = makePlayerCollider(this.R, this.world, [0, 2, 0]);
    this.respawn(p);
    conn.joined = true;
    conn.player = p;
    this.players.set(id, p);
    if (this.hostId == null) this.hostId = id;

    this.send(p, S2C.WELCOME, {
      version: PROTOCOL_VERSION,
      id, hostId: this.hostId, tick: this.tick, time: this.now(), map: this.mapId, peds: this.pedState(), kits: this.kitState(), crates: this.crateState(), haz: this.hazState(), looks: this.bully.looks(),
      world: this.hazards.state(), mev: this.matchEv.state(), match: this.match.state_(),
      maps: Object.values(MAPS).map((m) => ({ id: m.id, name: m.name })),
      players: [...this.players.values()].map(info),
    });
    this.broadcast(S2C.JOIN, { p: info(p) }, p.id);
    this.match.onJoin(p);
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
    p.trapped = 0;
    p.parked = false;
    this.bully.onRespawn(p);
    this.match?.onRespawn(p);
  }

  // ---------- combat ----------
  /** Hurt someone. attacker may be null (world). opts: {point, knock:{x,y,z}, back} */
  damage(v, attacker, amount, w, opts = {}) {
    const st = v.st;
    let big = false;
    if (v.dead && v.carriedBy) return;   // being carried: you're a sack, not a target
    if (v.out) return;                    // out of the match: a ghost
    amount = this.match.filterDamage(v, attacker, amount);
    if (opts.knock) {
      const m = this.bully.knockMul(attacker) * this.match.knockMul(v);   // the underdog hits harder, the Juggernaut is heavy
      const k = m === 1 ? opts.knock : { x: opts.knock.x * m, y: opts.knock.y, z: opts.knock.z * m };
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
    this.event({ k: EV.HIT, a: attacker ? attacker.id : 0, v: v.id, d: dmg, w, p: P3, back: opts.back ? 1 : 0, big: big ? 1 : 0, ...(opts.note != null ? { n: opts.note } : {}) });
    this.bully.onHit(v, attacker, dmg);
    if (v.hp <= 0) this.kill(v, attacker, w, opts.how || (opts.back ? 'back' : attacker === v ? 'self' : 'normal'), opts.extra);
  }

  kill(v, attacker, w, how, extra) {
    v.dead = true;
    v.hp = 0;
    v.st.flags |= PF.DEAD;
    v.respawnTick = this.tick + RESPAWN_TICKS;
    v.deaths++;
    if (how === 'void' || how === 'trap') v.stats.voidDeaths++;
    if (how === 'fall') v.stats.fallDeaths++;
    if (attacker && attacker !== v) {
      attacker.kills++;
      if (how === 'back') attacker.stats.backstabs++;
    }
    this.match.onKill(v, attacker, how);
    this.event({ k: EV.KILL, a: attacker ? attacker.id : 0, v: v.id, w, how, r: Math.random(), ...extra });
    this.bully.onKill(v, attacker);
    this.scoresDirty = true;
    console.log(`[x] ${v.name} died (${how}, ${w}${attacker && attacker !== v ? ` by ${attacker.name}` : ''})`);
  }

  // ---------- simulation ----------
  step() {
    this.tick++;
    const tm = this.now();
    for (const p of this.players.values()) {
      const ctx = { cc: this.cc, col: p.col, pads: this.map.pads, zones: this.map.zones, push: this.map.push };
      let n = 0;
      // Inputs arrive in bursts (network/timer jitter). Consume them at a steady pace so other
      // players see you move smoothly, but speed up when a backlog builds so latency stays low.
      const q = p.queue.length;
      p.credits = Math.min(INPUT_BANK, p.credits + 1);
      const budget = Math.min(Math.floor(p.credits), q > 8 ? MAX_INPUTS_PER_TICK : q > 5 ? 3 : q > 2 ? 2 : 1);
      while (p.queue.length && n < budget) {
        const inp = p.queue.shift();
        const pressed = inp.b & ~p.st.lb;
        simulateInput(p.st, inp, ctx, (res) => this.weapons.onAction(p, inp, res));
        p.ackSeq = inp.seq;
        n++;
        // E does the first thing that applies: shake off a bucket, throw/dunk a body, open a crate,
        // pick up a body, slap a KICK ME sign, grab a pedestal weapon
        if (pressed & BTN.INTERACT) {
          if (!this.bully.interactFirst(p) && !this.tryCrate(p) && !this.bully.interactSecond(p)) this.tryPickup(p);
        }
        if (pressed) this.bully.onButtons(p, pressed);
      }
      p.credits -= n;
      // A small standing backlog that never drains is pure added latency (e.g. the client's
      // clock runs a hair fast). Drop the oldest input now and then: the client barely notices.
      if (p.queue.length > 3 && p.credits < 1) {
        if (++p.backlog > BACKLOG_TRIM_TICKS && p.backlog % BACKLOG_TRIM_EVERY === 0) p.queue.shift();
      } else p.backlog = 0;
      if (n === 0) {
        // Client went quiet (frozen / crashed): keep gravity going so nobody hovers.
        if (++p.starve > STARVE_TICKS) { stepMove(p.st, { b: 0, yaw: p.st.yaw, pitch: p.st.pitch }, ctx); if (process.env.NHF_DEBUG) console.log('[debug] starve step', p.name); }
      } else p.starve = 0;

      if (p.st.y < this.killY) {
        if (!p.dead) {
          const lh = p.lastHit && this.tick - p.lastHit.tick < LAST_HIT_CREDIT_TICKS ? this.players.get(p.lastHit.id) : null;
          if (p.trapped && this.tick - p.trapped < 6 * TICK_RATE && !lh) this.kill(p, null, 'trap', 'trap');   // the leader's trapdoor: no penalty, just shame
          else this.kill(p, lh || null, lh ? p.lastHit.w : 'void', 'void');
        }
        // park the body somewhere harmless until respawn
        p.st.y = this.killY; p.st.vy = 0; p.st.vx = 0; p.st.vz = 0;
        p.col.setTranslation({ x: p.st.x, y: p.st.y, z: p.st.z });
      }
      if (p.dead && this.tick >= p.respawnTick) {
        if (this.match.mayRespawn(p)) {
          this.respawn(p);
          this.event({ k: EV.SPAWN, id: p.id });
        } else if (!p.parked) {
          // out of the match (Hot Potato): tidy the body away while they spectate
          p.parked = true;
          if (p.carriedBy) { const c = this.players.get(p.carriedBy); if (c) this.bully.drop(c, false); }
          p.st.x = 0; p.st.z = 0; p.st.y = this.killY; p.st.vx = p.st.vy = p.st.vz = 0;
          p.col.setTranslation({ x: 0, y: this.killY, z: 0 });
        }
      }

      p.history.push({ tm, x: p.st.x, y: p.st.y, z: p.st.z, yaw: p.st.yaw, flags: p.st.flags });
      while (p.history.length && p.history[0].tm < tm - HISTORY_MS) p.history.shift();
    }
    this.match.step();
    this.matchEv.step();
    this.hazards.step();
    this.bully.step();
    this.kickCorpses();
    this.stepMedkits();
    this.stepPeels();
    for (let i = 0; i < this.crates.length; i++) {
      if (!this.crates[i].ready && this.tick >= this.crates[i].at) {
        this.crates[i].ready = true;
        this.broadcast(S2C.CRATES, { crates: this.crateState() });
      }
    }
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
      if (!v.dead || v.carriedBy) continue;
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
    return [...this.players.values()].map((p) => [p.id, p.kills, p.deaths, p.points, p.hats.length, this.bully.humiliations(p)]);
  }

  // Every player gets their own entry at full precision (prediction replays from it), and
  // everyone else in a lighter form: fewer decimals and zeros for the fields only the owner uses
  // (input ack, cooldowns, stun). Entries are stringified once and stitched together per player.
  sendSnapshot(tm) {
    const full = [], lite = [];
    for (const p of this.players.values()) {
      const s = p.st, tele = p.teleported ? 1 : 0;
      const s0 = WEAPONS[s.slots[0]].idx, s1 = WEAPONS[s.slots[1]].idx;
      full.push(JSON.stringify([
        p.id, r4(s.x), r4(s.y), r4(s.z), r4(s.vx), r4(s.vy), r4(s.vz), r4(s.yaw), r4(s.pitch), s.flags, p.ackSeq, tele,
        p.hp, s.slot, s.cd, s.mcd, s.lb, s0, s1, s.stun | 0, s.scope | 0,
      ]));
      lite.push(JSON.stringify([
        p.id, r3(s.x), r3(s.y), r3(s.z), r2(s.vx), r2(s.vy), r2(s.vz), r3(s.yaw), r3(s.pitch), s.flags, 0, tele,
        Math.round(p.hp), s.slot, 0, 0, 0, s0, s1, 0,
      ]));
      p.teleported = false;
    }
    const head = `{"t":"${S2C.SNAPSHOT}","k":${this.tick},"tm":${tm},"pr":${JSON.stringify(this.weapons.snapshot())},"p":[`;
    let i = 0;
    for (const p of this.players.values()) {
      const parts = lite.slice();
      parts[i] = full[i];
      i++;
      if (p.ws.readyState === 1) p.ws.send(head + parts.join(',') + ']}');
    }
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

function norm2(x, z) {
  const l = Math.hypot(x, z);
  return l > 1e-6 ? { x: x / l, z: z / l } : { x: 0, z: 0 };
}

function info(p) {
  return { id: p.id, name: p.name, color: p.color };
}
