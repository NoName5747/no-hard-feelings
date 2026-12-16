// Weapon stats + the per-tick weapon state machine. The state machine runs on
// both sides (server: authoritative, client: predicted firing feedback), so it
// must stay deterministic: no Math.random, no wall clock.
import { BTN } from './protocol.js';
import { aimDir, rng, v3, norm } from './hitmath.js';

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
    damage: 250, range: 160,  // one shot, one very sad friend
    cooldown: 80,
    hipSpread: 0.06,          // unscoped shots wander. Scope in (RMB) to be accurate
    knockback: 14, lift: 6,
    zoomFov: 20, scopedSpeed: 0.55,
    pedestal: true,           // not in the starting loadout: grab it from a pedestal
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
  st.slot = 0; st.cd = 0; st.mcd = 0; st.lb = 0;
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
