// Map hazards ("pain & suffering"): explosive barrels, printers that shoot paper,
// and the trapdoor that only opens under whoever is winning.
// Fans and conveyor belts live in the shared movement code (map.push) so prediction agrees.
import { TICK_RATE, PLAYER } from '../shared/constants.js';
import { S2C, EV, PF, r4 } from '../shared/protocol.js';
import { buildDynamic } from '../shared/movement.js';
import { distPointSegment, sub, norm, len, v3 } from '../shared/hitmath.js';
import { worldRayDist } from '../shared/sim.js';
import { GROUP_PLAYER, GROUP_WORLD, groups } from '../shared/constants.js';

const WORLD_ONLY = groups(GROUP_PLAYER, GROUP_WORLD);
import { bodySegment, HR } from './weapons.js';

export const BARREL = {
  radius: 0.4, height: 1.1,
  splash: 4.5, damage: 70, knockback: 15, lift: 10,
  respawnTicks: 30 * TICK_RATE,
  chainDelay: 8,               // ticks before a neighbouring barrel goes off (looks better than all at once)
};
const TRAP_OPEN_TICKS = Math.round(2.5 * TICK_RATE);
const PRINTER_EVERY = Math.round(3.2 * TICK_RATE);
const PRINTER_RANGE = 14;      // only bother printing when someone is in front of it

export class Hazards {
  constructor(game) {
    this.g = game;
    this.barrels = [];
    this.traps = [];
    this.printers = [];
    this.pending = [];   // chain reactions: [{i, at, by}]
  }

  // Called after the world is (re)built for a map.
  load(map, world) {
    const dyn = buildDynamic(this.g.R, world, map);
    this.barrels = map.barrels.map((b, i) => ({ up: true, at: 0, col: dyn.barrels[i], p: b.p }));
    this.traps = map.trapdoors.map((t, i) => ({ open: false, until: 0, col: dyn.traps[i], def: t }));
    this.printers = map.printers.map((pr, i) => ({ next: this.g.tick + PRINTER_EVERY + i * 40, def: pr }));
    this.pending = [];
  }

  state() {
    return { b: this.barrels.map((b) => (b.up ? 1 : 0)), d: this.traps.map((t) => (t.open ? 1 : 0)) };
  }
  sendState() { this.g.broadcast(S2C.WORLD, this.state()); }

