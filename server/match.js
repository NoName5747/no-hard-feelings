// Matches: lobby (warm-up, host picks mode/map/limit) -> countdown -> playing -> awards -> lobby.
// Owns scoring rules for every game mode. Everything that gives or takes points goes through addPoints().
import { TICK_RATE, PLAYER } from '../shared/constants.js';
import { S2C, EV, PF, r4 } from '../shared/protocol.js';
import { MAPS } from '../shared/maps.js';
import { WEAPONS } from '../shared/weapons-config.js';
import { MODES, MATCH_TIME_LIMIT, COUNTDOWN, AWARDS_TIME, POTATO, JUG, THRONE, AWARDS, jugMaxHp } from '../shared/modes.js';
import { v3, norm, sub, len, distPointSegment } from '../shared/hitmath.js';
import { bodySegment, HR } from './weapons.js';

const sec = (s) => Math.round(s * TICK_RATE);

export class Match {
  constructor(game) {
    this.g = game;
    this.state = 'lobby';
    this.settings = { mode: 'ffa', map: game.mapId, limit: MODES.ffa.def, events: true };
    this.endTick = 0;
    this.startTick = 0;
    this.result = null;
    this.clearMode();
  }

  clearMode() {
    this.bomb = 0;            // Hot Potato: who holds it
    this.fuseEnd = 0;
    this.giveAt = 0;          // when a new bomb gets handed out
    this.noBack = null;       // { id, until }: no instant tag-backs
    this.outOrder = [];       // eliminated players, first out first
    this.king = 0;            // King of the Toilet: who's sitting on it alone
    this.contested = false;
    this.jug = 0;             // the Juggernaut
    this.jugMax = 0;
    for (const p of this.g.players.values()) { p.scale = 1; p.out = false; p.throneAcc = 0; }
  }

  get mode() { return this.state === 'playing' ? this.settings.mode : 'ffa'; }   // warm-up plays like FFA
  get playing() { return this.state === 'playing'; }
  ms(tick) { return tick * 1000 / TICK_RATE; }
  eventsOn() { return this.playing && this.settings.events; }

  // ---------- messages ----------
  state_() {
    const s = { st: this.state, set: this.settings };
    if (this.state === 'countdown' || this.state === 'awards') s.at = this.ms(this.endTick);
    if (this.playing) {
      s.at = this.ms(this.startTick + sec(MATCH_TIME_LIMIT));
      if (this.settings.mode === 'potato') { s.bomb = this.bomb; s.fuse = this.bomb ? this.ms(this.fuseEnd) : 0; s.out = this.outIds(); }
      if (this.settings.mode === 'kott') { s.king = this.king; s.contested = this.contested ? 1 : 0; }
      if (this.settings.mode === 'jug') { s.jug = this.jug; s.jugMax = this.jugMax; }
    }
    if (this.state === 'awards') s.result = this.result;
    return s;
  }
  outIds() { return [...this.g.players.values()].filter((p) => p.out).map((p) => p.id); }
  send() { this.g.broadcast(S2C.MATCH, this.state_()); }

  // ---------- host controls ----------
  setSettings(p, m) {
    if (p.id !== this.g.hostId || this.state !== 'lobby') return;
    const s = this.settings;
    if (typeof m.mode === 'string' && MODES[m.mode] && m.mode !== s.mode) { s.mode = m.mode; s.limit = MODES[m.mode].def; }
    if (Number.isFinite(m.limit) && MODES[s.mode].limits.includes(m.limit)) s.limit = m.limit;
    if (typeof m.events === 'boolean') s.events = m.events;
    if (typeof m.map === 'string' && MAPS[m.map] && m.map !== s.map) {
      s.map = m.map;
      this.g.setMap(m.map);    // warm up on the map you picked
    }
    this.send();
  }

