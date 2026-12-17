// Server-side weapon resolution: lag-compensated hitscan + melee, and
// simulated projectiles (eggs). All damage goes through game.damage().
import { DT, PLAYER, GROUP_PLAYER, GROUP_WORLD, groups } from '../shared/constants.js';
import { EV, PF, r4 } from '../shared/protocol.js';
import { WEAPONS, pelletDirs, sniperDir, ballDir } from '../shared/weapons-config.js';
import { aimDir, rayCapsule, distPointSegment, sub, norm, dot, len, v3 } from '../shared/hitmath.js';
import { eyeHeight } from '../shared/movement.js';
import { worldRayDist } from '../shared/sim.js';
import { MODS } from '../shared/mods.js';

const WORLD_RAY = groups(GROUP_PLAYER, GROUP_WORLD);   // rays that only see map geometry
const MAX_REWIND_MS = 400;  // generous for LAN, but victims shouldn't die around corners from 2 s ago
const P = (v) => [r4(v.x), r4(v.y), r4(v.z)];

// Capsule segment for a player body at centre c (crouching lowers the top).
// GIANT MODE scales everything up from the feet, so hitboxes match the huge avatars.
// scale: per-player size on top of that (the Juggernaut is huge).
export function bodySegment(c, flags, scale = 1) {
  const top = flags & PF.CROUCH ? PLAYER.halfHeight - 0.35 : PLAYER.halfHeight;
  const g = MODS.giant * scale;
  if (g === 1) return [v3(c.x, c.y - PLAYER.halfHeight, c.z), v3(c.x, c.y + top, c.z)];
  const feet = c.y - PLAYER.halfHeight - PLAYER.radius;
  return [v3(c.x, feet + PLAYER.radius * g, c.z), v3(c.x, feet + (PLAYER.radius + PLAYER.halfHeight + top) * g, c.z)];
}
// Body radius for hit tests (giants are wider too).
export const HR = (scale = 1) => PLAYER.radius * MODS.giant * scale;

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
    else if (res.fire === 'sticky') this.sticky(p, inp);
    else if (res.fire === 'blower' || res.fire === 'magnet' || res.fire === 'yeet') this.cone(p, inp, WEAPONS[res.fire]);
    else if (res.fire === 'plunger' || res.fire === 'banana' || res.fire === 'ball' || res.fire === 'bucket') this.launch(p, inp, res.fire);
    else if (res.fire === 'rename') this.renameRay(p, inp);
  }

  // Sticky Note Pistol: weak single shot; the victim's screen gets a note slapped on it.
  sticky(p, inp) {
    const w = WEAPONS.sticky;
    const o = this.eye(p.st);
    const d = aimDir(inp.yaw, inp.pitch);
    let best = Math.min(w.range, worldRayDist(this.g.R, this.g.world, o, d, w.range));
    let victim = null;
    for (const t of this.targets(p, inp)) {
      const hitT = rayCapsule(o, d, t.seg[0], t.seg[1], HR(t.s) + 0.05);
      if (hitT >= 0 && hitT < best) { best = hitT; victim = t; }
    }
    const end = v3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
    this.g.event({ k: EV.SHOT, id: p.id, w: 'sticky', o: P(o), e: [P(end)] });
    if (!victim) this.g.hazards.hitAt(end, 0.15, p);
    if (victim) this.g.damage(victim.p, p, w.damage, 'sticky', { point: end, note: Math.floor(Math.random() * 1000) });
  }

  // Rename Ray: harmless, but their name tag says whatever you typed (N) until they die.
  renameRay(p, inp) {
    const w = WEAPONS.rename;
    const o = this.eye(p.st);
    const d = aimDir(inp.yaw, inp.pitch);
    let best = Math.min(w.range, worldRayDist(this.g.R, this.g.world, o, d, w.range));
    let victim = null;
    for (const t of this.targets(p, inp)) {
      if (t.p.dead) continue;
      const hitT = rayCapsule(o, d, t.seg[0], t.seg[1], HR(t.s) + 0.1);
      if (hitT >= 0 && hitT < best) { best = hitT; victim = t; }
    }
    const end = v3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
    this.g.event({ k: EV.SHOT, id: p.id, w: 'rename', o: P(o), e: [P(end)] });
    if (victim) this.g.bully.rename(victim.p, p);
  }

  // Cone weapons: leaf blower (push), magnet (pull), yeet cannon (one huge push).
  cone(p, inp, w) {
    const o = this.eye(p.st);
    const f = aimDir(inp.yaw, inp.pitch);
    const cosCone = Math.cos((w.coneDeg * Math.PI) / 180);
    this.g.event({ k: EV.SHOT, id: p.id, w: w.id, o: P(o) });
    for (const t of this.targets(p, inp)) {
      const c = v3(t.pos.x, Math.max(t.seg[0].y, Math.min(t.seg[1].y, o.y)), t.pos.z);
      const toT = sub(c, o);
      const dist = len(toT);
      if (dist > w.range + HR(t.s)) continue;
      const dirT = norm(toT);
      if (dist > 0.6 && dot(dirT, f) < cosCone) continue;
      if (worldRayDist(this.g.R, this.g.world, o, dirT, Math.max(0.01, dist)) < dist - 0.3) continue;
      const flat = norm(v3(dirT.x, 0, dirT.z));
      if (w.id === 'yeet') {
        const k = w.knockback * (1 - 0.4 * dist / w.range);
        this.g.damage(t.p, p, w.damage, 'yeet', { point: c, knock: v3(flat.x * k, w.lift, flat.z * k) });
      } else {
        // gentle, continuous: stronger up close. Magnet's push is negative = pull
        const fall = 1 - 0.5 * dist / w.range;
        let k = w.push * fall;
        if (k < 0 && dist < 1.6) k *= 0.2;   // don't fling them through you
        this.g.shove(t.p, p, w.id, v3(flat.x * k, w.lift, flat.z * k));
      }
    }
  }

  // Projectile launchers: plunger, banana grenade, bouncy balls.
  launch(p, inp, id) {
    const w = WEAPONS[id];
    const f = id === 'ball' ? ballDir(inp.seq, inp.yaw, inp.pitch) : aimDir(inp.yaw, inp.pitch);
    const o = this.eye(p.st);
    const s = Math.max(0, Math.min(0.6, worldRayDist(this.g.R, this.g.world, o, f, 0.6) - 0.25));
    if (id === 'ball') {
      // cap per player so a minigun can't flood the snapshot
      const mine = this.projectiles.filter((q) => q.owner === p.id && q.w === 'ball');
      if (mine.length >= 24) this.projectiles.splice(this.projectiles.indexOf(mine[0]), 1);
    }
    const up = id === 'banana' ? 4 : id === 'bucket' ? 3 : id === 'plunger' ? 1 : 0.5;
    this.projectiles.push({
      id: this.nextProjId++, w: id, owner: p.id, age: 0, bounces: 0,
      x: o.x + f.x * s, y: o.y + f.y * s - 0.1, z: o.z + f.z * s,
      vx: f.x * w.speed + p.st.vx * 0.3, vy: f.y * w.speed + up, vz: f.z * w.speed + p.st.vz * 0.3,
    });
    this.g.event({ k: EV.SHOT, id: p.id, w: id, o: P(o) });
  }

  // A projectile touched the world (n = surface normal) or a player (victim).
  impact(pr, c, n, victim) {
    const w = WEAPONS[pr.w];
    const owner = this.g.players.get(pr.owner) || null;
    if (!victim && pr.w !== 'egg') this.g.hazards.hitAt(c, w.radius + 0.15, owner);
    if (pr.w === 'egg') { this.explode(pr, c); return true; }
    if (pr.w === 'paper') {
      if (victim) {
        const d = norm(v3(pr.vx, 0, pr.vz));
        this.g.damage(victim, null, w.damage, 'printer', { point: c, knock: v3(d.x * 3, 1.5, d.z * 3) });
      }
      return true;
    }
    if (pr.w === 'plunger') {
      if (victim) {
        // yank them to you
        const tgt = owner ? owner.st : victim.st;
        const d = norm(v3(tgt.x - victim.st.x, 0, tgt.z - victim.st.z));
        this.g.damage(victim, owner, w.damage, 'plunger', { point: c, knock: v3(d.x * w.pull, 5, d.z * w.pull) });
        this.g.event({ k: EV.PLUNGE, id: pr.owner, p: P(c), v: victim.id });
        // ...and it sticks to their face if it hit them up top
        if (c.y > victim.st.y + 0.2) this.g.bully.blind(victim, owner, 'plunger');
      } else {
        // reel yourself to the wall
        if (owner && !owner.dead) {
          const o = this.eye(owner.st);
          const toC = sub(c, o), dl = len(toC), d = norm(toC);
          const sp = Math.min(w.reel, 6 + dl * 1.1);
          owner.st.vx = d.x * sp; owner.st.vz = d.z * sp; owner.st.vy = Math.max(d.y * sp + 4, 4);
          owner.st.flags &= ~PF.GROUNDED;
        }
        this.g.event({ k: EV.PLUNGE, id: pr.owner, p: P(c) });
      }
      return true;
    }
    if (pr.w === 'banana') {
      if (victim) this.g.damage(victim, owner, w.damage, 'banana', { point: c, knock: v3(pr.vx * 0.15, 2, pr.vz * 0.15) });
      // drop the peel on whatever floor is below
      const from = v3(c.x - (n ? 0 : 0), c.y + 0.3, c.z);
      const down = worldRayDist(this.g.R, this.g.world, from, v3(0, -1, 0), 30);
      if (down < 30) this.g.addPeel(from.x, from.y - down, from.z, pr.owner);
      return true;
    }
    if (pr.w === 'bucket') {
      if (victim) {
        const d = norm(v3(pr.vx, 0, pr.vz));
        this.g.damage(victim, owner, w.damage, 'bucket', { point: c, knock: v3(d.x * 2, 1, d.z * 2) });
        this.g.bully.blind(victim, owner, 'bucket');
      } else this.g.event({ k: EV.BOOM, id: pr.owner, p: P(c), r: 0, w: 'bucket' });   // clang on the floor
      return true;
    }
    if (pr.w === 'ball') {
      if (victim) {
        const d = norm(v3(pr.vx, 0, pr.vz));
        this.g.damage(victim, owner, w.damage, 'ball', { point: c, knock: v3(d.x * w.knockback, w.lift, d.z * w.knockback) });
        return true;
      }
      if (++pr.bounces > w.bounces || !n) return true;
      // bounce: reflect off the surface, lose some energy
      const vn = pr.vx * n.x + pr.vy * n.y + pr.vz * n.z;
      pr.vx = (pr.vx - 2 * vn * n.x) * 0.75; pr.vy = (pr.vy - 2 * vn * n.y) * 0.75; pr.vz = (pr.vz - 2 * vn * n.z) * 0.75;
      pr.x = c.x + n.x * (w.radius + 0.02); pr.y = c.y + n.y * (w.radius + 0.02); pr.z = c.z + n.z * (w.radius + 0.02);
      return false;   // keeps flying
    }
    return true;
  }

  // Other living players, rewound to what the shooter saw.
  targets(p, inp) {
    const vt = this.viewTime(inp);
    const out = [];
    for (const o of this.g.players.values()) {
      if (o === p) continue;
      const r = o.dead ? o.st : this.rewind(o, vt);   // corpses: use where they are now
      const sc = o.scale || 1;
      out.push({ p: o, pos: r, seg: bodySegment(r, r.flags, sc), yaw: r.yaw, s: sc });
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
        const hitT = rayCapsule(o, d, t.seg[0], t.seg[1], HR(t.s) + 0.05);
        if (hitT >= 0 && hitT < best) { best = hitT; victim = t; }
      }
      const end = v3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
      ends.push(P(end));
      if (!victim && best < w.range) this.g.hazards.hitAt(end, 0.15, p);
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
      const hitT = rayCapsule(o, d, t.seg[0], t.seg[1], HR(t.s) + 0.05);
      if (hitT >= 0 && hitT < best) { best = hitT; victim = t; }
    }
    const end = v3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best);
    this.g.event({ k: EV.SHOT, id: p.id, w: 'sniper', o: P(o), e: [P(end)] });
    if (!victim) { this.g.hazards.hitAt(end, 0.15, p); return; }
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
      const dist = len(toT) - HR(t.s);
      if (dist > w.range) continue;
      const dirT = norm(toT);
      if (dist > 0.3 && dot(dirT, f) < cosCone) continue;
      if (worldRayDist(this.g.R, this.g.world, o, dirT, Math.max(0.01, dist)) < dist) continue; // wall in the way
      if (dist < bestD) { bestD = dist; best = { t, dirT, c }; }
    }
    if (!best) {
      const reach = Math.min(w.range + 0.3, worldRayDist(this.g.R, this.g.world, o, f, w.range + 0.3));
      this.g.hazards.hitAt(v3(o.x + f.x * reach, o.y + f.y * reach, o.z + f.z * reach), 0.3, p);
      return;
    }
    const { t, dirT } = best;
    // From behind? Victim facing the same way we're hitting them.
    const vf = v3(-Math.sin(t.yaw), 0, -Math.cos(t.yaw));
    const flat = norm(v3(dirT.x, 0, dirT.z));
    const back = dot(vf, flat) > 0.5;
    this.g.damage(t.p, p, back ? 9999 : w.damage, 'pan', {
      point: v3(best.c.x - dirT.x * HR(t.s), best.c.y, best.c.z - dirT.z * HR(t.s)),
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

  // Office printers fire paper at whoever is standing in front of them (owner 0 = the building).
  launchPaper(o, d) {
    const w = WEAPONS.paper;
    this.projectiles.push({ id: this.nextProjId++, w: 'paper', owner: 0, age: 0, x: o.x, y: o.y, z: o.z, vx: d.x * w.speed, vy: d.y * w.speed, vz: d.z * w.speed });
  }

  stepProjectiles() {
    const keep = [];
    const R = this.g.R;
    for (const pr of this.projectiles) {
      const w = WEAPONS[pr.w];
      pr.age += DT;
      pr.vy -= w.gravity * MODS.gravity * DT;
      const step = v3(pr.vx * DT, pr.vy * DT, pr.vz * DT);
      const stepLen = len(step);
      const dir = norm(step);
      let done = false;
      // world first (with the surface normal, for bouncing)
      const hit = stepLen > 0 ? this.g.world.castRayAndGetNormal(new R.Ray(v3(pr.x, pr.y, pr.z), dir), stepLen + w.radius, true, undefined, WORLD_RAY) : null;
      if (hit) {
        const d = Math.max(0, hit.timeOfImpact - w.radius);
        const c = v3(pr.x + dir.x * d, pr.y + dir.y * d, pr.z + dir.z * d);
        pr.x = c.x; pr.y = c.y; pr.z = c.z;
        done = this.impact(pr, c, hit.normal, null);
      } else {
        pr.x += step.x; pr.y += step.y; pr.z += step.z;
        // direct hit on a player (owner is immune for the first moment; everything flies through corpses)
        for (const o of this.g.players.values()) {
          if (o.dead || (o.id === pr.owner && pr.age < 0.25)) continue;
          const [a, b] = bodySegment(o.st, o.st.flags, o.scale || 1);
          if (distPointSegment(v3(pr.x, pr.y, pr.z), a, b) < HR(o.scale || 1) + w.radius) {
            done = this.impact(pr, v3(pr.x, pr.y, pr.z), null, o);
            break;
          }
        }
      }
      if (!done && pr.age > w.life) {
        if (pr.w === 'egg' && pr.y > this.g.killY) this.explode(pr, v3(pr.x, pr.y, pr.z));
        done = true;
      }
      if (!done && pr.y < this.g.killY) done = true;
      if (!done) keep.push(pr);
    }
    this.projectiles = keep;
  }

  explode(pr, c) {
    const w = WEAPONS[pr.w];
    this.g.event({ k: EV.BOOM, id: pr.owner, p: P(c), r: w.splash });
    const owner = this.g.players.get(pr.owner) || null;
    this.g.hazards.hitAt(c, w.splash * 0.6, owner);
    for (const o of this.g.players.values()) {
      const [a, b] = bodySegment(o.st, o.st.flags, o.scale || 1);
      const d = Math.max(0, distPointSegment(c, a, b) - HR(o.scale || 1));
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
    return this.projectiles.map((pr) => [pr.id, WEAPONS[pr.w].idx, Math.round(pr.x * 1000) / 1000, Math.round(pr.y * 1000) / 1000, Math.round(pr.z * 1000) / 1000, Math.round(pr.vx * 100) / 100, Math.round(pr.vy * 100) / 100, Math.round(pr.vz * 100) / 100, pr.owner]);
  }
}
