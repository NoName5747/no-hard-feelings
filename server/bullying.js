// Friendly griefing: hats, KICK ME signs, buckets, carrying + dunking bodies,
// marker mustaches, the Rename Ray, Nemesis/Revenge, the Underdog and taunts.
// All of it is server-authoritative; clients just draw what LOOKS/EVENTS say.
import { TICK_RATE, PLAYER } from '../shared/constants.js';
import { S2C, EV, PF, LF, BTN, r4, sanitizeName } from '../shared/protocol.js';
import { WEAPONS } from '../shared/weapons-config.js';
import { worldRayDist } from '../shared/sim.js';

export const HAT_TYPES = 10;     // client draws them (render.js makeHat)
export const MARK_TYPES = 6;     // marker doodles (render.js makeMark)
const MAX_HATS = 40;
const SIGN_COOLDOWN = 6 * TICK_RATE;
const DRAW_COOLDOWN = 40;
const EMOTE_COOLDOWN = 90;
const CARRY_MIN_EXTRA = 4 * TICK_RATE;   // picking a body up gives you at least 4 s to find a bin
const CARRY_MAX_DEAD = 8 * TICK_RATE;    // ...but nobody stays dead longer than 8 s
const DUNK_RESPAWN = 100;                // after a dunk you get to marinate for ~1.7 s
const THROW_TICKS = 2 * TICK_RATE;       // a thrown body counts as a dunk if it lands in a bin within 2 s
const NEMESIS_KILLS = 3;
const UNDERDOG_KNOCK = 1.35;
const ALIASES = ['Smelly', 'Baby Legs', 'Mr. Moist', 'Noodle Arms', 'Free Kill', 'Bot (real)', 'Dumb Dumb',
  'Soggy Waffle', 'Wet Bread', 'Has No Aim', 'Lil Crouton', 'Sir Trips-a-lot', 'Damp Sock', 'Pls Be Nice'];

export class Bullying {
  constructor(game) {
    this.g = game;
    this.dirty = true;
    this.underdogId = 0;
  }

  get tick() { return this.g.tick; }

  initPlayer(p) {
    p.hats = [randomHat()];
    p.marks = [];
    p.alias = '';
    p.sign = 0;           // id of whoever slapped a KICK ME sign on you
    p.blind = null;       // { kind: 'bucket'|'plunger', left: presses, until: tick }
    p.carrying = 0;       // corpse id you're holding
    p.carriedBy = 0;
    p.thrown = null;      // { by, until } while your body is flying
    p.dunked = false;
    p.nemesis = 0;        // the player who keeps killing you
    p.killedBy = new Map();
    p.signCd = 0; p.drawCd = 0; p.emoteCd = 0;
    p.renameText = '';
    Object.assign(p.stats, { dunks: 0, dunked: 0, kicks: 0, signs: 0, draws: 0, drawnOn: 0, renames: 0, buckets: 0, maxHats: 1, revenges: 0, bullied: 0 });
    this.dirty = true;
  }

  // Host switched maps: new match, new hats, clean faces, grudges forgiven.
  resetMatch() {
    for (const p of this.g.players.values()) {
      p.hats = [randomHat()];
      p.marks = [];
      p.nemesis = 0;
      p.killedBy.clear();
      p.carrying = p.carriedBy = 0;
    }
    this.underdogId = 0;
    this.dirty = true;
  }

  onRespawn(p) {
    p.alias = '';
    p.sign = 0;
    p.blind = null;
    p.dunked = false;
    p.thrown = null;
    p.carriedBy = 0;
    this.dirty = true;
  }

  onLeave(p) {
    for (const o of this.g.players.values()) {
      if (o.nemesis === p.id) o.nemesis = 0;
      o.killedBy.delete(p.id);
      if (o.carrying === p.id) o.carrying = 0;
      if (o.sign === p.id) o.sign = 0;
    }
    if (this.underdogId === p.id) this.underdogId = 0;
    this.dirty = true;
  }

  humiliations(p) {
    const s = p.stats;
    return s.dunks + s.kicks + s.draws + s.renames + s.buckets;
  }

  knockMul(attacker) { return attacker && attacker.id === this.underdogId ? UNDERDOG_KNOCK : 1; }

  // ---------- hits & kills ----------
  // Somebody hurt v. A KICK ME sign pays out to the first person (other than the slapper) who does it.
  onHit(v, attacker, dmg) {
    if (!v.sign || !attacker || attacker === v || attacker.id === v.sign || dmg <= 0) return;
    this.g.match.addPoints(attacker, 1, 'kick');
    attacker.stats.kicks++;
    v.stats.bullied++;
    v.sign = 0;
    this.g.event({ k: EV.KICKED, a: attacker.id, v: v.id });
    this.g.scoresDirty = true;
    this.dirty = true;
  }