  start(p) {
    if (p.id !== this.g.hostId || this.state !== 'lobby') return;
    const need = MODES[this.settings.mode].min;
    if (this.g.players.size < need) {
      this.g.send(p, S2C.NOTICE, { m: `${MODES[this.settings.mode].name} needs at least ${need} players.` });
      return;
    }
    this.state = 'countdown';
    this.endTick = this.g.tick + sec(COUNTDOWN);
    this.send();
  }

  abort(p) {
    if (p.id !== this.g.hostId || this.state === 'lobby') return;
    this.toLobby();
  }

  // ---------- phases ----------
  begin() {
    const g = this.g;
    this.clearMode();
    g.setMap(this.settings.map);   // fresh map, scores and stats reset, everyone respawns
    this.state = 'playing';
    this.startTick = g.tick;
    const mode = this.settings.mode;
    if (mode === 'potato') {
      for (const p of g.players.values()) p.points = this.settings.limit;   // points column = lives left
      this.giveAt = g.tick + sec(POTATO.giveDelay);
    }
    if (mode === 'jug') this.pickJug(null, null);
    g.scoresDirty = true;
    this.send();
    console.log(`[match] ${MODES[mode].name} on ${MAPS[this.settings.map].name}, limit ${this.settings.limit}`);
  }

  end(reason) {
    const g = this.g;
    if (g.matchEv.cur) g.matchEv.stop();
    const ps = [...g.players.values()];
    let order;
    if (this.settings.mode === 'potato') {
      // last one standing first, then in reverse order of elimination
      const alive = ps.filter((p) => !p.out).sort((a, b) => b.points - a.points);
      const outs = this.outOrder.map((id) => g.players.get(id)).filter(Boolean).reverse();
      order = [...alive, ...outs];
    } else {
      order = ps.sort((a, b) => b.points - a.points || b.kills - a.kills || a.deaths - b.deaths);
    }
    const podium = order.slice(0, 3).map((p) => [p.id, p.points]);
    const awards = [];
    const stat = {
      bullied: (p) => p.stats.bullied || 0,
      coward: (p) => p.stats.backstabs || 0,
      gravity: (p) => (p.stats.voidDeaths || 0) + (p.stats.fallDeaths || 0),
      hats: (p) => p.stats.maxHats || 0,
      dunks: (p) => p.stats.dunks || 0,
      selfdmg: (p) => p.stats.selfDamage || 0,
    };
    for (const [key] of AWARDS) {
      let best = null, bv = 0;
      for (const p of ps) { const v = stat[key](p); if (v > bv) { bv = v; best = p; } }
      if (key === 'hats' && bv <= 1) best = null;   // everybody starts with one hat
      if (best) awards.push([key, best.id, Math.round(bv)]);
    }
    this.result = { winner: order[0]?.id ?? 0, podium, awards, reason, mode: this.settings.mode };
    this.state = 'awards';
    this.endTick = g.tick + sec(AWARDS_TIME);
    this.bomb = 0; this.king = 0;
    this.send();
    console.log(`[match] over (${reason}): ${order[0]?.name ?? 'nobody'} wins`);
  }

  toLobby() {
    const g = this.g;
    if (g.matchEv.cur) g.matchEv.stop();
    this.state = 'lobby';
    this.result = null;
    this.clearMode();
    g.setMap(this.settings.map);
    this.send();
  }

  // ---------- scoring ----------
  // why: 'kill' | 'self' | 'dunk' | 'kick' | 'revenge'
  addPoints(p, n, why) {
    if (!p || this.state === 'countdown' || this.state === 'awards') return;
    const mode = this.mode;
    if (mode !== 'ffa') return;    // the other modes score their own way (below)
    p.points = Math.max(0, p.points + n);
    this.g.scoresDirty = true;
    this.checkWin();
  }

  checkWin() {
    if (!this.playing) return;
    const mode = this.settings.mode;
    if (mode === 'potato') return;
    for (const p of this.g.players.values()) if (p.points >= this.settings.limit) { this.end('limit'); return; }
  }