  // Something (a bullet, a pan, an explosion) touched point c with radius r: any barrel there goes boom.
  hitAt(c, r, attacker) {
    let any = false;
    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (!b.up) continue;
      const a = v3(b.p[0], b.p[1], b.p[2]), top = v3(b.p[0], b.p[1] + BARREL.height, b.p[2]);
      if (distPointSegment(c, a, top) > BARREL.radius + r) continue;
      this.explodeBarrel(i, attacker);
      any = true;
    }
    return any;
  }

  explodeBarrel(i, attacker) {
    const b = this.barrels[i];
    if (!b.up) return;
    const g = this.g;
    b.up = false;
    b.at = g.tick + BARREL.respawnTicks;
    b.col.setEnabled(false);
    this.sendState();
    const c = v3(b.p[0], b.p[1] + 0.6, b.p[2]);
    g.event({ k: EV.BOOM, id: attacker ? attacker.id : 0, p: [r4(c.x), r4(c.y), r4(c.z)], r: BARREL.splash, w: 'barrel' });
    // neighbours go off a moment later
    for (let j = 0; j < this.barrels.length; j++) {
      const o = this.barrels[j];
      if (j === i || !o.up || this.pending.some((q) => q.i === j)) continue;
      if (Math.hypot(o.p[0] - b.p[0], o.p[1] - b.p[1], o.p[2] - b.p[2]) < BARREL.splash * 0.8) {
        this.pending.push({ i: j, at: g.tick + BARREL.chainDelay, by: attacker });
      }
    }
    for (const o of g.players.values()) {
      const [a, e] = bodySegment(o.st, o.st.flags, o.scale || 1);
      const d = Math.max(0, distPointSegment(c, a, e) - HR(o.scale || 1));
      if (d > BARREL.splash) continue;
      const mid = v3(o.st.x, o.st.y, o.st.z);
      const toMid = sub(mid, c);
      const dl = len(toMid);
      if (dl > 0.8) {
        // behind a wall? (ignore the barrel itself: the query tree only forgets it on the next step)
        const hit = g.world.castRay(new g.R.Ray(c, norm(toMid)), dl, true, undefined, WORLD_ONLY, b.col);
        if (hit && hit.timeOfImpact < dl - 0.3) continue;
      }
      const f = 1 - d / BARREL.splash;
      const dmg = Math.max(8, Math.round(BARREL.damage * Math.pow(f, 0.7)));
      const kd = dl > 0.01 ? norm(v3(toMid.x, 0, toMid.z)) : v3(1, 0, 0);
      // still alive in a lingering attacker? they get the credit. Otherwise it's the building's fault
      const by = attacker && g.players.get(attacker.id) === attacker ? attacker : null;
      g.damage(o, by, dmg, 'barrel', {
        point: c,
        knock: v3(kd.x * BARREL.knockback * f, BARREL.lift * (0.4 + 0.6 * f), kd.z * BARREL.knockback * f),
      });
    }
  }

  // Who's winning? Only a clear leader with at least one point gets the trapdoor treatment.
  leader() {
    let best = null, tie = false;
    for (const p of this.g.players.values()) {
      if (!best || p.points > best.points) { best = p; tie = false; }
      else if (p.points === best.points) tie = true;
    }
    return best && !tie && best.points > 0 ? best : null;
  }

  step() {
    const g = this.g, tick = g.tick;
    // chain reactions
    if (this.pending.length) {
      const due = this.pending.filter((q) => tick >= q.at);
      this.pending = this.pending.filter((q) => tick < q.at);
      for (const q of due) this.explodeBarrel(q.i, q.by);
    }
    // barrels come back (when nobody is standing where they go)
    for (const b of this.barrels) {
      if (b.up || tick < b.at) continue;
      let blocked = false;
      for (const p of g.players.values()) {
        if (Math.hypot(p.st.x - b.p[0], p.st.z - b.p[2]) < BARREL.radius + PLAYER.radius + 0.2 && Math.abs(p.st.y - (b.p[1] + 0.9)) < 1.6) blocked = true;
      }
      if (blocked) { b.at = tick + 30; continue; }
      b.up = true;
      b.col.setEnabled(true);
      this.sendState();
    }
    // the leader's trapdoor
    const lead = this.leader();
    for (let i = 0; i < this.traps.length; i++) {
      const t = this.traps[i];
      const d = t.def;
      const x0 = d.p[0] - d.s[0] / 2, x1 = d.p[0] + d.s[0] / 2, z0 = d.p[2] - d.s[2] / 2, z1 = d.p[2] + d.s[2] / 2;
      const top = d.p[1] + d.s[1] / 2;
      if (t.open) {
        if (tick < t.until) continue;
        // don't close it on someone's legs
        let inside = false;
        for (const p of g.players.values()) {
          const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
          if (p.st.x > x0 - 0.5 && p.st.x < x1 + 0.5 && p.st.z > z0 - 0.5 && p.st.z < z1 + 0.5 && feet < top + 0.1 && p.st.y + PLAYER.halfHeight > d.p[1] - d.s[1]) inside = true;
        }
        if (inside) { t.until = tick + 10; continue; }
        t.open = false;
        t.col.setEnabled(true);
        this.sendState();
        continue;
      }
      if (!lead || lead.dead || !(lead.st.flags & PF.GROUNDED)) continue;
      const st = lead.st;
      const feet = st.y - PLAYER.halfHeight - PLAYER.radius;
      if (st.x < x0 + 0.15 || st.x > x1 - 0.15 || st.z < z0 + 0.15 || st.z > z1 - 0.15 || Math.abs(feet - top) > 0.3) continue;
      t.open = true;
      t.until = tick + TRAP_OPEN_TICKS;
      t.col.setEnabled(false);
      lead.trapped = tick;
      st.flags &= ~PF.GROUNDED;
      st.vy = Math.min(st.vy, -2);
      g.event({ k: EV.TRAP, id: lead.id, i });
      this.sendState();
    }
    // printers: spit paper at people in front of them
    for (let i = 0; i < this.printers.length; i++) {
      const pr = this.printers[i];
      if (tick < pr.next) continue;
      pr.next = tick + PRINTER_EVERY;
      const { p, dir } = pr.def;
      const o = v3(p[0] + dir[0] * 0.5, p[1] + 0.25, p[2] + dir[1] * 0.5);
      // aim (roughly) at the nearest living player in front, within reach
      let target = null, bestD = PRINTER_RANGE;
      for (const pl of g.players.values()) {
        if (pl.dead) continue;
        const dx = pl.st.x - o.x, dz = pl.st.z - o.z;
        const along = dx * dir[0] + dz * dir[1];
        const dist = Math.hypot(dx, dz);
        if (along < 0.5 || dist > bestD || along / dist < 0.7) continue;
        const to = v3(dx, pl.st.y - o.y, dz);
        if (worldRayDist(g.R, g.world, o, norm(to), len(to)) < len(to) - 0.5) continue;
        target = pl; bestD = dist;
      }
      if (!target) continue;
      const to = norm(v3(target.st.x - o.x, target.st.y - o.y, target.st.z - o.z));
      const jx = (Math.random() - 0.5) * 0.12, jy = (Math.random() - 0.5) * 0.08;
      g.weapons.launchPaper(o, norm(v3(to.x + jx, to.y + jy, to.z - jx)));
      g.event({ k: EV.PRINT, i });
    }
  }
}
