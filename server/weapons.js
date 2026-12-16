// Server-side weapon resolution: lag-compensated hitscan + melee, and
// simulated projectiles (eggs). All damage goes through game.damage().
import { DT, PLAYER } from '../shared/constants.js';
import { EV, PF, r4 } from '../shared/protocol.js';
import { WEAPONS, pelletDirs, sniperDir } from '../shared/weapons-config.js';
import { aimDir, rayCapsule, distPointSegment, sub, norm, dot, len, v3 } from '../shared/hitmath.js';
import { eyeHeight } from '../shared/movement.js';
import { worldRayDist } from '../shared/sim.js';

const MAX_REWIND_MS = 400;  // generous for LAN, but victims shouldn't die around corners from 2 s ago
const P = (v) => [r4(v.x), r4(v.y), r4(v.z)];

// Capsule segment for a player body at centre c (crouching lowers the top).
export function bodySegment(c, flags) {
  const top = flags & PF.CROUCH ? PLAYER.halfHeight - 0.35 : PLAYER.halfHeight;
  return [v3(c.x, c.y - PLAYER.halfHeight, c.z), v3(c.x, c.y + top, c.z)];
}

export class WeaponSystem {
  constructor(game) {
    this.g = game;
    this.projectiles = [];
    this.nextProjId = 1;
  }

  reset() { this.projectiles = []; }