  // game.kill() asks us who scores what
  onKill(v, attacker, how) {
    const mode = this.mode;
    if (mode === 'ffa') {
      if (attacker && attacker !== v) this.addPoints(attacker, 1, 'kill');
      else if (how === 'self' || how === 'void') this.addPoints(v, -1, 'self');
      return;
    }
    if (mode === 'jug') {
      if (v.id === this.jug) {
        const by = attacker && attacker !== v ? attacker : null;
        if (by) { by.points += JUG.killPoints; this.g.scoresDirty = true; }
        this.pickJug(by, v);
        this.checkWin();
      } else if (attacker && attacker.id === this.jug) {
        attacker.points += 1;
        this.g.scoresDirty = true;
        this.checkWin();
      }
    }
    if (mode === 'potato' && v.id === this.bomb) {
      // killed while holding it: the bomb goes to whoever did it (or lands on someone random)
      const to = attacker && attacker !== v && !attacker.dead && !attacker.out ? attacker : null;
      this.bomb = 0;
      if (to) this.giveBomb(to, v); else this.giveAt = this.g.tick + 30;
    }
  }

  // game.damage() asks us how much a hit really does (0 = no damage, still knocks)
  filterDamage(v, attacker, amount) {
    const mode = this.mode;
    if (mode === 'jug' && attacker && attacker !== v && v.id !== this.jug && attacker.id !== this.jug) return 0;   // teammates
    if (mode === 'potato' && attacker && attacker.id === this.bomb && v !== attacker && !v.dead && !v.out) {
      if (!(this.noBack && this.noBack.id === v.id && this.g.tick < this.noBack.until)) this.giveBomb(v, attacker);
    }
    return amount;
  }
  knockMul(v) { return v && v.id === this.jug && this.mode === 'jug' ? JUG.knockMul : 1; }
  maxHp(p) { return p.id === this.jug && this.mode === 'jug' ? this.jugMax : 100; }
  canPickUp(p) { return !(this.mode === 'jug' && p.id === this.jug); }

  onRespawn(p) {
    if (this.mode === 'jug' && p.id === this.jug) this.makeJug(p);
  }
  // returns false while you're out of the match (Hot Potato), so you stay a ghost
  mayRespawn(p) { return !p.out; }

  onJoin(p) {
    p.scale = 1; p.out = false; p.throneAcc = 0;
    if (this.playing && this.settings.mode === 'potato') {
      // too late to join this round: watch
      p.out = true; p.points = 0;
      p.dead = true; p.hp = 0;
      p.st.flags |= PF.DEAD;
      p.respawnTick = this.g.tick;   // parked out of sight on the next tick
    }
    this.g.send(p, S2C.MATCH, this.state_());
  }
  onLeave(p) {
    if (p.id === this.bomb) { this.bomb = 0; this.giveAt = this.g.tick + sec(2); this.send(); }
    if (p.id === this.jug) { this.jug = 0; this.pickJug(null, null); }
    if (p.id === this.king) { this.king = 0; this.send(); }
  }

  // ---------- Hot Potato ----------
  giveBomb(to, from) {
    const g = this.g;
    if (!this.bomb && !from) this.fuseEnd = g.tick + sec(POTATO.fuseMin + Math.random() * (POTATO.fuseMax - POTATO.fuseMin));
    this.bomb = to.id;
    this.noBack = from ? { id: from.id, until: g.tick + sec(1) } : null;
    g.event({ k: EV.BOMB, a: from ? from.id : 0, v: to.id });
    this.send();
  }

