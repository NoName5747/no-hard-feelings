// Weapon stats + the per-tick weapon state machine. The state machine runs on
// both sides (server: authoritative, client: predicted firing feedback), so it
// must stay deterministic: no Math.random, no wall clock.
import { BTN } from './protocol.js';
import { aimDir, rng, v3, norm } from './hitmath.js';
import { MODS } from './mods.js';

export const WEAPONS = {
  pan: {
    id: 'pan', idx: 0, name: 'Frying Pan', kind: 'melee',
    damage: 34, range: 2.4, coneDeg: 55,
    cooldown: 32,            // ticks (60 = 1 s)
    knockback: 7, lift: 4,
    backstab: true,          // hit from behind = instant BONK knockout
  },
  chicken: {
    id: 'chicken', idx: 1, name: 'Rubber Chicken Shotgun', kind: 'hitscan',
    pellets: 9, spread: 0.085, damage: 8, range: 20,
    cooldown: 50,
    knockback: 2.6, lift: 0.9,  // per pellet. A full point-blank blast sends people flying
    selfPush: 4.5,              // recoil pushes YOU backwards too
  },
  egg: {
    id: 'egg', idx: 2, name: 'Egg Rocket Launcher', kind: 'projectile',
    speed: 17, gravity: 6, life: 4.5, radius: 0.22,
    splash: 3.6, damage: 75, selfDamageMul: 0.5,
    cooldown: 66,
    knockback: 13, lift: 6,
  },
  sniper: {
    id: 'sniper', idx: 3, name: 'Long Boi 3000', kind: 'hitscan',
    damage: 99, range: 160,   // leaves a full-health friend on 1 hp. One more poke and they're done
    cooldown: 80,
    hipSpread: 0.06,          // unscoped shots wander. Scope in (RMB) to be accurate
    scopeDwell: 10,           // ...for at least this many ticks (1/6 s): the scope has to settle first
    knockback: 14, lift: 6,
    zoomFov: 20, scopedSpeed: 0.55,
    pedestal: true,           // not in the starting loadout: grab it from a pedestal
  },
  plunger: {
    id: 'plunger', idx: 4, name: 'Plunger Launcher', kind: 'projectile',
    speed: 32, gravity: 3, life: 1.6, radius: 0.18,
    damage: 20, cooldown: 45,
    pull: 14,                 // hit a player: yank them to you
    faceTime: 5, facePresses: 3,   // ...and it sticks on their face: half their screen is plunger until they mash E
    reel: 22,                 // hit a wall: yank YOU to it
  },
  blower: {
    id: 'blower', idx: 5, name: 'Leaf Blower', kind: 'cone',
    range: 9, coneDeg: 28, cooldown: 4, damage: 0,
    push: 3.2, lift: 3.2,     // per puff, ~15 puffs a second. Lifts you off the floor, so friction can't save you
  },
  banana: {
    id: 'banana', idx: 6, name: 'Banana Peel Grenade', kind: 'projectile',
    speed: 15, gravity: 14, life: 4, radius: 0.2,
    damage: 15, cooldown: 50,
    slipSpeed: 15, slipDamage: 10, peelLife: 25,   // the peel stays on the floor waiting for a victim
  },
  magnet: {
    id: 'magnet', idx: 7, name: 'Magnet Gun', kind: 'cone',
    range: 18, coneDeg: 22, cooldown: 4, damage: 0,
    push: -2.6, lift: 2.8,    // negative push = pull them towards you (then pan them)
  },
  ball: {
    id: 'ball', idx: 8, name: 'Bouncy Ball Minigun', kind: 'projectile',
    speed: 28, gravity: 12, life: 2.2, radius: 0.15,
    damage: 7, cooldown: 6, knockback: 2.2, lift: 0.6,
    bounces: 4, spread: 0.045,
  },
  yeet: {
    id: 'yeet', idx: 9, name: 'Yeet Cannon', kind: 'cone',
    range: 8, coneDeg: 30, cooldown: 90,
    damage: 12, knockback: 26, lift: 12,   // barely hurts. Sends them to another postcode
    selfPush: 7,
  },
  sticky: {
    id: 'sticky', idx: 10, name: 'Sticky Note Pistol', kind: 'hitscan',
    damage: 9, range: 60, cooldown: 15,    // weak, but plasters notes over their screen
  },
  bucket: {
    id: 'bucket', idx: 11, name: 'Bucket', kind: 'projectile',
    speed: 19, gravity: 13, life: 3, radius: 0.3,
    damage: 5, cooldown: 70,
    blindTime: 8, blindPresses: 6,         // lands on their head: nearly black screen until they mash E off
  },
  rename: {
    id: 'rename', idx: 12, name: 'Rename Ray', kind: 'hitscan',
    damage: 0, range: 50, cooldown: 60,    // rewrites their name tag until they die. Press N to pick the name
  },
  paper: {
    id: 'paper', idx: 13, name: 'Office Printer', kind: 'projectile', hazard: true,   // fired by printers, not players
    speed: 13, gravity: 0, life: 2.2, radius: 0.25, damage: 8,
  },
};
export const WEAPON_LIST = Object.values(WEAPONS).sort((a, b) => a.idx - b.idx);
export const weaponByIdx = (i) => WEAPON_LIST[i] || WEAPONS.pan;

