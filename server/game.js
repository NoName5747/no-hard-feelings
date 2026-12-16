// The authoritative game: owns players, runs the fixed-tick simulation,
// and broadcasts snapshots.
import { DT, TICK_RATE, SNAPSHOT_RATE, HISTORY_MS, MAX_PLAYERS, PLAYER } from '../shared/constants.js';
import { C2S, S2C, PS, encode, sanitizeName, r4, PROTOCOL_VERSION } from '../shared/protocol.js';
import { MAPS, DEFAULT_MAP } from '../shared/maps.js';
import { makeController, makePlayerCollider, newMoveState, stepMove } from '../shared/movement.js';
import { createWorld } from './physics.js';

const PALETTE = ['#ff3b3b', '#3bff6f', '#3b8bff', '#ffe03b', '#ff3bf0', '#3bf7ff', '#ff9a3b', '#a03bff', '#b6ff3b', '#ff6f9f'];
const MAX_INPUTS_PER_TICK = 10;
const MAX_QUEUE = 120;
const STARVE_TICKS = 60; // ~1 s of silence before the server moves you itself (hidden tab, frozen PC)

export class Game {
  constructor(R) {
    this.R = R;
    this.tick = 0;
    this.startMs = Date.now();
    this.players = new Map();
    this.nextId = 1;
    this.hostId = null;
    this.loadMap(DEFAULT_MAP);
  }

  now() { return Date.now() - this.startMs; }   // server clock in ms, shared with clients

  loadMap(id) {
    this.mapId = id;
    this.map = MAPS[id];
    if (this.world) this.world.free();
    this.world = createWorld(this.R, this.map);
    this.cc = makeController(this.world);
    for (const p of this.players.values()) {
      p.col = makePlayerCollider(this.R, this.world, [p.st.x, p.st.y, p.st.z]);
      this.respawn(p);
    }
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
    if (p.col) this.world.removeCollider(p.col, false);
    this.broadcast(S2C.LEAVE, { id: p.id });
    if (this.hostId === p.id) {
      const next = this.players.keys().next();
      this.hostId = next.done ? null : next.value;
      this.broadcast(S2C.HOST, { id: this.hostId });
    }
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
      queue: [], lastQueuedSeq: -1, ackSeq: -1, lastInput: { b: 0, yaw: 0, pitch: 0 },
      starve: 0,
      history: [],     // [{tm, x, y, z, flags}] for lag compensation
    };
    p.col = makePlayerCollider(this.R, this.world, [0, 2, 0]);
    this.respawn(p);
    conn.joined = true;
    conn.player = p;
    this.players.set(id, p);
    if (this.hostId == null) this.hostId = id;

    this.send(p, S2C.WELCOME, {
      version: PROTOCOL_VERSION,
      id, hostId: this.hostId, tick: this.tick, time: this.now(), map: this.mapId,
      players: [...this.players.values()].map(info),
    });
    this.broadcast(S2C.JOIN, { p: info(p) }, p.id);
    console.log(`[+] ${p.name} joined (${this.players.size} online)`);
  }

  respawn(p) {
    // pick the spawn furthest from everyone else so you don't spawn inside a frying pan
    const others = [...this.players.values()].filter((o) => o !== p);
    let best = this.map.spawns[0], bestD = -1;
    for (const s of this.map.spawns) {
      let d = 1e9;
      for (const o of others) d = Math.min(d, Math.hypot(o.st.x - s[0], o.st.z - s[2]));
      d += Math.random() * 3;
      if (d > bestD) { bestD = d; best = s; }
    }
    p.st.x = best[0]; p.st.y = best[1] + PLAYER.halfHeight + PLAYER.radius; p.st.z = best[2];
    p.st.vx = p.st.vy = p.st.vz = 0;
    p.st.yaw = best[3]; p.st.pitch = 0;
    p.col.setTranslation({ x: p.st.x, y: p.st.y, z: p.st.z });
    p.teleported = true; // tells the client to snap instead of smoothing
  }

  // ---------- simulation ----------
  step() {
    this.tick++;
    const tm = this.now();
    for (const p of this.players.values()) {
      const ctx = { cc: this.cc, col: p.col };
      let n = 0;
      // Process every queued input (each = one fixed step). Keeps latency minimal on LAN.
      while (p.queue.length && n < MAX_INPUTS_PER_TICK) {
        const inp = p.queue.shift();
        stepMove(p.st, inp, ctx);
        p.ackSeq = inp.seq;
        p.lastInput = inp;
        n++;
      }
      if (n === 0) {
        // Client went quiet (tab hidden / hiccup): keep gravity going so nobody hovers.
        if (++p.starve > STARVE_TICKS) { stepMove(p.st, { b: 0, yaw: p.st.yaw, pitch: p.st.pitch }, ctx); if (process.env.NHF_DEBUG) console.log('starve step', p.name, p.starve); }
      } else p.starve = 0;

      if (p.st.y < PLAYER.killY) this.respawn(p);

      p.history.push({ tm, x: p.st.x, y: p.st.y, z: p.st.z, flags: p.st.flags });
      while (p.history.length && p.history[0].tm < tm - HISTORY_MS) p.history.shift();
    }
    this.world.step();

    if (this.tick % Math.round(TICK_RATE / SNAPSHOT_RATE) === 0) this.sendSnapshot(tm);
  }

  sendSnapshot(tm) {
    const ps = [];
    for (const p of this.players.values()) {
      const s = p.st;
      ps.push([p.id, r4(s.x), r4(s.y), r4(s.z), r4(s.vx), r4(s.vy), r4(s.vz), r4(s.yaw), r4(s.pitch), s.flags, p.ackSeq, p.teleported ? 1 : 0]);
      p.teleported = false;
    }
    this.broadcast(S2C.SNAPSHOT, { k: this.tick, tm, p: ps });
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
export { DT };
