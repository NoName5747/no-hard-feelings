// Random match events: every ~minute the announcer ruins everything for a while.
// Movement/weapon changes go through shared MODS (setMods) so client prediction agrees.
import { TICK_RATE, PLAYER, DT } from '../shared/constants.js';
import { S2C, EV } from '../shared/protocol.js';
import { EVENTS, EVENT_IDS, setMods, lavaLevel, ROPE_LEN } from '../shared/mods.js';

const FIRST_AFTER = 45 * TICK_RATE;      // first event this long into a match
const GAP_MIN = 40 * TICK_RATE;          // quiet time between events (+ the event itself ~= a minute apart)
const GAP_MAX = 55 * TICK_RATE;
const WARN = 3 * TICK_RATE;              // the announcer warns you 3 s before it starts
const LAVA_EVERY = 30;                   // lava hurts twice a second
const LAVA_DAMAGE = 15;
const LAVA_POP = 10;                     // ...and pops you up (cartoon "hot hot hot")
const ROPE_PULL = 9;                     // how hard a stretched rope yanks (per metre of stretch)
const LAST_HIT_CREDIT = 5 * TICK_RATE;

export class MatchEvents {
  constructor(game) {
    this.g = game;
    this.reset();
  }

  reset() {
    this.cur = null;        // { id, start, end, ropes }
    this.warned = null;     // { id, start }
    this.last = null;
    this.nextAt = this.g.tick + FIRST_AFTER;
    const forced = process.env.NHF_EVENT_EVERY;   // testing: NHF_EVENT_EVERY=10 => an event every 10 s
    if (forced) this.nextAt = this.g.tick + (+forced) * TICK_RATE;
    setMods(null);
  }

  get ms() { return 1000 / TICK_RATE; }

  // For WELCOME / MAP: what's going on right now.
  state() {
    if (this.cur) return { e: this.cur.id, ph: 'on', at: this.cur.start * this.ms, dur: EVENTS[this.cur.id].dur, ropes: this.cur.ropes };
    if (this.warned) return { e: this.warned.id, ph: 'warn', at: this.warned.start * this.ms, dur: EVENTS[this.warned.id].dur };
    return { e: null, ph: 'off', at: 0, dur: 0 };
  }

  pick() {
    const choices = EVENT_IDS.filter((id) => id !== this.last);
    // friendship needs friends
    const alive = [...this.g.players.values()].length;
    const ok = choices.filter((id) => id !== 'friends' || alive >= 2);
    return ok[Math.floor(Math.random() * ok.length)];
  }

  // Testing / future lobby: start one right now (with the usual 3 s warning unless now=true).
  force(id, now = false) {
    if (!EVENTS[id]) return;
    if (this.cur) this.stop();
    this.forced = true;
    this.warned = { id, start: this.g.tick + (now ? 1 : WARN) };
    this.g.broadcast(S2C.MATCHEV, this.state());
  }

  start(id) {
    const tick = this.g.tick;
    this.cur = { id, start: tick, end: tick + EVENTS[id].dur * TICK_RATE, ropes: id === 'friends' ? this.makeRopes() : undefined };
    this.last = id;
    this.warned = null;
    setMods(id);
    this.g.broadcast(S2C.MATCHEV, this.state());
    console.log(`[event] ${EVENTS[id].name}`);
  }

  stop() {
    this.cur = null;
    this.forced = false;
    setMods(null);
    const gap = GAP_MIN + Math.floor(Math.random() * (GAP_MAX - GAP_MIN));
    const forced = process.env.NHF_EVENT_EVERY;
    this.nextAt = this.g.tick + (forced ? (+forced) * TICK_RATE : gap);
    this.g.broadcast(S2C.MATCHEV, { e: null, ph: 'off', at: this.g.now(), dur: 0 });
  }