  explodeBomb() {
    const g = this.g;
    const h = g.players.get(this.bomb);
    this.bomb = 0;
    if (!h) return;
    const c = v3(h.st.x, h.st.y + 0.5, h.st.z);
    g.event({ k: EV.BOOM, id: 0, p: [r4(c.x), r4(c.y), r4(c.z)], r: POTATO.splash, w: 'potato' });
    // everyone near gets blown away (no damage: only the holder pays)
    for (const o of g.players.values()) {
      if (o === h || o.dead) continue;
      const toO = sub(v3(o.st.x, o.st.y, o.st.z), c), d = len(toO);
      if (d > POTATO.splash) continue;
      const k = norm(v3(toO.x, 0, toO.z)), f = 1 - d / POTATO.splash;
      g.shove(o, null, 'potato', v3(k.x * POTATO.knock * f, 8 * f, k.z * POTATO.knock * f));
    }
    h.points = Math.max(0, h.points - 1);
    g.scoresDirty = true;
    if (!h.dead) g.kill(h, null, 'potato', 'bomb');
    if (h.points <= 0) {
      h.out = true;
      this.outOrder.push(h.id);
      g.event({ k: EV.OUT, id: h.id });
    }
    this.giveAt = g.tick + sec(POTATO.giveDelay);
    this.send();
  }

  stepPotato() {
    const g = this.g;
    const alive = [...g.players.values()].filter((p) => !p.out);
    if (alive.length <= 1) { this.end('last'); return; }
    if (this.bomb) {
      if (g.tick >= this.fuseEnd) this.explodeBomb();
      return;
    }
    if (g.tick < this.giveAt) return;
    const ready = alive.filter((p) => !p.dead);
    if (!ready.length) return;
    this.giveBomb(ready[Math.floor(Math.random() * ready.length)], null);
  }

  // ---------- King of the Toilet ----------
  stepThrone() {
    const g = this.g;
    const t = g.map.throne;
    const on = [];
    for (const p of g.players.values()) {
      if (p.dead) continue;
      const feet = p.st.y - PLAYER.halfHeight - PLAYER.radius;
      if (Math.hypot(p.st.x - t[0], p.st.z - t[2]) < THRONE.radius && feet > t[1] - 0.3 && feet < t[1] + 2.5) on.push(p);
    }
    const king = on.length === 1 ? on[0].id : 0;
    const contested = on.length > 1;
    if (king !== this.king || contested !== this.contested) {
      for (const p of g.players.values()) if (p.id !== king) p.throneAcc = 0;
      this.king = king; this.contested = contested;
      this.send();
    }
    if (!king) return;
    const k = g.players.get(king);
    if (++k.throneAcc >= TICK_RATE) {
      k.throneAcc = 0;
      k.points++;
      g.scoresDirty = true;
      g.event({ k: EV.THRONE, id: k.id });
      this.checkWin();
    }
  }

  // ---------- Juggernaut ----------
  pickJug(by, old) {
    const g = this.g;
    if (old) { old.scale = 1; }
    let next = by;
    if (!next) {
      const cands = [...g.players.values()].filter((p) => p !== old);
      if (!cands.length) { this.jug = 0; this.send(); return; }
      next = cands[Math.floor(Math.random() * cands.length)];
    }
    this.jug = next.id;
    this.jugMax = jugMaxHp(g.players.size);
    if (!next.dead) this.makeJug(next);
    g.event({ k: EV.JUG, id: next.id, by: by ? by.id : 0 });
    this.send();
  }
  makeJug(p) {
    p.scale = JUG.scale;
    p.hp = this.jugMax;
    p.st.slots = JUG.slots.slice();
    p.st.slot = 0;
  }

  // ---------- tick ----------
  step() {
    const g = this.g;
    if (this.state === 'countdown' && g.tick >= this.endTick) this.begin();
    else if (this.state === 'awards' && g.tick >= this.endTick) this.toLobby();
    if (!this.playing) return;
    const mode = this.settings.mode;
    if (g.players.size < MODES[mode].min) { this.end('players'); return; }
    if (g.tick - this.startTick >= sec(MATCH_TIME_LIMIT)) { this.end('time'); return; }
    if (mode === 'potato') this.stepPotato();
    else if (mode === 'kott') this.stepThrone();
    else if (mode === 'jug' && (!this.jug || !g.players.has(this.jug))) this.pickJug(null, null);
  }
}