  // Where was player `p` at server time `tm`? (interpolated from history)
  rewind(p, tm) {
    const h = p.history;
    if (!h.length) return { x: p.st.x, y: p.st.y, z: p.st.z, yaw: p.st.yaw, flags: p.st.flags };
    if (tm >= h[h.length - 1].tm) return h[h.length - 1];
    if (tm <= h[0].tm) return h[0];
    let i = h.length - 1;
    while (i > 0 && h[i - 1].tm > tm) i--;
    const a = h[i - 1], b = h[i];
    const t = (tm - a.tm) / (b.tm - a.tm || 1);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, yaw: b.yaw, flags: b.flags };
  }

  viewTime(inp) {
    const now = this.g.now();
    return Math.max(now - MAX_REWIND_MS, Math.min(now, inp.vt));
  }

  eye(st) { return v3(st.x, st.y + eyeHeight(st), st.z); }

  // Called by game for every processed input that fired / swung.
  onAction(p, inp, res) {
    if (res.melee || res.fire === 'pan') this.melee(p, inp);
    else if (res.fire === 'chicken') this.chicken(p, inp);
    else if (res.fire === 'egg') this.launchEgg(p, inp);
    else if (res.fire === 'sniper') this.sniper(p, inp);
  }

  // Other living players, rewound to what the shooter saw.
  targets(p, inp) {
    if (this.g.missIds.has(p.id)) return [];   // jinxed by the host: you hit nothing, ever
    const vt = this.viewTime(inp);
    const out = [];
    for (const o of this.g.players.values()) {
      if (o === p) continue;
      const r = o.dead ? o.st : this.rewind(o, vt);   // corpses: use where they are now
      out.push({ p: o, pos: r, seg: bodySegment(r, r.flags), yaw: r.yaw });
    }
    return out;
  }

  chicken(p, inp) {
    const w = WEAPONS.chicken;
    if (process.env.NHF_DEBUG) console.log(`[debug] ${p.name} fired, rewinding ${Math.round(this.g.now() - this.viewTime(inp))} ms (asked ${Math.round(this.g.now() - inp.vt)} ms)`);
    const o = this.eye(p.st);
    const targets = this.targets(p, inp);
    const ends = [];
    const pelletHits = new Map(); // victim -> {n, point}
    for (const d of pelletDirs(inp.seq, inp.yaw, inp.pitch)) {
      let best = Math.min(w.range, worldRayDist(this.g.R, this.g.world, o, d, w.range));
      let victim = null;
      for (const t of targets) {
        const hitT = rayCapsule(o, d, t.seg[0], t.seg[1], PLAYER.radius + 0.05);
        if (hitT >= 0 && hitT < best) { best = hitT; victim = t; }
      }
      const end = v3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
      ends.push(P(end));
      if (victim) {
        const e = pelletHits.get(victim.p) || { n: 0, point: end, dir: v3() };
        e.n++; e.dir.x += d.x; e.dir.z += d.z; e.dir.y += d.y;
        pelletHits.set(victim.p, e);
      }
    }
    this.g.event({ k: EV.SHOT, id: p.id, w: 'chicken', o: P(o), e: ends });
    for (const [v, e] of pelletHits) {
      const dir = norm(e.dir);
      const kb = w.knockback * e.n;
      this.g.damage(v, p, w.damage * e.n, 'chicken', {
        point: e.point,
        knock: v3(dir.x * kb, w.lift * e.n, dir.z * kb),
      });
    }
  }

  // One bullet, very far, very rude. Scoped = pinpoint, hip fire wobbles.
  sniper(p, inp) {
    const w = WEAPONS.sniper;
    const scoped = (p.st.flags & PF.SCOPED) !== 0;
    const o = this.eye(p.st);
    const d = sniperDir(inp.seq, inp.yaw, inp.pitch, scoped);
    let best = Math.min(w.range, worldRayDist(this.g.R, this.g.world, o, d, w.range));
    let victim = null;
    for (const t of this.targets(p, inp)) {
      const hitT = rayCapsule(o, d, t.seg[0], t.seg[1], PLAYER.radius + 0.05);
      if (hitT >= 0 && hitT < best) { best = hitT; victim = t; }
    }
    const end = v3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
    this.g.event({ k: EV.SHOT, id: p.id, w: 'sniper', o: P(o), e: [P(end)] });
    if (!victim) return;
    const flat = norm(v3(d.x, 0, d.z));
    this.g.damage(victim.p, p, w.damage, 'sniper', {
      point: end,
      knock: v3(flat.x * w.knockback, w.lift, flat.z * w.knockback),
      extra: { dist: Math.round(best), scoped: scoped ? 1 : 0 },
    });
  }

  melee(p, inp) {
    const w = WEAPONS.pan;
    this.g.event({ k: EV.SWING, id: p.id });
    const o = this.eye(p.st);
    const f = aimDir(inp.yaw, inp.pitch);
    const cosCone = Math.cos((w.coneDeg * Math.PI) / 180);
    let best = null, bestD = Infinity;
    for (const t of this.targets(p, inp)) {
      // closest point on their body to our eye
      const c = v3(t.pos.x, Math.max(t.seg[0].y, Math.min(t.seg[1].y, o.y)), t.pos.z);
      const toT = sub(c, o);
      const dist = len(toT) - PLAYER.radius;
      if (dist > w.range) continue;
      const dirT = norm(toT);
      if (dist > 0.3 && dot(dirT, f) < cosCone) continue;
      if (worldRayDist(this.g.R, this.g.world, o, dirT, Math.max(0.01, dist)) < dist) continue; // wall in the way
      if (dist < bestD) { bestD = dist; best = { t, dirT, c }; }
    }
    if (!best) return;
    const { t, dirT } = best;
    // From behind? Victim facing the same way we're hitting them.
    const vf = v3(-Math.sin(t.yaw), 0, -Math.cos(t.yaw));
    const flat = norm(v3(dirT.x, 0, dirT.z));
    const back = dot(vf, flat) > 0.5;
    this.g.damage(t.p, p, back ? 9999 : w.damage, 'pan', {
      point: v3(best.c.x - dirT.x * PLAYER.radius, best.c.y, best.c.z - dirT.z * PLAYER.radius),
      knock: v3(flat.x * w.knockback, w.lift, flat.z * w.knockback),
      back,
    });
  }

  launchEgg(p, inp) {
    const w = WEAPONS.egg;
    const f = aimDir(inp.yaw, inp.pitch);
    const o = this.eye(p.st);
    // start a bit in front of the face, but never inside a wall
    const startD = Math.min(0.7, worldRayDist(this.g.R, this.g.world, o, f, 0.7) - 0.25);
    const s = Math.max(0, startD);
    this.projectiles.push({
      id: this.nextProjId++, w: 'egg', owner: p.id, age: 0,
      x: o.x + f.x * s, y: o.y + f.y * s - 0.1, z: o.z + f.z * s,
      vx: f.x * w.speed + p.st.vx * 0.3, vy: f.y * w.speed + 2, vz: f.z * w.speed + p.st.vz * 0.3,
    });
    this.g.event({ k: EV.SHOT, id: p.id, w: 'egg', o: P(o) });
  }

  stepProjectiles() {
    const keep = [];
    for (const pr of this.projectiles) {
      const w = WEAPONS[pr.w];
      pr.age += DT;
      pr.vy -= w.gravity * DT;
      const step = v3(pr.vx * DT, pr.vy * DT, pr.vz * DT);
      const stepLen = len(step);
      const dir = norm(step);
      const from = v3(pr.x, pr.y, pr.z);
      let hitD = worldRayDist(this.g.R, this.g.world, from, dir, stepLen + w.radius);
      let boom = null;
      if (hitD <= stepLen + w.radius) {
        const d = Math.max(0, hitD - w.radius);
        boom = v3(pr.x + dir.x * d, pr.y + dir.y * d, pr.z + dir.z * d);
      }
      pr.x += step.x; pr.y += step.y; pr.z += step.z;
      if (!boom) {
        // direct hit on a player (owner is immune for the first moment)
        for (const o of this.g.players.values()) {
          if (o.dead || (o.id === pr.owner && pr.age < 0.25)) continue; // eggs fly through corpses
          if (o.id !== pr.owner && this.g.missIds.has(pr.owner)) continue;
          const [a, b] = bodySegment(o.st, o.st.flags);
          if (distPointSegment(v3(pr.x, pr.y, pr.z), a, b) < PLAYER.radius + w.radius) { boom = v3(pr.x, pr.y, pr.z); break; }
        }
      }
      if (!boom && (pr.age > w.life || pr.y < this.g.killY)) boom = pr.y < this.g.killY ? null : v3(pr.x, pr.y, pr.z);
      if (boom) this.explode(pr, boom);
      else if (pr.age <= w.life && pr.y >= this.g.killY) keep.push(pr);
    }
    this.projectiles = keep;
  }

  explode(pr, c) {
    const w = WEAPONS[pr.w];
    this.g.event({ k: EV.BOOM, id: pr.owner, p: P(c), r: w.splash });
    const owner = this.g.players.get(pr.owner) || null;
    for (const o of this.g.players.values()) {
      const [a, b] = bodySegment(o.st, o.st.flags);
      const d = Math.max(0, distPointSegment(c, a, b) - PLAYER.radius);
      if (d > w.splash) continue;
      const mid = v3(o.st.x, o.st.y, o.st.z);
      const toMid = sub(mid, c);
      const dl = len(toMid);
      // walls block splash (unless you're basically touching the egg)
      if (dl > 0.6 && worldRayDist(this.g.R, this.g.world, c, norm(toMid), dl) < dl - 0.3) continue;
      const f = 1 - d / w.splash;
      const self = o.id === pr.owner;
      const dmg = Math.max(5, Math.round(w.damage * Math.pow(f, 0.7) * (self ? w.selfDamageMul : 1)));
      const kd = dl > 0.01 ? norm(v3(toMid.x, 0, toMid.z)) : v3();
      this.g.damage(o, owner, dmg, 'egg', {
        point: c,
        knock: v3(kd.x * w.knockback * f, w.lift * (0.4 + 0.6 * f), kd.z * w.knockback * f),
      });
    }
  }

  snapshot() {
    return this.projectiles.map((pr) => [pr.id, WEAPONS[pr.w].idx, r4(pr.x), r4(pr.y), r4(pr.z), r4(pr.vx), r4(pr.vy), r4(pr.vz), pr.owner]);
  }
}