  // SUDDEN FRIENDSHIP: tie everyone together in pairs (odd one out joins a pair: a three-legged race).
  makeRopes() {
    const ids = [...this.g.players.keys()];
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    const ropes = [];
    for (let i = 0; i + 1 < ids.length; i += 2) ropes.push([ids[i], ids[i + 1]]);
    if (ids.length % 2 === 1 && ids.length >= 3) ropes.push([ids[ids.length - 2], ids[ids.length - 1]]);
    return ropes;
  }

  step() {
    const g = this.g, tick = g.tick;
    if (!g.players.size || !(g.match?.eventsOn() || this.forced)) {
      // nobody here, warm-up, or the host switched events off
      if (this.warned && !this.cur) g.broadcast(S2C.MATCHEV, { e: null, ph: 'off', at: g.now(), dur: 0 });
      if (this.cur) this.stop();
      this.warned = null;
      this.nextAt = Math.max(this.nextAt, tick + FIRST_AFTER);
      return;
    }
    if (!this.cur && !this.warned && tick >= this.nextAt - WARN) {
      this.warned = { id: this.pick(), start: Math.max(tick + 1, this.nextAt) };
      g.broadcast(S2C.MATCHEV, this.state());
    }
    if (this.warned && tick >= this.warned.start) this.start(this.warned.id);
    if (!this.cur) return;
    if (tick >= this.cur.end) { this.stop(); return; }

    const id = this.cur.id;
    if (id === 'lava' && (tick - this.cur.start) % LAVA_EVERY === 0) this.lava();
    if (id === 'friends') this.ropes();
  }

  lavaY() {
    if (!this.cur || this.cur.id !== 'lava') return -Infinity;
    return lavaLevel(this.g.map, (this.g.tick - this.cur.start) / TICK_RATE, EVENTS.lava.dur);
  }

  lava() {
    const g = this.g;
    const y = this.lavaY();
    for (const p of g.players.values()) {
      if (p.dead) continue;
      const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
      if (feet > y) continue;
      // whoever shoved you in gets the credit
      const lh = p.lastHit && g.tick - p.lastHit.tick < LAST_HIT_CREDIT ? g.players.get(p.lastHit.id) : null;
      g.damage(p, lh || null, LAVA_DAMAGE, 'lava', { how: 'lava', point: { x: p.st.x, y, z: p.st.z }, knock: { x: 0, y: LAVA_POP, z: 0 } });
    }
  }

  // Ropes are springs that only pull when stretched past ROPE_LEN.
  ropes() {
    const g = this.g;
    for (const [ia, ib] of this.cur.ropes) {
      const a = g.players.get(ia), b = g.players.get(ib);
      if (!a || !b || a.dead || b.dead) continue;
      const dx = b.st.x - a.st.x, dy = b.st.y - a.st.y, dz = b.st.z - a.st.z;
      const d = Math.hypot(dx, dy, dz);
      if (d <= ROPE_LEN || d < 1e-3) continue;
      const nx = dx / d, ny = dy / d, nz = dz / d;
      const stretch = Math.min(d - ROPE_LEN, 6);
      // relative speed along the rope: damp it so they don't oscillate forever
      const rel = (b.st.vx - a.st.vx) * nx + (b.st.vy - a.st.vy) * ny + (b.st.vz - a.st.vz) * nz;
      const imp = (stretch * ROPE_PULL + Math.max(0, rel) * 4) * DT * 4;
      a.st.vx += nx * imp; a.st.vz += nz * imp;
      b.st.vx -= nx * imp; b.st.vz -= nz * imp;
      if (ny > 0.3) a.st.vy = Math.max(a.st.vy, a.st.vy + ny * imp);
      if (ny < -0.3) b.st.vy = Math.max(b.st.vy, b.st.vy - ny * imp);
      if (d > ROPE_LEN + 4) {
        // way too far (someone fell off a roof): reel them in harder, and say so once in a while
        if (!this.yankCd || g.tick > this.yankCd) { this.yankCd = g.tick + 90; g.event({ k: EV.ROPE, a: ia, b: ib }); }
      }
    }
  }
}