  onKill(v, attacker) {
    v.deathTick = this.tick;
    if (v.carrying) this.drop(v, false);
    v.blind = null;
    v.sign = 0;
    if (attacker && attacker !== v) {
      // hat theft: you take their whole tower
      if (v.hats.length) {
        const n = v.hats.length;
        attacker.hats.push(...v.hats);
        if (attacker.hats.length > MAX_HATS) attacker.hats.splice(0, attacker.hats.length - MAX_HATS);
        v.hats = [];
        attacker.stats.maxHats = Math.max(attacker.stats.maxHats, attacker.hats.length);
        this.g.event({ k: EV.HATS, a: attacker.id, v: v.id, n });
      }
      // revenge: killing your nemesis counts double
      if (attacker.nemesis === v.id) {
        this.g.match.addPoints(attacker, 1, 'revenge');
        attacker.stats.revenges++;
        attacker.nemesis = 0;
        this.g.event({ k: EV.REVENGE, a: attacker.id, v: v.id });
      }
      attacker.killedBy.delete(v.id);   // you got one back: their streak on you resets
      const n = (v.killedBy.get(attacker.id) || 0) + 1;
      v.killedBy.set(attacker.id, n);
      if (n >= NEMESIS_KILLS && v.nemesis !== attacker.id) {
        v.nemesis = attacker.id;
        this.g.event({ k: EV.NEMESIS, a: attacker.id, v: v.id });
      }
    }
    this.dirty = true;
  }

  // ---------- buckets, plungers, rename ray ----------
  blind(v, attacker, kind) {
    if (v.dead) return;
    if (v.blind && (v.blind.kind === 'bucket' || kind === 'plunger')) return;   // a bucket beats a plunger
    const w = kind === 'bucket' ? WEAPONS.bucket : WEAPONS.plunger;
    const time = kind === 'bucket' ? w.blindTime : w.faceTime;
    const presses = kind === 'bucket' ? w.blindPresses : w.facePresses;
    v.blind = { kind, left: presses, until: this.tick + Math.round(time * TICK_RATE) };
    if (attacker && attacker !== v && kind === 'bucket') { attacker.stats.buckets++; v.stats.bullied++; this.g.scoresDirty = true; }
    this.g.event({ k: EV.BLIND, a: attacker ? attacker.id : 0, v: v.id, b: kind });
    this.dirty = true;
  }

  rename(v, attacker) {
    if (v.dead || !attacker) return;
    v.alias = attacker.renameText || ALIASES[Math.floor(Math.random() * ALIASES.length)];
    attacker.stats.renames++;
    v.stats.bullied++;
    this.g.event({ k: EV.RENAMED, a: attacker.id, v: v.id, n: v.alias });
    this.g.scoresDirty = true;
    this.dirty = true;
  }

  setRenameText(p, text) {
    p.renameText = sanitizeName(text, 16);
  }

  // ---------- E: interact ----------
  // Things E does before crates/pedestals: mash a bucket off, or throw/dunk the body you're holding.
  interactFirst(p) {
    if (p.dead) return false;
    if (p.blind) {
      if (--p.blind.left <= 0) this.unblind(p);
      return true;
    }
    if (p.carrying) {
      const v = this.g.players.get(p.carrying);
      if (!v || !v.dead) { this.drop(p, false); return true; }
      const i = this.binNear(p);
      if (i >= 0) this.dunk(v, p, i);
      else this.drop(p, true);
      return true;
    }
    return false;
  }

