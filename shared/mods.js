// Random match events. The ones that change movement or weapons (low gravity, giant
// mode, frying pans only) set MODS, which the shared movement + weapon code reads.
// Server and client both set MODS from the same event message, so prediction agrees.

export const MODS = { gravity: 1, giant: 1, speed: 1, jump: 1, pans: false };

export const EVENTS = {
  lowgrav: { name: 'LOW GRAVITY', sub: 'Jump. Just jump.', dur: 20 },
  pans: { name: 'FRYING PANS ONLY', sub: 'Left click swings the pan. Get behind them.', dur: 20 },
  lava: { name: 'THE FLOOR IS LAVA', sub: 'Get up high. NOW.', dur: 25 },
  giant: { name: 'GIANT MODE', sub: 'Everyone is huge. Hitboxes too.', dur: 20 },
  invert: { name: 'INVERTED MOUSE', sub: 'Good luck aiming.', dur: 10 },
  friends: { name: 'SUDDEN FRIENDSHIP', sub: 'You are all tied together now. Hug it out.', dur: 20 },
};
export const EVENT_IDS = Object.keys(EVENTS);

export function setMods(id) {
  MODS.gravity = id === 'lowgrav' ? 0.33 : 1;
  MODS.giant = id === 'giant' ? 1.8 : 1;
  MODS.speed = id === 'giant' ? 1.2 : 1;
  MODS.jump = id === 'giant' ? 1.25 : 1;
  MODS.pans = id === 'pans';
}

// The floor is lava: rises over 6 s, stays, then sinks over the last 4 s.
// map.lava = [lowY, highY]. t = seconds since the event started.
export function lavaLevel(map, t, dur) {
  const [lo, hi] = map.lava || [-1, 0.9];
  if (t < 0 || t > dur) return -Infinity;
  const up = Math.min(1, t / 6), down = Math.min(1, Math.max(0, (dur - t) / 4));
  const k = Math.min(up, down);
  return lo + (hi - lo) * k * k * (3 - 2 * k);
}

// Ropes for SUDDEN FRIENDSHIP: longer than this and you get yanked toward your buddy.
export const ROPE_LEN = 7;