export const START_SLOTS = ['chicken', 'egg'];
export const MAX_HP = 100;
export const RESPAWN_TICKS = 180;   // 3 s of lying there thinking about what you did

// Weapon state lives on the move state object (st) so the client reconciles it
// together with position:  st.slot (0|1), st.cd (fire cooldown), st.mcd (melee cooldown), st.lb (last buttons)
export function initWeaponState(st) {
  st.slot = 0; st.cd = 0; st.mcd = 0; st.lb = 0; st.scope = 0;
  st.slots = START_SLOTS.slice();
}

/**
 * Advance weapon timers for one input tick. Returns what happened this tick:
 * { fire: weaponId|null, melee: bool, swapped: bool }
 */
export function stepWeapons(st, b, dead) {
  const out = { fire: null, melee: false, swapped: false };
  const pressed = b & ~st.lb;
  st.lb = b;
  if (st.cd > 0) st.cd--;
  if (st.mcd > 0) st.mcd--;
  if (dead) return out;
  if (MODS.pans) {
    // FRYING PANS ONLY: left click swings the pan too, no guns, no swapping
    if ((b & (BTN.FIRE | BTN.MELEE)) && st.mcd === 0) { st.mcd = WEAPONS.pan.cooldown; out.melee = true; }
    return out;
  }
  if (pressed & BTN.SWAP) {
    st.slot = st.slot ? 0 : 1;
    st.cd = Math.max(st.cd, 15);          // tiny swap delay
    out.swapped = true;
  }
  if ((b & BTN.MELEE) && st.mcd === 0) {
    st.mcd = WEAPONS.pan.cooldown;
    st.cd = Math.max(st.cd, 12);
    out.melee = true;
  } else if ((b & BTN.FIRE) && st.cd === 0) {
    const w = WEAPONS[st.slots[st.slot]];
    if (w) {
      st.cd = w.cooldown;
      if (w.kind === 'melee') st.mcd = w.cooldown;
      out.fire = w.id;
    }
  }
  return out;
}

// Sniper bullet direction: dead on when scoped, deterministic wobble from the hip.
export function sniperDir(seq, yaw, pitch, scoped) {
  const f = aimDir(yaw, pitch);
  if (scoped) return f;
  const r = rng(seq * 2246822519 + 7);
  const ang = r() * Math.PI * 2, rad = WEAPONS.sniper.hipSpread * (0.35 + r() * 0.65);
  const right = v3(Math.cos(yaw), 0, -Math.sin(yaw));
  const up = v3(Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch));
  const sx = Math.cos(ang) * rad, sy = Math.sin(ang) * rad;
  return norm(v3(f.x + right.x * sx + up.x * sy, f.y + right.y * sx + up.y * sy, f.z + right.z * sx + up.z * sy));
}

// Bouncy ball direction: a little spray, deterministic per input seq.
export function ballDir(seq, yaw, pitch) {
  const r = rng(seq * 374761393 + 11);
  const f = aimDir(yaw, pitch);
  const ang = r() * Math.PI * 2, rad = WEAPONS.ball.spread * r();
  const right = v3(Math.cos(yaw), 0, -Math.sin(yaw));
  const up = v3(Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch));
  const sx = Math.cos(ang) * rad, sy = Math.sin(ang) * rad;
  return norm(v3(f.x + right.x * sx + up.x * sy, f.y + right.y * sx + up.y * sy, f.z + right.z * sx + up.z * sy));
}

// What the mystery crate can give you. 'trap' = it explodes in your face.
export const CRATE_LOOT = [
  ['chicken', 8], ['egg', 8], ['sniper', 2], ['plunger', 10], ['blower', 10], ['banana', 10],
  ['magnet', 10], ['ball', 10], ['yeet', 8], ['sticky', 10], ['bucket', 9], ['rename', 6], ['trap', 12],
];

// Chicken pellet directions for a given shot: deterministic per input seq.
export function pelletDirs(seq, yaw, pitch, w = WEAPONS.chicken) {
  const r = rng(seq * 2654435761);
  const f = aimDir(yaw, pitch);
  // right and up basis vectors
  const right = v3(Math.cos(yaw), 0, -Math.sin(yaw));
  const up = v3(Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch));
  const dirs = [];
  for (let i = 0; i < w.pellets; i++) {
    // first pellet dead centre, the rest in a rough ring + jitter
    const ang = (i / (w.pellets - 1)) * Math.PI * 2 + r() * 0.6;
    const rad = i === 0 ? 0 : w.spread * (0.55 + r() * 0.45);
    const sx = Math.cos(ang) * rad, sy = Math.sin(ang) * rad;
    dirs.push(norm(v3(
      f.x + right.x * sx + up.x * sy,
      f.y + right.y * sx + up.y * sy,
      f.z + right.z * sx + up.z * sy)));
  }
  return dirs;
}