  // Things E does after crates, before pedestals: pick up a body, or slap a sign on someone's back.
  interactSecond(p) {
    if (p.dead) return false;
    const st = p.st;
    let best = null, bestD = 2.0;
    for (const v of this.g.players.values()) {
      if (v === p || !v.dead || v.carriedBy || v.dunked || v.respawnTick - this.tick < 20) continue;
      const d = Math.hypot(v.st.x - st.x, (v.st.y - st.y) * 0.6, v.st.z - st.z);
      if (d < bestD) { bestD = d; best = v; }
    }
    if (best) { this.carry(p, best); return true; }
    if (this.tick < p.signCd) return false;
    for (const v of this.g.players.values()) {
      if (v === p || v.dead || v.sign) continue;
      const dx = st.x - v.st.x, dz = st.z - v.st.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.8 || Math.abs(st.y - v.st.y) > 1.2 || d < 0.01) continue;
      // behind them = we're on the opposite side of where they're looking
      const fx = -Math.sin(v.st.yaw), fz = -Math.cos(v.st.yaw);
      if ((fx * dx + fz * dz) / d > -0.2) continue;
      v.sign = p.id;
      p.signCd = this.tick + SIGN_COOLDOWN;
      p.stats.signs++;
      this.g.event({ k: EV.SIGN, a: p.id, v: v.id });
      this.dirty = true;
      return true;
    }
    return false;
  }

  unblind(p) {
    const kind = p.blind?.kind;
    p.blind = null;
    this.g.event({ k: EV.UNBLIND, v: p.id, b: kind });
    this.dirty = true;
  }

  // ---------- carrying & dunking ----------
  carry(p, v) {
    p.carrying = v.id;
    v.carriedBy = p.id;
    v.thrown = null;
    v.st.flags |= PF.CARRIED;
    const cap = (v.deathTick ?? this.tick) + CARRY_MAX_DEAD;
    v.respawnTick = Math.min(cap, Math.max(v.respawnTick, this.tick + CARRY_MIN_EXTRA));
    this.g.event({ k: EV.CARRY, a: p.id, v: v.id, r: r4((v.respawnTick - this.tick) / TICK_RATE) });
  }

  drop(p, thrown) {
    const v = this.g.players.get(p.carrying);
    p.carrying = 0;
    if (!v) return;
    v.carriedBy = 0;
    v.st.flags &= ~PF.CARRIED;
    if (thrown && v.dead) {
      // start the throw from above the carrier (always a valid spot), not from inside a wall
      const fx = -Math.sin(p.st.yaw), fz = -Math.cos(p.st.yaw);
      v.st.x = p.st.x; v.st.z = p.st.z; v.st.y = p.st.y + 0.6;
      v.st.vx = fx * 11 + p.st.vx * 0.5; v.st.vz = fz * 11 + p.st.vz * 0.5; v.st.vy = 6;
      v.st.flags &= ~PF.GROUNDED;
      v.col.setTranslation({ x: v.st.x, y: v.st.y, z: v.st.z });
      v.thrown = { by: p.id, until: this.tick + THROW_TICKS };
    }
    this.g.event({ k: EV.DROP, a: p.id, v: v.id, thrown: thrown ? 1 : 0 });
  }

  // Close enough to a bin to stuff the body in?
  binNear(p) {
    const bins = this.g.map.bins;
    const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
    let best = -1, bestD = Infinity;
    bins.forEach((b, i) => {
      const d = Math.hypot(p.st.x - b.p[0], p.st.z - b.p[2]) - Math.max(b.hw, b.hd);
      if (d > 1.7 || feet < b.p[1] - 1 || feet > b.top + 1.5) return;
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  dunk(v, by, i) {
    const b = this.g.map.bins[i];
    if (v.carriedBy) {
      const c = this.g.players.get(v.carriedBy);
      if (c) c.carrying = 0;
      v.carriedBy = 0;
    }
    v.dunked = true;
    v.thrown = null;
    v.st.flags &= ~PF.CARRIED;
    v.st.x = b.p[0]; v.st.z = b.p[2]; v.st.y = b.p[1] + 0.2 + PLAYER.halfHeight + PLAYER.radius;
    v.st.vx = v.st.vz = 0; v.st.vy = -2;
    v.col.setTranslation({ x: v.st.x, y: v.st.y, z: v.st.z });
    v.respawnTick = this.tick + DUNK_RESPAWN;
    this.g.match.addPoints(by, 1, 'dunk');
    by.stats.dunks++;
    v.stats.dunked++;
    v.stats.bullied++;
    this.g.event({ k: EV.DUNK, a: by.id, v: v.id, i, r: r4(DUNK_RESPAWN / TICK_RATE) });
    this.g.scoresDirty = true;
  }

  // ---------- R: marker ----------
  draw(p) {
    if (p.dead || this.tick < p.drawCd) return;
    let best = null, bestD = 2.2;
    for (const v of this.g.players.values()) {
      if (v === p || !v.dead) continue;
      const d = Math.hypot(v.st.x - p.st.x, (v.st.y - p.st.y) * 0.6, v.st.z - p.st.z);
      if (d < bestD) { bestD = d; best = v; }
    }
    if (!best) return;
    p.drawCd = this.tick + DRAW_COOLDOWN;
    const free = [];
    for (let m = 0; m < MARK_TYPES; m++) if (!best.marks.includes(m)) free.push(m);
    const m = free.length ? free[Math.floor(Math.random() * free.length)] : Math.floor(Math.random() * MARK_TYPES);
    if (!best.marks.includes(m)) best.marks.push(m);
    p.stats.draws++;
    best.stats.drawnOn++;
    best.stats.bullied++;
    this.g.event({ k: EV.DRAW, a: p.id, v: best.id, m });
    this.g.scoresDirty = true;
    this.dirty = true;
  }

  // ---------- 1-4: taunts ----------
  emote(p, e) {
    if (p.dead || this.tick < p.emoteCd) return;
    p.emoteCd = this.tick + EMOTE_COOLDOWN;
    this.g.event({ k: EV.EMOTE, id: p.id, e });
  }

  // Button edges for one processed input (called before the weapon sim updates st.lb).
  onButtons(p, pressed) {
    if (pressed & BTN.DRAW) this.draw(p);
    if (pressed & BTN.EMOTE1) this.emote(p, 1);
    else if (pressed & BTN.EMOTE2) this.emote(p, 2);
    else if (pressed & BTN.EMOTE3) this.emote(p, 3);
    else if (pressed & BTN.EMOTE4) this.emote(p, 4);
  }

  // ---------- per tick ----------
  step() {
    const g = this.g;
    for (const p of g.players.values()) {
      // carried bodies ride in front of the carrier's chest
      if (p.carrying) {
        const v = g.players.get(p.carrying);
        if (!v || !v.dead || p.dead) { this.drop(p, false); continue; }
        const fx = -Math.sin(p.st.yaw), fz = -Math.cos(p.st.yaw);
        const o = { x: p.st.x, y: p.st.y + 0.7, z: p.st.z };
        const reach = Math.max(0, Math.min(0.8, worldRayDist(g.R, g.world, o, { x: fx, y: 0, z: fz }, 0.8) - 0.45));
        v.st.x = o.x + fx * reach; v.st.y = o.y; v.st.z = o.z + fz * reach;
        v.st.vx = p.st.vx; v.st.vy = p.st.vy; v.st.vz = p.st.vz;
        v.st.flags |= PF.CARRIED;
        v.col.setTranslation({ x: v.st.x, y: v.st.y, z: v.st.z });
      }
      // thrown bodies that land in a bin
      if (p.thrown && p.dead) {
        if (this.tick > p.thrown.until) p.thrown = null;
        else {
          const by = g.players.get(p.thrown.by);
          const i = by ? this.binContaining(p.st) : -1;
          if (i >= 0) this.dunk(p, by, i);
        }
      }
      // buckets fall off on their own eventually
      if (p.blind && this.tick >= p.blind.until) this.unblind(p);
    }
    if (g.scoresDirty) this.updateUnderdog();
    if (this.dirty) {
      this.dirty = false;
      g.broadcast(S2C.LOOKS, { l: this.looks() });
    }
  }

  binContaining(st) {
    const bins = this.g.map.bins;
    for (let i = 0; i < bins.length; i++) {
      const b = bins[i];
      if (Math.abs(st.x - b.p[0]) < b.hw + 0.2 && Math.abs(st.z - b.p[2]) < b.hd + 0.2 &&
          st.y - PLAYER.halfHeight - PLAYER.radius < b.top + 0.3 && st.y > b.p[1]) return i;
    }
    return -1;
  }

  // Last place, alone at the bottom, while someone else is actually ahead.
  updateUnderdog() {
    const ps = [...this.g.players.values()];
    let id = 0;
    if (ps.length >= 2) {
      const min = Math.min(...ps.map((p) => p.points));
      const max = Math.max(...ps.map((p) => p.points));
      const low = ps.filter((p) => p.points === min);
      if (low.length === 1 && max > min) id = low[0].id;
    }
    if (id !== this.underdogId) {
      this.underdogId = id;
      if (id) this.g.event({ k: EV.UNDERDOG, id });
      this.dirty = true;
    }
  }

  looks() {
    return [...this.g.players.values()].map((p) => [
      p.id, p.hats, p.marks, p.alias,
      (p.sign ? LF.SIGN : 0) | (p.blind?.kind === 'bucket' ? LF.BUCKET : 0) | (p.blind?.kind === 'plunger' ? LF.PLUNGER : 0) | (p.id === this.underdogId ? LF.UNDERDOG : 0),
      p.nemesis,
    ]);
  }
}

function randomHat() { return Math.floor(Math.random() * HAT_TYPES); }
